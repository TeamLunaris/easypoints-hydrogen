// The redeem action's failure responses, one per error code.

import type { PointsActionError } from "./cartPoints";

/** A failed redemption, always with an error code. */
export type Failure = { success: false; error: Required<PointsActionError> };

const failure = (code: string, message: string): Failure => ({
  success: false,
  error: { code, message },
});

/** `invalid_points`: the amount is not a positive integer. */
export function invalidPoints(): Failure {
  return failure("invalid_points", "Points must be a positive integer");
}

/** `empty_cart`: the cart has no lines to redeem against. */
export function emptyCart(): Failure {
  return failure("empty_cart", "Cart has no eligible lines to redeem against");
}

/** `no_points_balance`: a logged-in customer without loyalty data. */
export function noPointsBalance(): Failure {
  return failure("no_points_balance", "Customer has no points balance");
}

/** `loyalty_unavailable`: the loyalty service or the customer query failed. */
export function loyaltyUnavailable(): Failure {
  return failure(
    "loyalty_unavailable",
    "The loyalty service is temporarily unavailable. Please try again later.",
  );
}

/** `redemption_failed`: the easyPoints API refused the coupon (4xx), with its message. */
export function redemptionFailed(message: string): Failure {
  return failure("redemption_failed", message);
}

/** `coupon_creation_failed`: the easyPoints API answered without a coupon code. */
export function couponCreationFailed(): Failure {
  return failure("coupon_creation_failed", "Coupon could not be created");
}

/** `cart_update_failed`: the cart write failed after the coupon was created; a retry is safe. */
export function cartUpdateFailed(): Failure {
  return failure("cart_update_failed", "The cart could not be updated. Please try again.");
}
