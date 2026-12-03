import { gidToId } from "./gid";

import type { Coupon } from "./coupon";

/**
 * The cart attribute that records the code the last redemption applied, so a new redemption or an
 * undo removes only that code. The leading underscore hides it from checkout.
 */
export const CODE_ATTRIBUTE = "_loyaltyDiscountCode";

/** The numeric IDs of the products a coupon covers, each once. */
export function eligibleProductIds(
  lines: { merchandise: { product: { id: string } } }[],
): string[] {
  const productIds = lines.map((line) => gidToId(line.merchandise.product.id));
  return Array.from(new Set(productIds));
}

/** The code the last redemption applied to the cart, or `null`. */
export function appliedCode(attributes: { key: string; value?: string | null }[]): string | null {
  const attribute = attributes.find((a) => a.key === CODE_ATTRIBUTE);
  return attribute?.value || null;
}

/** The cart's discount codes with the coupon's code in place of the previously applied one. */
export function applyCoupon(codes: string[], applied: string | null, coupon: Coupon): string[] {
  const otherCodes = codes.filter((code) => code !== applied && code !== coupon.code);
  return [...otherCodes, coupon.code];
}

/** The cart's discount codes without the applied loyalty code. */
export function removeCode(codes: string[], applied: string | null): string[] {
  return codes.filter((code) => code !== applied);
}
