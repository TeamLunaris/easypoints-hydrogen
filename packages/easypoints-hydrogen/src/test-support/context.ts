// Server-side stand-ins: a Storefront API client that answers the loyalty queries, the cart query and
// the two cart mutations from fixtures, the request context, and a customer account.

import { cartQueries } from "@shopify/hydrogen";
import { vi } from "vite-plus/test";

import { PRODUCT_LOYALTY_QUERY, SHOP_LOYALTY_QUERY } from "../server/graphql";

import { loyaltyMetafield } from "./fixtures/loyalty";

import type { Context } from "../server/context";
import type { EasyPointsApi } from "../server/loyalty";
import type { CustomerAccountOptions, CustomerLoyaltyLookup } from "../server/loyalty-customer";
import type { CartLine } from "../server/routes/cartPoints";
import type { CreateCouponParams, CustomerLoyaltyMetafield, ShopLoyaltyValue } from "../types";
import type { ShopifyRouteHandlerContext, StorefrontClient } from "@shopify/hydrogen";

interface CollectionNode {
  id: string;
  bonusPoints: { value: string } | null;
}

interface CartFixture {
  lines?: CartLine[];
  /** Discount codes already on the cart (loyalty and otherwise). */
  discountCodes?: { code: string }[];
  /** Cart attributes, e.g. the tracked loyalty code. */
  attributes?: { key: string; value: string | null }[];
}

export interface StorefrontFixture {
  /** Shop loyalty value; `null` makes the SHOP query report no metafield. */
  shopLoyalty?: ShopLoyaltyValue | null;
  /** Variant price as the GraphQL string amount (e.g. `"10.00"`). */
  priceAmount?: string;
  /** ISO currency of the variant price; drives minor-unit decimal count. */
  currencyCode?: string;
  /** Collection bonus nodes returned for the product. */
  collections?: CollectionNode[];
  /** The cart the cart query returns; `null` makes it report no cart. */
  cart?: CartFixture | null;
  /** A cart mutation that fails, with `userErrors` in its payload or with GraphQL `errors`. */
  failingMutation?: { name: "discountCodes" | "attributes"; with: "userErrors" | "errors" };
}

export const CART_ID = "gid://shopify/Cart/c1";

/**
 * A `StorefrontClient` whose `graphql` answers from the fixture. The `discountCodesUpdate` /
 * `attributesUpdate` spies receive the variables of each cart mutation.
 */
export function makeStorefrontClient({
  shopLoyalty = null,
  priceAmount = "10.00",
  currencyCode = "USD",
  collections = [],
  cart = {},
  failingMutation,
}: StorefrontFixture = {}) {
  const discountCodesUpdate = vi.fn((_codes: string[]) => {});
  const attributesUpdate = vi.fn((_attributes: { key: string; value: string }[]) => {});

  const mutationResult = (name: "discountCodes" | "attributes", field: string) => {
    if (failingMutation?.name !== name) return { data: { [field]: { userErrors: [] } } };
    return failingMutation.with === "errors"
      ? { data: null, errors: [{ message: "Throttled" }] }
      : { data: { [field]: { userErrors: [{ message: "Invalid input" }] } } };
  };

  const graphql = vi.fn(async (query: string, options?: { variables?: Record<string, never> }) => {
    const variables = options?.variables ?? {};

    if (query === SHOP_LOYALTY_QUERY) {
      return {
        data: { shop: { loyalty: shopLoyalty ? { value: JSON.stringify(shopLoyalty) } : null } },
      };
    }

    if (query === PRODUCT_LOYALTY_QUERY) {
      return {
        data: {
          product: {
            id: "gid://shopify/Product/1",
            selectedOrFirstAvailableVariant: { price: { amount: priceAmount, currencyCode } },
            collections: { nodes: collections },
          },
        },
      };
    }

    if (query === String(cartQueries.cart)) {
      if (!cart) return { data: { cart: null } };
      return {
        data: {
          cart: {
            id: CART_ID,
            lines: { nodes: cart.lines ?? [makeLine()] },
            discountCodes: cart.discountCodes ?? [],
            attributes: cart.attributes ?? [],
          },
        },
      };
    }

    if (query.includes("cartDiscountCodesUpdate")) {
      discountCodesUpdate(variables.discountCodes);
      return mutationResult("discountCodes", "cartDiscountCodesUpdate");
    }

    if (query.includes("cartAttributesUpdate")) {
      attributesUpdate(variables.attributes);
      return mutationResult("attributes", "cartAttributesUpdate");
    }

    throw new Error(`Unexpected query: ${query}`);
  });

  return {
    storefrontClient: { graphql } as unknown as StorefrontClient,
    graphql,
    discountCodesUpdate,
    attributesUpdate,
  };
}

interface ContextFixture extends StorefrontFixture {
  /**
   * The logged-in customer's loyalty metafield; `null` makes the visitor a guest. Defaults to
   * {@link loyaltyMetafield} for customer `1`.
   */
  customerLoyalty?: CustomerLoyaltyMetafield | null;
  /** What the customer lookup answers. Overrides `customerLoyalty`. */
  customerLookup?: CustomerLoyaltyLookup;
  /** `api.createCoupon` implementation; defaults to a success carrying `DISCOUNT10`. */
  createCoupon?: (params: CreateCouponParams) => Promise<unknown>;
}

/**
 * A customer account whose loyalty query answers `lookup`: `null` for a guest, a client that
 * reports a GraphQL error for `unavailable`, or one that returns the customer.
 */
export function customerAccountFor(lookup: CustomerLoyaltyLookup): CustomerAccountOptions | null {
  if (lookup.status === "guest") return null;

  if (lookup.status === "unavailable") {
    const graphql = async () => ({ errors: [{ message: "Customer Account API is down" }] });
    return makeCustomerAccount({ graphql }).customerAccount;
  }

  const { customerId = "gid://shopify/Customer/1", ...value } = lookup.loyalty ?? {};
  const loyalty = lookup.loyalty ? { value: JSON.stringify(value) } : null;
  const graphql = async () => ({ data: { customer: { id: customerId, loyalty } } });
  return makeCustomerAccount({ graphql }).customerAccount;
}

/** A request context over the fixture storefront and customer, and the spies tests assert on. */
export function makeContext({
  customerLoyalty = loyaltyMetafield(),
  customerLookup = customerLoyalty
    ? { status: "customer", loyalty: customerLoyalty }
    : { status: "guest" },
  createCoupon = async () => ({ data: { code: "DISCOUNT10" } }),
  ...fixture
}: ContextFixture = {}) {
  const storefront = makeStorefrontClient(fixture);
  const createCouponSpy = vi.fn(createCoupon);

  const context: Context = {
    storefrontClient: storefront.storefrontClient,
    api: { fetch: vi.fn(), createCoupon: createCouponSpy } as unknown as EasyPointsApi,
    customerAccount: customerAccountFor(customerLookup),
  };

  return { ...storefront, context, createCoupon: createCouponSpy };
}

/**
 * {@link makeContext} plus the Hydrogen route context the cart points handler receives: a `POST`
 * with `fields` as its form body and the `cart` cookie unless the fixture has no cart.
 */
export function makeHandlerContext(fields: Record<string, string>, fixture: ContextFixture = {}) {
  const setup = makeContext(fixture);

  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.append(key, value);

  const route = {
    request: new Request("https://shop.example/api/cart/points", {
      method: "POST",
      body,
      headers: fixture.cart === null ? {} : { cookie: "cart=c1" },
    }),
    storefrontClient: setup.storefrontClient,
    sessionManager: {},
    requestContext: {},
  } as unknown as ShopifyRouteHandlerContext;

  return { ...setup, route };
}

/** Builds a cart line, defaulting to product `1` / handle `a-product`, quantity 1. */
export function makeLine(overrides: Partial<CartLine> = {}): CartLine {
  return {
    id: "gid://shopify/CartLine/1",
    quantity: 1,
    merchandise: {
      product: { id: "gid://shopify/Product/1", handle: "a-product" },
      selectedOptions: [],
    },
    ...overrides,
  };
}

type QueryResult = { data?: unknown; errors?: { message: string }[] };

/** A customer account whose session returns `accessToken` and whose client answers with `graphql`. */
export function makeCustomerAccount({
  accessToken = "token",
  graphql = async () => ({ data: { customer: null } }),
}: {
  accessToken?: string;
  graphql?: () => Promise<QueryResult>;
}) {
  const getAccessToken = vi.fn(async () => (accessToken === "" ? undefined : accessToken));
  const graphqlSpy = vi.fn(graphql);

  return {
    customerAccount: {
      client: { graphql: graphqlSpy },
      session: { getAccessToken },
      sessionManager: {},
      requestContext: {},
    } as unknown as CustomerAccountOptions,
    getAccessToken,
    graphql: graphqlSpy,
  };
}
