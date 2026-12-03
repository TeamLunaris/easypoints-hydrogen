import { describe, expect, test } from "vite-plus/test";

import * as RedemptionError from "./redemption-error";

describe("RedemptionError.invalidPoints", () => {
  test("echoes the requested points", () => {
    expect(RedemptionError.invalidPoints(1.5)).toEqual({
      success: false,
      error: { code: "invalid_points", message: "Points must be a positive integer" },
      points: 1.5,
    });
  });

  test("echoes 0 for non-numeric input, which would serialize to null", () => {
    expect(RedemptionError.invalidPoints(Number("abc")).points).toBe(0);
  });
});
