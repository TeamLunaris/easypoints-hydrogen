import { describe, expect, test } from "vite-plus/test";

import * as Points from "./points";

import { loyaltyMetafield } from "../test-support/fixtures/loyalty";
import { shopValue } from "../test-support/fixtures/shop";

const collection = (point_value: number, currency_value: number, active = true) => ({
  active,
  point_value,
  currency_value,
});

const base = {
  price: 1000,
  collections: [],
  shopLoyalty: shopValue(5),
  customerLoyalty: null,
  quantity: 1,
};

describe("Points.forProduct", () => {
  test("a guest earns the shop rate", () => {
    expect(Points.forProduct(base)).toEqual({ totalPoints: 50, singlePoints: 50 });
  });

  test("a customer earns their tier's rate", () => {
    const shopLoyalty = shopValue(5, {
      "tier-current": { currency_value: 100, percentage: 10, point_value: 1 },
    });
    const customerLoyalty = loyaltyMetafield({ tierUid: "tier-current" });

    expect(Points.forProduct({ ...base, shopLoyalty, customerLoyalty }).singlePoints).toBe(100);
  });

  test("a customer whose tier has no rule earns the shop rate", () => {
    const customerLoyalty = loyaltyMetafield({ tierUid: "tier-unknown" });

    expect(Points.forProduct({ ...base, customerLoyalty }).singlePoints).toBe(50);
  });

  test("adds the best active collection bonus ratio", () => {
    const collections = [collection(1, 100), collection(3, 100), collection(9, 100, false)];

    // 1000 × (5% + 3/100) = 80; the inactive 9/100 bonus is ignored.
    expect(Points.forProduct({ ...base, collections }).singlePoints).toBe(80);
  });

  test("rounds the line total down once, not per unit", () => {
    const points = Points.forProduct({
      ...base,
      price: 161,
      shopLoyalty: shopValue(1),
      quantity: 3,
    });

    // 1.61 points per unit: 1 for one unit, 4 (not 3) for three.
    expect(points).toEqual({ totalPoints: 4, singlePoints: 1 });
  });
});

describe("Points.isValid", () => {
  test("accepts a positive integer", () => {
    expect(Points.isValid(100)).toBe(true);
  });

  test.each([0, -5, 1.5, Number.NaN, Number.POSITIVE_INFINITY])("rejects %s", (points) => {
    expect(Points.isValid(points)).toBe(false);
  });
});
