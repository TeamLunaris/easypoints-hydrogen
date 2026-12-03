import { describe, expect, test } from "vite-plus/test";

import * as Redemption from "./redemption";

const line = (productId: string) => ({ merchandise: { product: { id: productId } } });

describe("Redemption.eligibleProductIds", () => {
  test("returns numeric product ids, each once", () => {
    const lines = [
      line("gid://shopify/Product/1"),
      line("gid://shopify/Product/2"),
      line("gid://shopify/Product/1"),
    ];

    expect(Redemption.eligibleProductIds(lines)).toEqual(["1", "2"]);
  });
});

describe("Redemption.appliedCode", () => {
  test("reads the code from the cart attribute", () => {
    expect(Redemption.appliedCode([{ key: "_loyaltyDiscountCode", value: "EP-1" }])).toBe("EP-1");
  });

  test("is null when the attribute is empty or absent", () => {
    expect(Redemption.appliedCode([{ key: "_loyaltyDiscountCode", value: "" }])).toBe(null);
    expect(Redemption.appliedCode([{ key: "other", value: "x" }])).toBe(null);
  });
});

describe("Redemption.applyCoupon", () => {
  test("replaces the previously applied code and keeps the others", () => {
    expect(Redemption.applyCoupon(["PROMO", "EP-1"], "EP-1", { code: "EP-2" })).toEqual([
      "PROMO",
      "EP-2",
    ]);
  });

  test("does not duplicate a code already on the cart", () => {
    expect(Redemption.applyCoupon(["EP-2"], null, { code: "EP-2" })).toEqual(["EP-2"]);
  });
});

describe("Redemption.removeCode", () => {
  test("removes only the applied code", () => {
    expect(Redemption.removeCode(["PROMO", "EP-1"], "EP-1")).toEqual(["PROMO"]);
  });

  test("keeps every code when none was applied", () => {
    expect(Redemption.removeCode(["PROMO"], null)).toEqual(["PROMO"]);
  });
});
