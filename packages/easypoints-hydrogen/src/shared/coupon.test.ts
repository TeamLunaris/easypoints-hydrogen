import { describe, expect, test } from "vite-plus/test";

import * as Coupon from "./coupon";

describe("Coupon.fromResponse", () => {
  test("returns the coupon of a successful response", () => {
    expect(Coupon.fromResponse({ data: { code: "EP-100" } })).toEqual({
      ok: true,
      coupon: { code: "EP-100" },
    });
  });

  test("joins the API's error messages into redemption_failed", () => {
    const result = Coupon.fromResponse({
      errors: ["too few points", "blocked"],
      status: 422,
      title: "Unprocessable",
    });

    expect(result).toEqual({
      ok: false,
      error: {
        success: false,
        error: { code: "redemption_failed", message: "too few points, blocked" },
      },
    });
  });

  test("falls back to the error title when there are no messages", () => {
    const result = Coupon.fromResponse({ errors: [], status: 422, title: "Unprocessable" });

    expect(result.ok === false && !result.error.success && result.error.error.message).toBe(
      "Unprocessable",
    );
  });

  test("reports coupon_creation_failed when the response has no code", () => {
    const result = Coupon.fromResponse({ data: { code: "" } });

    expect(result.ok === false && !result.error.success && result.error.error.code).toBe(
      "coupon_creation_failed",
    );
  });
});
