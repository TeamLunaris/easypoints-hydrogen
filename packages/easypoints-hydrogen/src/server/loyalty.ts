import * as v from "valibot";

import { keysToCamel } from "../shared/case";
import { CreateCouponResponseSchema, ErrorResponseSchema } from "../shared/loyalty-schema";

import { getHeaders, getUrl } from "./client";
import { EasyPointsClientError } from "./errors";
import { queryCustomerLoyalty } from "./loyalty-customer";
import { productPoints } from "./product";
import { createCartPointsHandler } from "./routes/cartPoints";
import { fetchShopLoyalty } from "./shop";

import type { LoyaltyClientConfig } from "./client";
import type { CustomerAccountOptions, CustomerLoyaltyLookup } from "./loyalty-customer";
import type { ProductPoints, ProductPointsArgs } from "./product";
import type { CartPointsHandler, CartPointsOptions } from "./routes/cartPoints";
import type {
  ApiResponse,
  CreateCouponParams,
  CreateCouponResponse,
  CustomerLoyaltyMetafield,
  ErrorResponse,
  ShopLoyaltyValue,
} from "../types";
import type { CachingStrategy, StorefrontClient } from "@shopify/hydrogen";

/** Options for {@link createEasyPoints}. */
export interface CreateEasyPointsOptions extends LoyaltyClientConfig {
  /** The request's Storefront API client, the one passed to `handleShopifyRoutes`. */
  storefrontClient: StorefrontClient;
  /**
   * The cache strategy for the shop and product loyalty queries, such as `Cache.long()`. Pass it
   * only when the Storefront API client has a cache; omitted, the queries run uncached.
   */
  cache?: CachingStrategy;
  /**
   * The request's Customer Account API client, customer session, session storage and context.
   * Without it, every visitor gets guest points and redemption answers `401`.
   */
  customerAccount?: CustomerAccountOptions | null;
  /** Options for the cart points handler in `handlers`. */
  cartPoints?: CartPointsOptions;
}

/** Authenticated calls to the easyPoints REST API. */
export interface EasyPointsApi {
  fetch: <T = unknown>(endpoint: string, options: RequestInit) => ApiResponse<T>;
  createCoupon: (params: CreateCouponParams) => ApiResponse<CreateCouponResponse>;
}

/** The loyalty reads and API calls that {@link createEasyPoints} returns beside its handlers. */
export interface EasyPointsServices {
  /** Points the product earns for the request's customer, or `null` when unavailable. */
  productPoints: (args: ProductPointsArgs) => Promise<ProductPoints | null>;
  /**
   * The logged-in customer's loyalty metafield, or `null` for guests and on any failure. Queries
   * the Customer Account API at most once per {@link createEasyPoints} call.
   */
  getCustomerLoyalty: () => Promise<CustomerLoyaltyMetafield | null>;
  /** The shop's earn rules, or `null` when the shop metafield is absent or invalid. */
  getShopLoyalty: () => Promise<ShopLoyaltyValue | null>;
  api: EasyPointsApi;
}

/** The easyPoints server integration for one request. */
export interface EasyPoints extends EasyPointsServices {
  /** Pass to `handleShopifyRoutes` in `handlers`. Serves `POST /api/cart/points`. */
  handlers: { cartPoints: CartPointsHandler };
}

/** Max number of times `api.fetch` retries a 429 before giving up and returning the error. */
const MAX_RETRY_ATTEMPTS = 2;
/** Fallback delay when a 429 response has no parseable `Retry-After` header. */
const DEFAULT_RETRY_DELAY_MS = 1000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Parses a `Retry-After` header into a delay in milliseconds. Supports both the integer-seconds
 * form (`"120"`) and the HTTP-date form (`"Wed, 21 Oct 2026 07:28:00 GMT"`).
 *
 * @param value - The raw `Retry-After` header value, or `null` when absent.
 * @returns The delay in milliseconds (never negative); {@link DEFAULT_RETRY_DELAY_MS} when the
 *   header is absent or unparseable.
 */
function parseRetryAfter(value: string | null): number {
  if (!value) return DEFAULT_RETRY_DELAY_MS;

  const seconds = Number(value);
  if (!Number.isNaN(seconds)) {
    return Math.max(0, seconds * 1000);
  }

  const date = Date.parse(value);
  if (!Number.isNaN(date)) {
    return Math.max(0, date - Date.now());
  }

  return DEFAULT_RETRY_DELAY_MS;
}

/**
 * Creates the easyPoints REST API client. The returned client holds the Bearer token and must only
 * be used server-side.
 */
function createApi({ token, endpoint }: LoyaltyClientConfig): EasyPointsApi {
  /**
   * Performs an authenticated request against the loyalty API and normalizes the result.
   *
   * Sends the Bearer token + default headers, then maps the response by status:
   * - **2xx** → resolves the camelCased response body as `T`;
   * - **429** → retries honoring `Retry-After` up to {@link MAX_RETRY_ATTEMPTS}, then falls through
   *   to the 4xx path;
   * - **other 4xx** → resolves a camelCased {@link ErrorResponse} (does not throw);
   * - **5xx** → throws {@link EasyPointsClientError}.
   *
   * @typeParam T - Expected shape of a successful (2xx) response body.
   * @param path - Path appended to the base endpoint (leading slash optional).
   * @param options - Standard `fetch` request init (method, body, headers, …).
   * @param schema - When given, the camelCased 2xx body must match it, or the call resolves an
   *   {@link ErrorResponse}.
   * @returns The camelCased success body, or an {@link ErrorResponse} for 4xx.
   * @throws {EasyPointsClientError} On 5xx responses.
   */
  async function apiFetch<T = unknown>(
    path: string,
    options: RequestInit,
    schema?: v.GenericSchema<unknown, T>,
  ): ApiResponse<T> {
    const url = getUrl({ endpoint }, path);

    for (let attempt = 0; ; attempt++) {
      const headers = getHeaders({ headers: options.headers, token });
      const response = await fetch(url, { ...options, headers });

      if (response.status >= 500) {
        throw new EasyPointsClientError({ endpoint: path, response });
      }

      if (response.status === 429 && attempt < MAX_RETRY_ATTEMPTS) {
        await sleep(parseRetryAfter(response.headers.get("Retry-After")));
        continue;
      }

      const data: unknown = await response.json().catch(() => null);

      if (response.ok) {
        const body = keysToCamel(data);
        if (!schema) return body as T;

        const validated = v.safeParse(schema, body);
        if (validated.success) return validated.output;

        console.error(`Invalid response body from ${path}:`, v.flatten(validated.issues));
        return {
          errors: [],
          status: response.status,
          title: "Invalid response from loyalty API",
        } satisfies ErrorResponse;
      }

      const fallback: ErrorResponse = {
        errors: [],
        status: response.status,
        title: response.statusText || "Request failed",
      };
      if (data === null) return fallback;

      const validated = v.safeParse(ErrorResponseSchema, keysToCamel(data));
      return validated.success ? validated.output : fallback;
    }
  }

  /**
   * Redeems customer points into a discount coupon via `POST /shopify/coupons`.
   *
   * @param params - Customer id, point value to redeem, and eligible product ids.
   * @returns The {@link CreateCouponResponse} on success, or an {@link ErrorResponse} for 4xx.
   * @throws {EasyPointsClientError} On 5xx responses.
   */
  async function createCoupon(params: CreateCouponParams): ApiResponse<CreateCouponResponse> {
    const body = JSON.stringify({
      customer_id: params.customerId,
      point_value: params.pointValue,
      product_ids: params.productIds,
    });

    return apiFetch("/shopify/coupons", { method: "POST", body }, CreateCouponResponseSchema);
  }

  return { fetch: apiFetch, createCoupon };
}

let warnedMissingToken = false;

/**
 * Creates the easyPoints server integration for one request: the cart points route handlers plus
 * the loyalty reads that loaders call. Create it in the request middleware, pass `handlers` to
 * `handleShopifyRoutes`, and hand the object to loaders.
 *
 * If `token` is empty a warning is logged once (instead of throwing) so local dev without a token
 * still boots; unauthenticated requests will then surface as 4xx `ErrorResponse`s.
 *
 * @example
 * ```ts
 * const easyPoints = createEasyPoints({
 *   token: env.EASY_POINTS_API_TOKEN,
 *   storefrontClient,
 *   customerAccount, // {client, session, sessionManager, requestContext}, or null
 * });
 *
 * handleShopifyRoutes({ ..., handlers: [cartHandlers, easyPoints.handlers] });
 *
 * const points = await easyPoints.productPoints({ handle, selectedOptions });
 * ```
 */
export function createEasyPoints({
  token,
  endpoint,
  storefrontClient,
  cache,
  customerAccount,
  cartPoints,
}: CreateEasyPointsOptions): EasyPoints {
  if (!token && !warnedMissingToken) {
    warnedMissingToken = true;
    console.warn("[easyPoints] Missing EASY_POINTS_API_TOKEN; requests will be unauthenticated.");
  }

  let lookup: Promise<CustomerLoyaltyLookup> | undefined;
  const lookupCustomerLoyalty = () =>
    (lookup ??= customerAccount
      ? queryCustomerLoyalty(customerAccount)
      : Promise.resolve({ status: "guest" }));
  const getCustomerLoyalty = async () => {
    const result = await lookupCustomerLoyalty();
    return result.status === "customer" ? result.loyalty : null;
  };

  const services: EasyPointsServices = {
    api: createApi({ token, endpoint }),
    getCustomerLoyalty,
    getShopLoyalty: () => fetchShopLoyalty(storefrontClient, cache),
    productPoints: (args) => productPoints({ storefrontClient, cache, getCustomerLoyalty }, args),
  };

  return {
    ...services,
    handlers: {
      cartPoints: createCartPointsHandler({ ...services, lookupCustomerLoyalty }, cartPoints),
    },
  };
}
