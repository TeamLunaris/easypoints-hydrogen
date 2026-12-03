// The redeem action's failure responses, one per error code. Every one echoes the requested points.

import type { RedeemPointsResponse } from "./cartPoints";

const failure = (code: string, message: string, points: number): RedeemPointsResponse => ({
  success: false,
  error: { code, message },
  points,
});

/** `invalid_points`: the amount is not a positive integer. */
export function invalidPoints(points: number): RedeemPointsResponse {
  // NaN would serialize to null, so non-numeric input echoes 0.
  const echoed = Number.isFinite(points) ? points : 0;
  return failure("invalid_points", "Points must be a positive integer", echoed);
}

/** `empty_cart`: the cart has no lines to redeem against. */
export function emptyCart(points: number): RedeemPointsResponse {
  return failure("empty_cart", "Cart has no eligible lines to redeem against", points);
}

/** `loyalty_unavailable`: the loyalty service failed (5xx or network). */
export function loyaltyUnavailable(points: number): RedeemPointsResponse {
  return failure(
    "loyalty_unavailable",
    "The loyalty service is temporarily unavailable. Please try again later.",
    points,
  );
}

/** `redemption_failed`: the easyPoints API refused the coupon (4xx), with its message. */
export function redemptionFailed(message: string, points: number): RedeemPointsResponse {
  return failure("redemption_failed", message, points);
}

/** `coupon_creation_failed`: the easyPoints API answered without a coupon code. */
export function couponCreationFailed(points: number): RedeemPointsResponse {
  return failure("coupon_creation_failed", "Coupon could not be created", points);
}
