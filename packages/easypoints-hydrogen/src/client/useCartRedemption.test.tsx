// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, test, vi } from "vite-plus/test";

import { useCartRedemption } from "./hooks/useCartRedemption";

import { account } from "../test-support/fixtures/loyalty";
import { createWrapper, setupCartPointsFetch } from "../test-support/react";

const http = setupCartPointsFetch();

/** A hook with 1000 points whose field holds `points`, ready to submit. */
function renderRedemption(points = "300", params = {}) {
  const hook = renderHook(() => useCartRedemption({ pointsBalance: 1000, ...params }));
  act(() => hook.result.current.input.setValue(points));
  return hook;
}

describe("useCartRedemption", () => {
  describe("input validation + clamping", () => {
    test("accepts a positive integer within balance", () => {
      const { result } = renderHook(() => useCartRedemption({ pointsBalance: 1000 }));

      act(() => result.current.input.setValue("500"));
      expect(result.current.input.value).toBe("500");
      expect(result.current.form.isValid).toBe(true);
    });

    test("clamps values above the balance down to the balance", () => {
      const { result } = renderHook(() => useCartRedemption({ pointsBalance: 1000 }));

      act(() => result.current.input.setValue("1001"));
      expect(result.current.input.value).toBe("1000");
      expect(result.current.form.isValid).toBe(true);
    });

    test("clamps non-positive values to empty (not submittable)", () => {
      const { result } = renderHook(() => useCartRedemption({ pointsBalance: 1000 }));

      act(() => result.current.input.setValue("0"));
      expect(result.current.input.value).toBe("");
      expect(result.current.form.isValid).toBe(false);

      act(() => result.current.input.setValue("-5"));
      expect(result.current.input.value).toBe("");
      expect(result.current.form.isValid).toBe(false);
    });

    test("truncates non-integer input to an integer", () => {
      const { result } = renderHook(() => useCartRedemption({ pointsBalance: 1000 }));

      act(() => result.current.input.setValue("3.5"));
      expect(result.current.input.value).toBe("3");
      expect(result.current.form.isValid).toBe(true);
    });

    test("clears non-numeric input to empty", () => {
      const { result } = renderHook(() => useCartRedemption({ pointsBalance: 1000 }));

      act(() => result.current.input.setValue("abc"));
      expect(result.current.input.value).toBe("");
      expect(result.current.form.isValid).toBe(false);
    });

    test("rejects everything while cart changes are pending", () => {
      const { result } = renderHook(() =>
        useCartRedemption({ pointsBalance: 1000, isPending: true }),
      );

      act(() => result.current.input.setValue("500"));
      expect(result.current.form.isValid).toBe(false);
    });
  });

  describe("stepper helpers", () => {
    test("increment / decrement move by the adaptive step, clamped to [0, balance]", () => {
      const { result } = renderHook(() => useCartRedemption({ pointsBalance: 1000 }));
      // balance 1000 -> step 100.

      act(() => result.current.input.increment());
      expect(result.current.input.value).toBe("100");

      act(() => result.current.input.decrement());
      expect(result.current.input.value).toBe(""); // 100 - 100 -> 0 -> empty

      act(() => result.current.input.setValue("950"));
      act(() => result.current.input.increment());
      expect(result.current.input.value).toBe("1000"); // 950 + 100 clamps to balance
    });

    test("setMax fills the full balance", () => {
      const { result } = renderHook(() => useCartRedemption({ pointsBalance: 750 }));

      act(() => result.current.input.setMax());
      expect(result.current.input.value).toBe("750");
      expect(result.current.form.isValid).toBe(true);
    });
  });

  describe("adaptive stepper", () => {
    test.each([
      [50, 1],
      [100, 10],
      [1000, 100],
      [5000, 500],
    ])("balance %i -> step %i", (balance, expectedStep) => {
      const { result } = renderHook(() => useCartRedemption({ pointsBalance: balance }));
      expect(result.current.input.step).toBe(expectedStep);
    });
  });

  describe("redeem", () => {
    test("posts the REDEEM action and surfaces redeemedPoints on success", async () => {
      const { result } = renderRedemption("300");

      act(() => result.current.form.submit());
      expect(http.requests[0]).toMatchObject({
        url: "/api/cart/points",
        method: "POST",
        fields: { action: "RedeemPoints", points: "300" },
      });
      expect(result.current.form.isSubmitting).toBe(true);

      await act(() => http.respond({ success: true, points: 300 }));

      expect(result.current.form.isSubmitting).toBe(false);
      expect(result.current.result).toEqual({ redeemedPoints: 300, error: null });
    });

    test("calls onCartChange after a successful redeem", async () => {
      const onCartChange = vi.fn();
      const { result } = renderRedemption("300", { onCartChange });

      act(() => result.current.form.submit());
      expect(onCartChange).not.toHaveBeenCalled();

      await act(() => http.respond({ success: true, points: 300 }));
      expect(onCartChange).toHaveBeenCalledTimes(1);
    });

    test("ignores a second submit while one is in flight", () => {
      const { result } = renderRedemption("300");

      act(() => {
        result.current.form.submit();
        result.current.form.submit();
      });

      expect(http.requests).toHaveLength(1);
    });

    test("is a no-op while cart changes are pending", () => {
      const { result } = renderRedemption("100", { isPending: true });

      act(() => result.current.form.submit());
      expect(http.requests).toHaveLength(0);
    });

    test("is not submittable with empty input", () => {
      const { result } = renderHook(() => useCartRedemption({ pointsBalance: 100 }));

      act(() => result.current.form.submit());
      expect(result.current.form.isValid).toBe(false);
      expect(http.requests).toHaveLength(0);
    });
  });

  describe("undo", () => {
    test("posts the UNDO action, clears the field and redeemed state, then calls onCartChange", async () => {
      const onCartChange = vi.fn();
      const { result } = renderRedemption("200", { onCartChange });
      act(() => result.current.form.submit());
      await act(() => http.respond({ success: true, points: 200 }));

      act(() => result.current.form.undo());
      expect(http.requests[1]?.fields).toEqual({ action: "UndoRedeem" });
      expect(result.current.input.value).toBe("");
      expect(result.current.result.redeemedPoints).toBe(null);

      await act(() => http.respond(null));
      expect(result.current.result).toEqual({ redeemedPoints: null, error: null });
      expect(onCartChange).toHaveBeenCalledTimes(2);
    });
  });

  describe("error", () => {
    test("populates from a failed redeem and does not call onCartChange", async () => {
      const onCartChange = vi.fn();
      const { result } = renderRedemption("300", { onCartChange });

      act(() => result.current.form.submit());
      await act(() =>
        http.respond({
          success: false,
          error: { code: "redemption_failed", message: "Coupon could not be created" },
        }),
      );

      expect(result.current.result).toEqual({
        redeemedPoints: null,
        error: { code: "redemption_failed", message: "Coupon could not be created" },
      });
      expect(onCartChange).not.toHaveBeenCalled();
    });

    test("populates from the handler's error response", async () => {
      const { result } = renderRedemption("300");

      act(() => result.current.form.submit());
      await act(() =>
        http.respond(
          {
            error: { code: "customer_not_authenticated", message: "Customer is not authenticated" },
          },
          401,
        ),
      );

      expect(result.current.result.error).toEqual({
        code: "customer_not_authenticated",
        message: "Customer is not authenticated",
      });
    });

    test("reports a network failure and re-enables the form", async () => {
      const { result } = renderRedemption("300");

      act(() => result.current.form.submit());
      await act(() => http.respond("network"));

      expect(result.current.result.error?.code).toBe("network_error");
      expect(result.current.form.isSubmitting).toBe(false);
    });

    test("clears a previous error when a new submit starts", async () => {
      const { result } = renderRedemption("300");

      act(() => result.current.form.submit());
      await act(() => http.respond({ success: false, error: { message: "nope" } }));
      expect(result.current.result.error).not.toBe(null);

      act(() => result.current.form.submit());
      expect(result.current.result.error).toBe(null);

      await act(() => http.respond({ success: true, points: 300 }));
      expect(result.current.result).toEqual({ redeemedPoints: 300, error: null });
    });
  });

  describe("provider fallback", () => {
    test("reads the balance from the provider", () => {
      const { result } = renderHook(() => useCartRedemption(), {
        wrapper: createWrapper({ customerLoyalty: account(800) }),
      });

      act(() => result.current.input.setValue("800"));
      expect(result.current.form.isValid).toBe(true);

      act(() => result.current.form.submit());
      expect(http.requests[0]?.fields).toEqual({ action: "RedeemPoints", points: "800" });
    });

    test("explicit params win over the provider", () => {
      const { result } = renderHook(() => useCartRedemption({ pointsBalance: 50 }), {
        wrapper: createWrapper({ customerLoyalty: account(800) }),
      });

      act(() => result.current.input.setValue("800"));
      // Clamped to the explicit balance of 50, not the provider's 800.
      expect(result.current.input.value).toBe("50");
    });
  });

  describe("no redeemable balance", () => {
    test("stays render-safe and never submittable when there is no balance", () => {
      // No explicit param and no provider loyalty -> null balance (guest / un-enrolled customer).
      const { result } = renderHook(() => useCartRedemption());

      expect(result.current.pointsBalance).toBe(null);
      expect(result.current.form.isValid).toBe(false);

      // The input clamps to a 0 balance, so the form can't be coaxed into a submittable state.
      act(() => result.current.input.setValue("500"));
      expect(result.current.input.value).toBe("");
      expect(result.current.form.isValid).toBe(false);
    });
  });
});
