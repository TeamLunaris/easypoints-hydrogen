import * as RedemptionError from "./redemption-error";

import type { RedeemPointsResponse } from "./cartPoints";
import type { CreateCouponResponse, ErrorResponse } from "./loyalty-schema";

/** A discount coupon the easyPoints API issued for a redemption. */
export interface Coupon {
  /** The discount code to put on the cart. */
  code: string;
}

/**
 * The coupon in an easyPoints `POST /shopify/coupons` response, or the redemption error the
 * response stands for: `redemption_failed` for a 4xx, `coupon_creation_failed` without a code.
 */
export function fromResponse(
  response: CreateCouponResponse | ErrorResponse,
): { ok: true; coupon: Coupon } | { ok: false; error: RedeemPointsResponse } {
  if ("errors" in response) {
    const message = response.errors?.length ? response.errors.join(", ") : response.title;
    const error = RedemptionError.redemptionFailed(message);
    return { ok: false, error };
  }

  if ("data" in response && response.data?.code) {
    const coupon: Coupon = { code: response.data.code };
    return { ok: true, coupon };
  }

  return { ok: false, error: RedemptionError.couponCreationFailed() };
}
