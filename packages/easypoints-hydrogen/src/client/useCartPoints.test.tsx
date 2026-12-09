// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, test } from "vite-plus/test";

import { useCartPoints } from "./hooks/useCartPoints";

import { setupCartPointsFetch } from "../test-support/react";

import type { PointsCart } from "./hooks/useCartPoints";

const http = setupCartPointsFetch();

const cartOf = (...ids: string[]): PointsCart => ({
  lines: { nodes: ids.map((id) => ({ id })) },
});

describe("useCartPoints", () => {
  test("posts CALCULATE_POINTS to the cart-points handler", () => {
    renderHook(() => useCartPoints(cartOf("l1")));

    expect(http.requests).toHaveLength(1);
    expect(http.requests[0]).toMatchObject({
      url: "/api/cart/points",
      method: "POST",
      fields: { action: "CalculatePoints" },
    });
  });

  test("does not post while cart changes are pending", () => {
    renderHook(() => useCartPoints(cartOf("l1"), { isPending: true }));
    expect(http.requests).toHaveLength(0);
  });

  test("does not post when there is no cart or no lines", () => {
    renderHook(() => useCartPoints(null));
    renderHook(() => useCartPoints(cartOf()));
    expect(http.requests).toHaveLength(0);
  });

  test("maps the response and sums numeric points, ignoring null", async () => {
    const { result } = renderHook(() => useCartPoints(cartOf("l1", "l2", "l3")));

    await act(() => http.respond({ pointsMap: { l1: 100, l2: 50, l3: null } }));

    expect(result.current.pointsMap).toEqual({ l1: 100, l2: 50, l3: null });
    expect(result.current.totalPoints).toBe(150);
  });

  test("posts once the pending change is confirmed", () => {
    let cart = cartOf("l1");
    let isPending = true;
    const { rerender } = renderHook(() => useCartPoints(cart, { isPending }));
    expect(http.requests).toHaveLength(0);

    cart = cartOf("l1", "l2");
    isPending = false;
    act(() => rerender());
    expect(http.requests).toHaveLength(1);
  });

  test("does not post again for the same lines in a new cart object or order", () => {
    let cart = cartOf("l1", "l2");
    const { rerender } = renderHook(() => useCartPoints(cart));

    cart = cartOf("l2", "l1");
    act(() => rerender());
    expect(http.requests).toHaveLength(1);
  });

  test("posts again when the lines change, and aborts the stale request", async () => {
    let cart = cartOf("l1");
    const { result, rerender } = renderHook(() => useCartPoints(cart));

    cart = cartOf("l1", "l2");
    act(() => rerender());

    expect(http.requests).toHaveLength(2);
    expect(http.requests[0]?.signal?.aborted).toBe(true);

    await act(() => http.respond({ pointsMap: { l1: 100, l2: 50 } }));
    expect(result.current.totalPoints).toBe(150);
  });

  test("does not post again after a pending bounce with unchanged lines", async () => {
    let isPending = false;
    const { rerender } = renderHook(() => useCartPoints(cartOf("l1"), { isPending }));
    await act(() => http.respond({ pointsMap: { l1: 100 } }));

    isPending = true;
    act(() => rerender());
    isPending = false;
    act(() => rerender());

    expect(http.requests).toHaveLength(1);
  });

  test("posts again after a pending bounce that interrupted the request", () => {
    let isPending = false;
    const { rerender } = renderHook(() => useCartPoints(cartOf("l1"), { isPending }));

    isPending = true;
    act(() => rerender());
    isPending = false;
    act(() => rerender());

    expect(http.requests).toHaveLength(2);
    expect(http.requests[0]?.signal?.aborted).toBe(true);
  });

  test("keeps the previous map when a request fails, and retries on the next change", async () => {
    let isPending = false;
    let cart = cartOf("l1");
    const { result, rerender } = renderHook(() => useCartPoints(cart, { isPending }));
    await act(() => http.respond({ pointsMap: { l1: 100 } }));

    cart = cartOf("l1", "l2");
    act(() => rerender());
    await act(() => http.respond({ error: { code: "rate_limited", message: "slow down" } }, 429));
    expect(result.current.pointsMap).toEqual({ l1: 100 });

    isPending = true;
    act(() => rerender());
    isPending = false;
    act(() => rerender());
    expect(http.requests).toHaveLength(3);
  });

  test("clears the map when the cart has no lines", async () => {
    let cart = cartOf("l1");
    const { result, rerender } = renderHook(() => useCartPoints(cart));
    await act(() => http.respond({ pointsMap: { l1: 100 } }));
    expect(result.current.pointsMap).toEqual({ l1: 100 });

    cart = cartOf();
    act(() => rerender());
    expect(result.current.pointsMap).toEqual({});
    expect(result.current.totalPoints).toBe(0);
  });
});
