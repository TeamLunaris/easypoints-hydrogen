// Runs the package against the real Hydrogen 2026.10 request context, Storefront API client and
// router. Only the network is faked.

import { Cache, handleShopifyRoutes } from "@shopify/hydrogen";
import { createCustomerAccountClient } from "@shopify/hydrogen/customer-account";
import { describe, expect, test, vi } from "vite-plus/test";

import { createEasyPoints } from "./loyalty";
import { CART_POINTS_ACTIONS } from "../shared/cartPoints";

import { shopValue } from "../test-support/fixtures/shop";
import { makeHydrogenClient } from "../test-support/hydrogen";

import type { CreateEasyPointsOptions } from "./loyalty";
import type { CustomerSession } from "@shopify/hydrogen/customer-account";

const productArgs = { handle: "a-product", selectedOptions: [] };

async function postCartPoints(
  options: Omit<CreateEasyPointsOptions, "storefrontClient">,
  fields: Record<string, string> = { action: CART_POINTS_ACTIONS.CALCULATE_POINTS },
) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  const request = new Request("https://shop.example/api/cart/points", {
    method: "POST",
    body: form,
    headers: { cookie: "cart=c1" },
  });
  const { storefrontClient, sent } = makeHydrogenClient(request);

  const response = await handleShopifyRoutes({
    request,
    requestContext: storefrontClient.requestContext,
    storefrontClient,
    sessionManager: {
      getSessionOrigin: () => "https://shop.example",
      getSessionItem: () => undefined,
      setSessionItem: () => {},
      removeSessionItem: () => {},
    },
    handlers: [createEasyPoints({ ...options, storefrontClient }).handlers],
  });

  return { response, sent };
}

describe("on Hydrogen 2026.10", () => {
  test("prices product points in the shop's country (US), not the request's country", async () => {
    const { storefrontClient, sent } = makeHydrogenClient(
      new Request("https://shop.example/products/a"),
    );
    const easyPoints = createEasyPoints({ token: "t", storefrontClient });

    const points = await easyPoints.productPoints(productArgs);

    expect(points).toEqual({ totalPoints: 50, singlePoints: 50 });
    const product = sent.find((body) => body.query.includes("ProductLoyalty"));
    expect(product?.variables).toMatchObject({ handle: "a-product", shopCountry: "US" });
  });

  test("runs uncached queries when createEasyPoints has no cache", async () => {
    const { storefrontClient } = makeHydrogenClient(new Request("https://shop.example/"));
    const easyPoints = createEasyPoints({ token: "t", storefrontClient });

    expect(await easyPoints.getShopLoyalty()).toEqual(shopValue(5));
  });

  test("caches queries when both createEasyPoints and the client have a cache", async () => {
    const { storefrontClient } = makeHydrogenClient(new Request("https://shop.example/"), {
      withCache: true,
    });
    const easyPoints = createEasyPoints({ token: "t", storefrontClient, cache: Cache.long() });

    expect(await easyPoints.getShopLoyalty()).toEqual(shopValue(5));
  });

  test("a cache strategy on a client without a cache throws inside the client", async () => {
    const { storefrontClient } = makeHydrogenClient(new Request("https://shop.example/"));
    const easyPoints = createEasyPoints({ token: "t", storefrontClient, cache: Cache.long() });

    await expect(easyPoints.getShopLoyalty()).rejects.toThrow(
      /require a cache configured in createStorefrontClient/,
    );
  });

  test("handleShopifyRoutes serves POST /api/cart/points with the cart from the cookie", async () => {
    const { response, sent } = await postCartPoints({ token: "t" });

    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual({ pointsMap: { "gid://shopify/CartLine/1": 100 } });
    const cartQuery = sent.find((body) => body.query.includes("cart(id:"));
    expect(cartQuery?.variables).toMatchObject({ id: "gid://shopify/Cart/c1" });
  });

  test("queries the Customer Account API once per request, with the request's client", async () => {
    const fetch = vi.fn(
      async (_url: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ data: { customer: null } }), {
          headers: { "content-type": "application/json" },
        }),
    );
    const { storefrontClient } = makeHydrogenClient(new Request("https://one.example/products/a"));
    const { requestContext } = storefrontClient;
    const easyPoints = createEasyPoints({
      token: "t",
      storefrontClient,
      customerAccount: {
        client: createCustomerAccountClient({ shopId: "12345", requestContext, fetch }),
        session: { getAccessToken: async () => "shcat_1" } as unknown as CustomerSession,
        sessionManager: {} as never,
        requestContext,
      },
    });

    await easyPoints.getCustomerLoyalty();
    await easyPoints.productPoints(productArgs);

    expect(fetch).toHaveBeenCalledOnce();
    const [url, init] = fetch.mock.calls[0];
    expect(url instanceof Request ? url.url : url.toString()).toMatch(
      /^https:\/\/shopify\.com\/12345\/account\/customer\/api\//,
    );
    expect(new Headers(init?.headers).get("origin")).toBe("https://one.example");
  });

  test("a logged-in customer without loyalty data gets no_points_balance", async () => {
    const fetch = async () =>
      new Response(JSON.stringify({ data: { customer: { id: "gid://shopify/Customer/1" } } }), {
        headers: { "content-type": "application/json" },
      });
    const { storefrontClient } = makeHydrogenClient(new Request("https://shop.example/"));
    const { requestContext } = storefrontClient;

    const { response } = await postCartPoints(
      {
        token: "t",
        customerAccount: {
          client: createCustomerAccountClient({ shopId: "12345", requestContext, fetch }),
          session: { getAccessToken: async () => "shcat_1" } as unknown as CustomerSession,
          sessionManager: {} as never,
          requestContext,
        },
      },
      { action: CART_POINTS_ACTIONS.REDEEM_POINTS, points: "100" },
    );

    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual({
      success: false,
      error: { code: "no_points_balance", message: "Customer has no points balance" },
    });
  });

  test("a guest redemption answers 401", async () => {
    const { response } = await postCartPoints(
      { token: "t" },
      { action: CART_POINTS_ACTIONS.REDEEM_POINTS, points: "100" },
    );

    expect(response?.status).toBe(401);
  });

  test("the cart points handler applies cartPoints.lineFilter", async () => {
    const { response } = await postCartPoints({
      token: "t",
      cartPoints: { lineFilter: () => false },
    });

    expect(await response?.json()).toEqual({ pointsMap: {} });
  });

  test("handleShopifyRoutes answers 405 to GET /api/cart/points", async () => {
    const request = new Request("https://shop.example/api/cart/points");
    const { storefrontClient } = makeHydrogenClient(request);
    const easyPoints = createEasyPoints({ token: "t", storefrontClient });

    const response = await handleShopifyRoutes({
      request,
      requestContext: storefrontClient.requestContext,
      storefrontClient,
      sessionManager: {} as never,
      handlers: [easyPoints.handlers],
    });

    expect(response?.status).toBe(405);
  });
});
