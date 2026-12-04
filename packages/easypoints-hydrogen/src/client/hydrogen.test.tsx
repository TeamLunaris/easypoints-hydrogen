// @vitest-environment jsdom
// The client hooks against the real Hydrogen 2026.10 router and the cart-points handler: the
// browser's `fetch` goes straight into `handleShopifyRoutes`.

import { handleShopifyRoutes } from "@shopify/hydrogen";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";

import { useCartPoints } from "./hooks/useCartPoints";
import { useCartRedemption } from "./hooks/useCartRedemption";
import { createEasyPoints } from "../server/loyalty";

import { makeHydrogenClient } from "../test-support/hydrogen";

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init: RequestInit) => {
      // jsdom's FormData is not one Node's Request can read, so the form goes over as URL-encoded.
      const fields = new URLSearchParams(
        Object.fromEntries(init.body as FormData) as Record<string, string>,
      );
      const request = new Request(new URL(path, "https://shop.example"), {
        method: init.method,
        body: fields,
        headers: { cookie: "cart=c1" },
      });
      const { storefrontClient } = makeHydrogenClient(request);
      const easyPoints = createEasyPoints({ token: "t", storefrontClient });

      const response = await handleShopifyRoutes({
        request,
        requestContext: storefrontClient.requestContext,
        storefrontClient,
        sessionManager: {} as never,
        handlers: [easyPoints.handlers],
      });
      return response ?? new Response("Not Found", { status: 404 });
    }),
  );
});

afterEach(() => vi.unstubAllGlobals());

describe("client hooks on Hydrogen 2026.10", () => {
  test("useCartPoints reads the points the handler computes", async () => {
    const cart = { lines: { nodes: [{ id: "gid://shopify/CartLine/1", quantity: 2 }] } };
    const { result } = renderHook(() => useCartPoints(cart));

    await waitFor(() => expect(result.current.totalPoints).toBe(100));
    expect(result.current.pointsMap).toEqual({ "gid://shopify/CartLine/1": 100 });
  });

  test("useCartRedemption surfaces the handler's 401 for a guest", async () => {
    const onCartChange = vi.fn();
    const { result } = renderHook(() => useCartRedemption({ pointsBalance: 1000, onCartChange }));

    act(() => result.current.input.setValue("100"));
    act(() => result.current.form.submit());

    await waitFor(() => expect(result.current.form.isSubmitting).toBe(false));
    expect(result.current.result.error).toEqual({
      code: "customer_not_authenticated",
      message: "Customer is not authenticated",
    });
    expect(onCartChange).not.toHaveBeenCalled();
  });
});
