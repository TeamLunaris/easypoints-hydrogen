// The redeem action's failure responses, one per error code.

import type { RedeemPointsResponse } from "./cartPoints";

const failure = (code: string, message: string): RedeemPointsResponse => ({
  success: false,
  error: { code, message },
});

/** `invalid_points`: the amount is not a positive integer. */
export function invalidPoints(): RedeemPointsResponse {
  return failure("invalid_points", "Points must be a positive integer");
}

/** `empty_cart`: the cart has no lines to redeem against. */
export function emptyCart(): RedeemPointsResponse {
  return failure("empty_cart", "Cart has no eligible lines to redeem against");
}

/** `loyalty_unavailable`: the loyalty service failed (5xx or network). */
export function loyaltyUnavailable(): RedeemPointsResponse {
  return failure(
    "loyalty_unavailable",
    "The loyalty service is temporarily unavailable. Please try again later.",
  );
}

/** `redemption_failed`: the easyPoints API refused the coupon (4xx), with its message. */
export function redemptionFailed(message: string): RedeemPointsResponse {
  return failure("redemption_failed", message);
}

/** `coupon_creation_failed`: the easyPoints API answered without a coupon code. */
export function couponCreationFailed(): RedeemPointsResponse {
  return failure("coupon_creation_failed", "Coupon could not be created");
}
