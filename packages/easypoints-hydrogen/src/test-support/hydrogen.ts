// A real Hydrogen 2026.10 request context and Storefront API client whose network answers the
// loyalty and cart queries from fixtures.

import {
  createShopifyRequestContext,
  createStorefrontClient,
  defineShopifyI18n,
} from "@shopify/hydrogen";
import { vi } from "vite-plus/test";

import { shopValue } from "./fixtures/shop";

import type { CacheInstance } from "@shopify/hydrogen";

const i18n = defineShopifyI18n({ defaultLocale: { country: "JP", language: "JA" } });

const PRODUCT = {
  id: "gid://shopify/Product/1",
  selectedOrFirstAvailableVariant: { price: { amount: "10.00", currencyCode: "USD" } },
  collections: { nodes: [] },
};

const CART = {
  id: "gid://shopify/Cart/c1",
  lines: {
    nodes: [
      {
        id: "gid://shopify/CartLine/1",
        quantity: 2,
        merchandise: {
          product: { id: "gid://shopify/Product/1", handle: "a-product" },
          selectedOptions: [],
        },
      },
    ],
  },
  discountCodes: [],
  attributes: [],
};

const noCache: CacheInstance = {
  match: async () => undefined,
  put: async () => {},
  delete: async () => false,
} as unknown as CacheInstance;

/** A Storefront API client for `request` whose network answers the loyalty and cart queries. */
export function makeHydrogenClient(request: Request, { withCache = false } = {}) {
  const sent: { query: string; variables: Record<string, unknown> }[] = [];

  const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(init?.body as string) as (typeof sent)[number];
    sent.push(body);

    const data = body.query.includes("ShopLoyalty")
      ? { shop: { loyalty: { value: JSON.stringify(shopValue(5)) } } }
      : body.query.includes("ProductLoyalty")
        ? { product: PRODUCT }
        : { cart: CART };

    return new Response(JSON.stringify({ data }), {
      headers: { "content-type": "application/json" },
    });
  });

  const storefrontClient = createStorefrontClient({
    type: "public",
    requestContext: createShopifyRequestContext({ request, i18n }),
    config: {
      storeDomain: "solaris-test.myshopify.com",
      publicStorefrontToken: "public-token",
      fetch,
      ...(withCache ? { cache: noCache } : {}),
    },
  });

  return { storefrontClient, sent };
}
