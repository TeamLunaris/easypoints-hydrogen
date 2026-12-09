// Browser-safe contract between the cart-points handler (`server/routes/cartPoints.ts`) and the
// client hooks. It holds no secrets and no server-only code.

/** Path the cart-points handler serves. Hydrogen also matches it under a locale prefix. */
export const CART_POINTS_ROUTE_PATH = "/api/cart/points";

/** The `action` form-field values the dispatcher switches on. */
export const CART_POINTS_ACTIONS = {
  CALCULATE_POINTS: "CalculatePoints",
  REDEEM_POINTS: "RedeemPoints",
  UNDO_REDEEM: "UndoRedeem",
} as const;

/**
 * Error returned by the redeem and undo actions. `code` is `invalid_points`, `no_points_balance`,
 * `empty_cart`, `redemption_failed`, `coupon_creation_failed`, `loyalty_unavailable` or
 * `cart_update_failed` from the handler, and `network_error` from the client hooks.
 */
export interface PointsActionError {
  code?: string;
  message: string;
}

/**
 * Response for the `CALCULATE_POINTS` action: line id → points (or `null` when uncomputable).
 * Always a present object — an absent or empty cart yields an empty `pointsMap`, never `null`.
 */
export type CalculatePointsResponse = {
  pointsMap: Record<string, number | null>;
};

/** Response for the `REDEEM_POINTS` action: the redeemed points, or the error. */
export type RedeemPointsResponse =
  | { success: true; points: number }
  | { success: false; error: PointsActionError };
