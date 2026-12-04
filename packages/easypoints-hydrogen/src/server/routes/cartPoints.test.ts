import { describe, expect, test, vi } from "vite-plus/test";

import { createCartPointsHandler } from "./cartPoints";
import { EasyPointsClientError } from "../errors";
import { CART_POINTS_ACTIONS as ACTIONS } from "../../shared/cartPoints";

import { makeHandlerContext, makeLine } from "../../test-support/context";
import { shopValue } from "../../test-support/fixtures/shop";

import type { CartLine } from "./cartPoints";

type Fixture = NonNullable<Parameters<typeof makeHandlerContext>[1]>;

/**
 * Runs the handler for one request and returns its result plus the spies. The storefront prices
 * every product at 10.00 with a 5% shop rate unless the fixture says otherwise.
 */
async function run(
  fields: Record<string, string>,
  fixture: Fixture = {},
  options: { lineFilter?: (line: CartLine) => boolean } = {},
) {
  const setup = makeHandlerContext(fields, { shopLoyalty: shopValue(5), ...fixture });
  const handler = createCartPointsHandler(setup.context, options);
  const result = await handler(setup.route);

  return { ...setup, result };
}

/** The data of a JSON result; fails the test for any other result type. */
function jsonData(result: Awaited<ReturnType<typeof run>>["result"]) {
  expect(result.type).toBe("json");
  return result.type === "json" ? result.data : undefined;
}

const cartUpdateFailed = {
  code: "cart_update_failed",
  message: "The cart could not be updated. Please try again.",
};

const invalidAction = {
  type: "error",
  error: {
    code: "invalid_action",
    message: "Expected the action field to be one of: CalculatePoints, RedeemPoints, UndoRedeem.",
  },
};

describe("handler", () => {
  test("serves POST /api/cart/points", () => {
    const { context } = makeHandlerContext({});
    const handler = createCartPointsHandler(context);

    expect([handler.pathname, handler.method]).toEqual(["/api/cart/points", "POST"]);
  });

  test("answers 400 when the action field is missing", async () => {
    expect((await run({})).result).toEqual(invalidAction);
  });

  test("answers 400 on an unrecognized action", async () => {
    expect((await run({ action: "Nope" })).result).toEqual(invalidAction);
  });
});

describe("UNDO_REDEEM", () => {
  test("removes only the tracked loyalty code and resolves null", async () => {
    const { result, discountCodesUpdate, attributesUpdate } = await run(
      { action: ACTIONS.UNDO_REDEEM },
      {
        cart: {
          discountCodes: [{ code: "DISCOUNT10" }, { code: "PROMO20" }],
          attributes: [{ key: "_loyaltyDiscountCode", value: "DISCOUNT10" }],
        },
      },
    );

    expect(jsonData(result)).toBe(null);
    expect(discountCodesUpdate).toHaveBeenCalledWith(["PROMO20"]);
    expect(attributesUpdate).toHaveBeenCalledWith([{ key: "_loyaltyDiscountCode", value: "" }]);
  });

  test("with no tracked code leaves existing codes untouched", async () => {
    const { discountCodesUpdate } = await run(
      { action: ACTIONS.UNDO_REDEEM },
      { cart: { discountCodes: [{ code: "PROMO20" }] } },
    );

    expect(discountCodesUpdate).toHaveBeenCalledWith(["PROMO20"]);
  });

  test("removes the discount code before it clears the tracked code", async () => {
    const { discountCodesUpdate, attributesUpdate } = await run(
      { action: ACTIONS.UNDO_REDEEM },
      { cart: { attributes: [{ key: "_loyaltyDiscountCode", value: "DISCOUNT10" }] } },
    );

    const [removeCodes] = discountCodesUpdate.mock.invocationCallOrder;
    const [clearAttribute] = attributesUpdate.mock.invocationCallOrder;
    expect(removeCodes).toBeLessThan(clearAttribute!);
  });

  test.each(["userErrors", "errors"] as const)(
    "answers 502 cart_update_failed and keeps the tracked code when removing it reports %s",
    async (kind) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const { result, attributesUpdate } = await run(
        { action: ACTIONS.UNDO_REDEEM },
        { failingMutation: { name: "discountCodes", with: kind } },
      );

      expect(result).toEqual({ type: "error", status: 502, error: cartUpdateFailed });
      expect(attributesUpdate).not.toHaveBeenCalled();
    },
  );

  test("answers 502 cart_update_failed when clearing the tracked code fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { result } = await run(
      { action: ACTIONS.UNDO_REDEEM },
      { failingMutation: { name: "attributes", with: "userErrors" } },
    );

    expect(result).toEqual({ type: "error", status: 502, error: cartUpdateFailed });
  });

  test("without a cart resolves null and changes nothing", async () => {
    const { result, discountCodesUpdate } = await run(
      { action: ACTIONS.UNDO_REDEEM },
      { cart: null },
    );

    expect(jsonData(result)).toBe(null);
    expect(discountCodesUpdate).not.toHaveBeenCalled();
  });
});

describe("CALCULATE_POINTS", () => {
  const calc = { action: ACTIONS.CALCULATE_POINTS };

  test("maps each eligible line to its points (price 10.00 @ 5% -> 50)", async () => {
    const { result } = await run(calc, {
      cart: { lines: [makeLine({ id: "line-1" }), makeLine({ id: "line-2" })] },
    });

    expect(jsonData(result)).toEqual({ pointsMap: { "line-1": 50, "line-2": 50 } });
  });

  test("lineFilter excludes lines from the points map", async () => {
    const { result } = await run(
      calc,
      { cart: { lines: [makeLine({ id: "keep" }), makeLine({ id: "skip" })] } },
      { lineFilter: (line) => line.id !== "skip" },
    );

    expect(jsonData(result)).toEqual({ pointsMap: { keep: 50 } });
  });

  test("resolves an empty points map when there is no cart", async () => {
    const { result } = await run(calc, { cart: null });

    expect(jsonData(result)).toEqual({ pointsMap: {} });
  });

  test("maps a line to null when its points are uncomputable", async () => {
    // No shop loyalty -> productPoints resolves null -> pointsMap entry is null (not omitted).
    const { result } = await run(calc, { shopLoyalty: null });

    expect(jsonData(result)).toEqual({ pointsMap: { "gid://shopify/CartLine/1": null } });
  });
});

describe("REDEEM_POINTS", () => {
  const redeem = (points: string) => ({ action: ACTIONS.REDEEM_POINTS, points });

  test("creates a coupon and applies its code on success", async () => {
    const { result, discountCodesUpdate, createCoupon } = await run(redeem("100"));

    expect(jsonData(result)).toEqual({ success: true, points: 100 });
    // The coupon API 422s on GIDs, so the customer and product IDs go as numeric IDs.
    expect(createCoupon).toHaveBeenCalledWith({
      customerId: "1",
      pointValue: 100,
      productIds: ["1"],
    });
    expect(discountCodesUpdate).toHaveBeenCalledWith(["DISCOUNT10"]);
  });

  test("records the applied code in the loyalty cart attribute", async () => {
    const { attributesUpdate } = await run(redeem("100"));

    expect(attributesUpdate).toHaveBeenCalledWith([
      { key: "_loyaltyDiscountCode", value: "DISCOUNT10" },
    ]);
  });

  test("records the code before it applies the discount codes", async () => {
    const { discountCodesUpdate, attributesUpdate } = await run(redeem("100"));

    const [recordCode] = attributesUpdate.mock.invocationCallOrder;
    const [applyCodes] = discountCodesUpdate.mock.invocationCallOrder;
    expect(recordCode).toBeLessThan(applyCodes!);
  });

  test.each(["userErrors", "errors"] as const)(
    "answers cart_update_failed without applying the code when recording it reports %s",
    async (kind) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const { result, discountCodesUpdate } = await run(redeem("100"), {
        failingMutation: { name: "attributes", with: kind },
      });

      expect(jsonData(result)).toEqual({ success: false, error: cartUpdateFailed });
      expect(discountCodesUpdate).not.toHaveBeenCalled();
    },
  );

  test.each(["userErrors", "errors"] as const)(
    "answers cart_update_failed when applying the discount codes reports %s",
    async (kind) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const { result } = await run(redeem("100"), {
        failingMutation: { name: "discountCodes", with: kind },
      });

      expect(jsonData(result)).toEqual({ success: false, error: cartUpdateFailed });
    },
  );

  test("keeps the cart's other attributes", async () => {
    const { attributesUpdate } = await run(redeem("100"), {
      cart: {
        attributes: [
          { key: "gift_note", value: "Happy birthday" },
          { key: "_loyaltyDiscountCode", value: "OLDLOYALTY" },
        ],
      },
    });

    expect(attributesUpdate).toHaveBeenCalledWith([
      { key: "gift_note", value: "Happy birthday" },
      { key: "_loyaltyDiscountCode", value: "DISCOUNT10" },
    ]);
  });

  test("merges the loyalty code with existing non-loyalty codes", async () => {
    const { discountCodesUpdate } = await run(redeem("100"), {
      cart: { discountCodes: [{ code: "PROMO20" }] },
    });

    expect(discountCodesUpdate).toHaveBeenCalledWith(["PROMO20", "DISCOUNT10"]);
  });

  test("replaces a prior loyalty code instead of stacking it", async () => {
    const { discountCodesUpdate } = await run(redeem("100"), {
      cart: {
        discountCodes: [{ code: "OLDLOYALTY" }, { code: "PROMO20" }],
        attributes: [{ key: "_loyaltyDiscountCode", value: "OLDLOYALTY" }],
      },
    });

    expect(discountCodesUpdate).toHaveBeenCalledWith(["PROMO20", "DISCOUNT10"]);
  });

  test("dedupes product ids and honors lineFilter when building the coupon", async () => {
    const line = (id: string, product: string) =>
      makeLine({
        id,
        merchandise: {
          product: { id: `gid://shopify/Product/${product}`, handle: product },
          selectedOptions: [],
        },
      });

    const { createCoupon } = await run(
      redeem("50"),
      { cart: { lines: [line("l1", "1"), line("l2", "1"), line("l3", "2"), line("l4", "3")] } },
      { lineFilter: (l) => l.merchandise.product.id !== "gid://shopify/Product/3" },
    );

    expect(createCoupon).toHaveBeenCalledWith({
      customerId: "1",
      pointValue: 50,
      productIds: ["1", "2"],
    });
  });

  test("answers 401 when the customer is not authenticated", async () => {
    const { result, createCoupon } = await run(redeem("100"), { customerLoyalty: null });

    expect(result).toEqual({
      type: "error",
      status: 401,
      error: { code: "customer_not_authenticated", message: "Customer is not authenticated" },
    });
    expect(createCoupon).not.toHaveBeenCalled();
  });

  test("answers no_points_balance for a customer without a loyalty metafield", async () => {
    const { result, createCoupon } = await run(redeem("100"), {
      customerLookup: { status: "customer", loyalty: null },
    });

    expect(jsonData(result)).toEqual({
      success: false,
      error: { code: "no_points_balance", message: "Customer has no points balance" },
    });
    expect(createCoupon).not.toHaveBeenCalled();
  });

  test("answers loyalty_unavailable when the customer query fails", async () => {
    const { result, createCoupon } = await run(redeem("100"), {
      customerLookup: { status: "unavailable" },
    });

    expect(jsonData(result)).toEqual({
      success: false,
      error: {
        code: "loyalty_unavailable",
        message: "The loyalty service is temporarily unavailable. Please try again later.",
      },
    });
    expect(createCoupon).not.toHaveBeenCalled();
  });

  const invalidPointsError = {
    code: "invalid_points",
    message: "Points must be a positive integer",
  };

  test("rejects non-integer points without calling the API", async () => {
    const { result, createCoupon, discountCodesUpdate } = await run(redeem("1.5"));

    expect(jsonData(result)).toEqual({ success: false, error: invalidPointsError });
    expect(createCoupon).not.toHaveBeenCalled();
    expect(discountCodesUpdate).not.toHaveBeenCalled();
  });

  test("rejects a non-numeric points value (NaN) without calling the API", async () => {
    const { result, createCoupon } = await run(redeem("abc"));

    expect(jsonData(result)).toEqual({ success: false, error: invalidPointsError });
    expect(createCoupon).not.toHaveBeenCalled();
  });

  test("rejects zero / negative points without calling the API", async () => {
    const zero = await run(redeem("0"));
    const negative = await run(redeem("-5"));

    expect(jsonData(zero.result)).toEqual({ success: false, error: invalidPointsError });
    expect(jsonData(negative.result)).toEqual({
      success: false,
      error: invalidPointsError,
    });
    expect(zero.createCoupon).not.toHaveBeenCalled();
    expect(negative.createCoupon).not.toHaveBeenCalled();
  });

  const emptyCart = {
    success: false,
    error: { code: "empty_cart", message: "Cart has no eligible lines to redeem against" },
  };

  test("short-circuits with empty_cart when there is no cart, without calling the API", async () => {
    const { result, createCoupon, discountCodesUpdate } = await run(redeem("100"), { cart: null });

    expect(jsonData(result)).toEqual(emptyCart);
    expect(createCoupon).not.toHaveBeenCalled();
    expect(discountCodesUpdate).not.toHaveBeenCalled();
  });

  test("short-circuits with empty_cart when every line is filtered out", async () => {
    const { result, createCoupon } = await run(redeem("100"), {}, { lineFilter: () => false });

    expect(jsonData(result)).toEqual(emptyCart);
    expect(createCoupon).not.toHaveBeenCalled();
  });

  test("surfaces a redemption_failed error joining the API error messages", async () => {
    const { result, discountCodesUpdate } = await run(redeem("100"), {
      createCoupon: async () => ({
        errors: ["too few points", "blocked"],
        status: 422,
        title: "Unprocessable Entity",
      }),
    });

    expect(jsonData(result)).toEqual({
      success: false,
      error: { code: "redemption_failed", message: "too few points, blocked" },
    });
    expect(discountCodesUpdate).not.toHaveBeenCalled();
  });

  test("falls back to the error title when the errors array is empty", async () => {
    const { result } = await run(redeem("100"), {
      createCoupon: async () => ({ errors: [], status: 422, title: "Unprocessable Entity" }),
    });

    expect(jsonData(result)).toEqual({
      success: false,
      error: { code: "redemption_failed", message: "Unprocessable Entity" },
    });
  });

  const couponCreationFailed = {
    success: false,
    error: { code: "coupon_creation_failed", message: "Coupon could not be created" },
  };

  test("surfaces coupon_creation_failed when the response has no code", async () => {
    const { result, discountCodesUpdate } = await run(redeem("100"), {
      createCoupon: async () => ({ data: { code: "" } }),
    });

    expect(jsonData(result)).toEqual(couponCreationFailed);
    expect(discountCodesUpdate).not.toHaveBeenCalled();
  });

  test("surfaces coupon_creation_failed when the response carries neither errors nor data", async () => {
    const { result } = await run(redeem("100"), { createCoupon: async () => ({}) });

    expect(jsonData(result)).toEqual(couponCreationFailed);
  });

  const loyaltyUnavailable = {
    success: false,
    error: {
      code: "loyalty_unavailable",
      message: "The loyalty service is temporarily unavailable. Please try again later.",
    },
  };

  test("surfaces loyalty_unavailable when the API 5xxes (client throws)", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { result, discountCodesUpdate } = await run(redeem("100"), {
      createCoupon: async () => {
        throw new EasyPointsClientError({
          endpoint: "/shopify/coupons",
          response: new Response(null, { status: 500, statusText: "Internal Server Error" }),
        });
      },
    });

    expect(jsonData(result)).toEqual(loyaltyUnavailable);
    expect(discountCodesUpdate).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  test("surfaces loyalty_unavailable when the API is unreachable (fetch rejects)", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { result, discountCodesUpdate, attributesUpdate } = await run(redeem("100"), {
      createCoupon: async () => {
        throw new Error("network down");
      },
    });

    expect(jsonData(result)).toEqual(loyaltyUnavailable);
    expect(discountCodesUpdate).not.toHaveBeenCalled();
    expect(attributesUpdate).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
