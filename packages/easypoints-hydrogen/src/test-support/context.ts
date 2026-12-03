// Server-side stand-ins: a Storefront API client that answers the loyalty queries, the cart query and
// the two cart mutations from fixtures, the services the cart points handler calls, and a customer account.

import { cartQueries } from "@shopify/hydrogen";
import { vi } from "vite-plus/test";

import { PRODUCT_LOYALTY_QUERY, SHOP_LOYALTY_QUERY } from "../server/graphql";
import { productPoints } from "../server/product";

import type { CustomerAccountOptions, CustomerLoyaltyLookup } from "../server/loyalty-customer";
import type { ProductPointsSources } from "../server/product";
import type { CartLine, CartPointsServices } from "../server/routes/cartPoints";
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
}: StorefrontFixture = {}) {
  const discountCodesUpdate = vi.fn((_codes: string[]) => {});
  const attributesUpdate = vi.fn((_attributes: { key: string; value: string }[]) => {});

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
      return { data: { cartDiscountCodesUpdate: { userErrors: [] } } };
    }

    if (query.includes("cartAttributesUpdate")) {
      attributesUpdate(variables.attributes);
      return { data: { cartAttributesUpdate: { userErrors: [] } } };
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

interface ServicesFixture extends StorefrontFixture {
  /** Customer `getCustomerLoyalty` resolves to. */
  customerLoyalty?: CustomerLoyaltyMetafield | null;
  /** What `lookupCustomerLoyalty` resolves to. Defaults to a guest when `customerLoyalty` is null. */
  customerLookup?: CustomerLoyaltyLookup;
  /** `api.createCoupon` implementation; defaults to a success carrying `DISCOUNT10`. */
  createCoupon?: (params: CreateCouponParams) => Promise<unknown>;
}

/** The `productPoints` sources for a fixture storefront and a fixed customer loyalty. */
export function makeProductPointsSources({
  customerLoyalty = null,
  ...fixture
}: ServicesFixture = {}): ProductPointsSources {
  return {
    storefrontClient: makeStorefrontClient(fixture).storefrontClient,
    getCustomerLoyalty: async () => customerLoyalty,
  };
}

/**
 * The services the cart points handler calls, the handler context it receives, and the spies tests
 * assert on. `productPoints` is the real one, over the fixture storefront.
 */
export function makeHandlerContext(
  fields: Record<string, string>,
  {
    customerLoyalty = { customerId: "gid://shopify/Customer/1" } as CustomerLoyaltyMetafield,
    createCoupon = async () => ({ data: { code: "DISCOUNT10" } }),
    customerLookup = customerLoyalty
      ? { status: "customer", loyalty: customerLoyalty }
      : { status: "guest" },
    ...fixture
  }: ServicesFixture = {},
) {
  const storefront = makeStorefrontClient(fixture);
  const createCouponSpy = vi.fn(createCoupon);

  const services = {
    productPoints: (args) =>
      productPoints(
        {
          storefrontClient: storefront.storefrontClient,
          getCustomerLoyalty: async () => customerLoyalty,
        },
        args,
      ),
    lookupCustomerLoyalty: async () => customerLookup,
    api: { fetch: vi.fn(), createCoupon: createCouponSpy },
  } as CartPointsServices;

  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.append(key, value);

  const context = {
    request: new Request("https://shop.example/api/cart/points", {
      method: "POST",
      body,
      headers: fixture.cart === null ? {} : { cookie: "cart=c1" },
    }),
    storefrontClient: storefront.storefrontClient,
    sessionManager: {},
    requestContext: {},
  } as unknown as ShopifyRouteHandlerContext;

  return { ...storefront, services, context, createCoupon: createCouponSpy };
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
