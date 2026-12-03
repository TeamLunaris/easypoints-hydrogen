import { describe, expect, test } from "vite-plus/test";

import * as RedemptionError from "./redemption-error";

describe("RedemptionError", () => {
  test("builds a failure response with the error code and message", () => {
    expect(RedemptionError.invalidPoints()).toEqual({
      success: false,
      error: { code: "invalid_points", message: "Points must be a positive integer" },
    });
  });

  test("carries the easyPoints API's message in redemption_failed", () => {
    expect(RedemptionError.redemptionFailed("too few points")).toEqual({
      success: false,
      error: { code: "redemption_failed", message: "too few points" },
    });
  });
});
