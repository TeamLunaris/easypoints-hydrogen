import { CustomerNotAuthenticatedError } from "../errors";
import { productPoints } from "../product";
// Browser-safe route contract (action ids + response types). The server handler and the client
// hooks share this single source of truth; see `shared/cartPoints`.
import { CART_POINTS_ACTIONS as ACTIONS } from "../../shared/cartPoints";
import * as Coupon from "../../shared/coupon";
import { gidToId } from "../../shared/gid";
import * as Points from "../../shared/points";
import * as Redemption from "../../shared/redemption";
import * as RedemptionError from "../../shared/redemption-error";

import type { EasyPointsClient } from "../loyalty";
import type { CalculatePointsResponse, RedeemPointsResponse } from "../../shared/cartPoints";
import type { SelectedOptionInput } from "@shopify/hydrogen/storefront-api-types";

/** A cart line, narrowed to the fields the points actions read. */
export interface CartLine {
  id: string;
  quantity: number;
  merchandise: {
    product: { id: string; handle: string };
    selectedOptions: SelectedOptionInput[];
  };
}

/** Cart shape returned by `cart.get()`, narrowed to the fields the points actions read. */
type CartData = {
  lines?: { nodes?: CartLine[] } | null;
  discountCodes?: { code: string; applicable?: boolean }[] | null;
  attributes?: { key: string; value?: string | null }[] | null;
} | null;

/** The Hydrogen cart handler surface the actions use. */
interface Cart {
  get: () => Promise<CartData>;
  updateDiscountCodes: (codes: string[]) => Promise<unknown>;
  updateAttributes: (attributes: { key: string; value: string }[]) => Promise<unknown>;
}

/** The request context the dispatcher operates against. */
interface ActionContext {
  cart: Cart;
  loyalty: EasyPointsClient;
}

/** Args passed to the returned `action` dispatcher (mirrors a React Router action). */
interface ActionArgs {
  request: Request;
  context: ActionContext;
}

/** Options for {@link createCartPointsAction}. */
export interface CreateCartPointsActionOptions {
  /**
   * Predicate selecting which cart lines participate in points math and redemption. Defaults to
   * including every line. Use it to exclude lines the merchant doesn't reward (e.g. shipping
   * protection): `lineFilter: (line) => line.merchandise.product.id !== PROTECTION_ID`.
   */
  lineFilter?: (line: CartLine) => boolean;
}

/**
 * Builds the cart points `action` dispatcher.
 *
 * The returned function is mounted as the `action` of a resource route (default path
 * {@link CART_POINTS_ROUTE_PATH}). It reads the `action` form field and dispatches to one of
 * {@link ACTIONS}:
 * - `CALCULATE_POINTS` → `{ pointsMap }` keyed by line id;
 * - `REDEEM_POINTS` → creates a coupon, merges its code into the cart's existing discount codes
 *   (replacing a prior loyalty code, preserving the rest), and records it in the
 *   {@link Redemption.CODE_ATTRIBUTE} cart attribute;
 * - `UNDO_REDEEM` → removes only the tracked loyalty discount code, leaving other codes intact.
 *
 * @param options - See {@link CreateCartPointsActionOptions} (notably `lineFilter`).
 * @returns The `action` dispatcher.
 */
export function createCartPointsAction(options: CreateCartPointsActionOptions = {}) {
  const lineFilter = options.lineFilter ?? (() => true);

  /** Returns the cart's eligible lines (after `lineFilter`). */
  function eligibleLines(cart: CartData): CartLine[] {
    return (cart?.lines?.nodes ?? []).filter(lineFilter);
  }

  /**
   * Calculates the total loyalty points for each eligible line in the current cart.
   */
  async function calculatePoints(context: ActionContext): Promise<CalculatePointsResponse> {
    const cart = await context.cart.get();
    const cartLines = eligibleLines(cart);

    // COMBAK: if possible this should be done in a single query
    const points = await Promise.all(
      cartLines.map((line) =>
        productPoints(context.loyalty, {
          handle: line.merchandise.product.handle,
          selectedOptions: line.merchandise.selectedOptions,
          quantity: line.quantity,
        }),
      ),
    );

    const pointsMap: CalculatePointsResponse["pointsMap"] = {};
    cartLines.forEach((line, index) => {
      pointsMap[line.id] = points[index]?.totalPoints ?? null;
    });

    return { pointsMap };
  }

  /**
   * Redeems points into a discount code and applies it to the cart.
   */
  async function redeemPoints(
    context: ActionContext,
    formData: FormData,
  ): Promise<RedeemPointsResponse> {
    const loyalty = await context.loyalty.getCustomerLoyalty();
    if (!loyalty) throw new CustomerNotAuthenticatedError();

    const points = Number(formData.get("points"));
    if (!Points.isValid(points)) return RedemptionError.invalidPoints();

    const cart = await context.cart.get();
    const productIds = Redemption.eligibleProductIds(eligibleLines(cart));
    if (productIds.length === 0) return RedemptionError.emptyCart();

    // The client returns an `ErrorResponse` for 4xx but throws on 5xx and network failures; catch
    // those so an easyPoints outage degrades to a graceful error instead of crashing the action.
    let resp: Awaited<ReturnType<typeof context.loyalty.api.createCoupon>>;
    try {
      resp = await context.loyalty.api.createCoupon({
        productIds,
        // The API validates `customer_id` as an integer (or email) and 422s on the raw GID.
        customerId: gidToId(loyalty.customerId),
        pointValue: points,
      });
    } catch (error) {
      console.error("[easyPoints] coupon creation failed:", error);
      return RedemptionError.loyaltyUnavailable();
    }

    const result = Coupon.fromResponse(resp);
    if (!result.ok) return result.error;

    const codes = (cart?.discountCodes ?? []).map((dc) => dc.code);
    const applied = Redemption.appliedCode(cart?.attributes ?? []);
    const discountCodes = Redemption.applyCoupon(codes, applied, result.coupon);

    // Both writes run at once: the cart exists (the coupon covers its lines), so neither call hits
    // the handler's lazy-create branch, and they write different cart fields.
    await Promise.all([
      context.cart.updateDiscountCodes(discountCodes),
      context.cart.updateAttributes([
        { key: Redemption.CODE_ATTRIBUTE, value: result.coupon.code },
      ]),
    ]);

    return { success: true, points };
  }

  /**
   * Removes the tracked loyalty discount code, undoing a redemption while leaving any other
   * discount codes on the cart intact.
   */
  async function undoRedeem(context: ActionContext): Promise<null> {
    const cart = await context.cart.get();
    const codes = (cart?.discountCodes ?? []).map((dc) => dc.code);
    const applied = Redemption.appliedCode(cart?.attributes ?? []);
    const discountCodes = Redemption.removeCode(codes, applied);

    await Promise.all([
      context.cart.updateDiscountCodes(discountCodes),
      context.cart.updateAttributes([{ key: Redemption.CODE_ATTRIBUTE, value: "" }]),
    ]);
    return null;
  }

  return async function action<T extends ActionArgs>({ context, request }: T) {
    const formData = await request.formData();
    const actionType = formData.get("action") as string | null;

    if (!actionType) {
      throw new Error(
        `Points action is missing. Expected one of: ${Object.values(ACTIONS).join(", ")}.`,
      );
    }

    switch (actionType) {
      case ACTIONS.CALCULATE_POINTS:
        return calculatePoints(context);

      case ACTIONS.REDEEM_POINTS:
        return redeemPoints(context, formData);

      case ACTIONS.UNDO_REDEEM:
        return undoRedeem(context);

      default:
        throw new Error(
          `Invalid points action. Expected one of: ${Object.values(ACTIONS).join(", ")}.`,
        );
    }
  };
}
