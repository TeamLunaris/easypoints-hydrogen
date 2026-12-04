import { createShopifyRouteHandler, getCart, getCartId } from "@shopify/hydrogen";

import { CART_POINTS_ACTIONS as ACTIONS, CART_POINTS_ROUTE_PATH } from "../../shared/cartPoints";
import * as Coupon from "../../shared/coupon";
import { gidToId } from "../../shared/gid";
import * as Points from "../../shared/points";
import * as Redemption from "../../shared/redemption";
import * as RedemptionError from "../../shared/redemption-error";
import * as Customer from "../loyalty-customer";
import { productPoints } from "../product";
import { queryStorefront } from "../storefront";

import type { Context } from "../context";
import type { EasyPointsApi } from "../loyalty";
import type { CalculatePointsResponse, RedeemPointsResponse } from "../../shared/cartPoints";
import type {
  ShopifyRouteHandler,
  ShopifyRouteHandlerContext,
  ShopifyRouteHandlerResult,
} from "@shopify/hydrogen";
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

/** The cart, narrowed to the fields the points actions read. */
interface PointsCart {
  id: string;
  lines: { nodes: CartLine[] };
  discountCodes: { code: string }[];
  attributes: { key: string; value: string | null }[];
}

/** Options for the cart points handler. */
export interface CartPointsOptions {
  /**
   * Selects the cart lines that earn and redeem points. Defaults to every line. Example: exclude
   * shipping protection with `(line) => line.merchandise.product.id !== PROTECTION_ID`.
   */
  lineFilter?: (line: CartLine) => boolean;
}

/** The handler that serves `POST /api/cart/points`. */
export type CartPointsHandler = ShopifyRouteHandler<
  typeof CART_POINTS_ROUTE_PATH,
  "POST",
  ShopifyRouteHandlerContext
>;

const CART_DISCOUNT_CODES_UPDATE_MUTATION = `#graphql
  mutation EasyPointsCartDiscountCodesUpdate($cartId: ID!, $discountCodes: [String!]!) {
    cartDiscountCodesUpdate(cartId: $cartId, discountCodes: $discountCodes) {
      userErrors { message }
    }
  }
`;

const CART_ATTRIBUTES_UPDATE_MUTATION = `#graphql
  mutation EasyPointsCartAttributesUpdate($cartId: ID!, $attributes: [AttributeInput!]!) {
    cartAttributesUpdate(cartId: $cartId, attributes: $attributes) {
      userErrors { message }
    }
  }
`;

type CartMutationData = Record<string, { userErrors: { message: string }[] } | null>;

const json = (data: unknown): ShopifyRouteHandlerResult => ({ type: "json", data });

/**
 * Builds the handler that serves `POST /api/cart/points`.
 *
 * It reads the cart from the request's `cart` cookie and the `action` form field, and dispatches
 * to one of {@link ACTIONS}:
 * - `CALCULATE_POINTS` → `{ pointsMap }` keyed by line id;
 * - `REDEEM_POINTS` → creates a coupon, merges its code into the cart's existing discount codes
 *   (replacing a prior loyalty code, preserving the rest), and records it in the
 *   {@link Redemption.CODE_ATTRIBUTE} cart attribute;
 * - `UNDO_REDEEM` → removes only the tracked loyalty discount code, leaving other codes intact.
 *
 * A missing or unknown action answers `400`, and a redemption without a logged-in customer `401`.
 * A logged-in customer without a loyalty metafield gets the `no_points_balance` error. A failed cart
 * write gives `cart_update_failed`: in the body of a redemption, and as a `502` for an undo.
 *
 * @param context - The request's clients and settings from `createEasyPoints`.
 * @param options - See {@link CartPointsOptions}.
 */
export function createCartPointsHandler(
  context: Context,
  { lineFilter = () => true }: CartPointsOptions = {},
): CartPointsHandler {
  const eligibleLines = (cart: PointsCart | null) => (cart?.lines.nodes ?? []).filter(lineFilter);

  async function mutateCart(mutation: string, variables: Record<string, unknown>) {
    const data = await queryStorefront<CartMutationData>(context.storefrontClient, mutation, {
      variables,
    });
    const payload = data ? Object.values(data)[0] : null;
    const succeeded = !!payload && payload.userErrors.length === 0;
    if (!succeeded) console.error("[easyPoints] cart update failed:", payload?.userErrors ?? data);
    return succeeded;
  }

  function writeLoyaltyCode(cart: PointsCart, loyaltyCode: string) {
    // `cartAttributesUpdate` replaces the whole attribute list, so the other attributes are sent back.
    const attributes = cart.attributes
      .filter((a) => a.key !== Redemption.CODE_ATTRIBUTE)
      .map(({ key, value }) => ({ key, value: value ?? "" }))
      .concat({ key: Redemption.CODE_ATTRIBUTE, value: loyaltyCode });

    return mutateCart(CART_ATTRIBUTES_UPDATE_MUTATION, { cartId: cart.id, attributes });
  }

  function writeDiscountCodes(cart: PointsCart, discountCodes: string[]) {
    return mutateCart(CART_DISCOUNT_CODES_UPDATE_MUTATION, { cartId: cart.id, discountCodes });
  }

  async function calculatePoints(cart: PointsCart | null): Promise<CalculatePointsResponse> {
    const lines = eligibleLines(cart);
    const points = await Promise.all(
      lines.map((line) =>
        productPoints(context, {
          handle: line.merchandise.product.handle,
          selectedOptions: line.merchandise.selectedOptions,
          quantity: line.quantity,
        }),
      ),
    );

    const pointsMap: CalculatePointsResponse["pointsMap"] = {};
    lines.forEach((line, index) => {
      pointsMap[line.id] = points[index]?.totalPoints ?? null;
    });

    return { pointsMap };
  }

  async function redeemPoints(
    cart: PointsCart | null,
    customerId: string,
    points: number,
  ): Promise<RedeemPointsResponse> {
    const productIds = Redemption.eligibleProductIds(eligibleLines(cart));
    if (!cart || productIds.length === 0) return RedemptionError.emptyCart();

    let resp: Awaited<ReturnType<EasyPointsApi["createCoupon"]>>;
    try {
      resp = await context.api.createCoupon({
        productIds,
        // The API validates `customer_id` as an integer (or email) and 422s on the raw GID.
        customerId: gidToId(customerId),
        pointValue: points,
      });
    } catch (error) {
      console.error("[easyPoints] coupon creation failed:", error);
      return RedemptionError.loyaltyUnavailable();
    }

    const result = Coupon.fromResponse(resp);
    if (!result.ok) return result.error;

    const codes = cart.discountCodes.map((dc) => dc.code);
    const applied = Redemption.appliedCode(cart.attributes);
    const discountCodes = Redemption.applyCoupon(codes, applied, result.coupon);

    // A new coupon cancels the previous one, so a retry recovers from a failed write. Recording the
    // code first lets that retry replace it.
    const updated =
      (await writeLoyaltyCode(cart, result.coupon.code)) &&
      (await writeDiscountCodes(cart, discountCodes));
    if (!updated) return RedemptionError.cartUpdateFailed();

    return { success: true, points };
  }

  async function undoRedeem(cart: PointsCart | null) {
    if (!cart) return true;

    const codes = cart.discountCodes.map((dc) => dc.code);
    const applied = Redemption.appliedCode(cart.attributes);
    const discountCodes = Redemption.removeCode(codes, applied);

    // The code stays recorded until it is off the cart, so a retry can still find it.
    const undone =
      (await writeDiscountCodes(cart, discountCodes)) && (await writeLoyaltyCode(cart, ""));
    return undone;
  }

  return createShopifyRouteHandler(CART_POINTS_ROUTE_PATH, "POST", async ({ request }) => {
    const formData = await request.formData();
    const action = formData.get("action");

    if (!Object.values<unknown>(ACTIONS).includes(action)) {
      return {
        type: "error",
        error: {
          code: "invalid_action",
          message: `Expected the action field to be one of: ${Object.values(ACTIONS).join(", ")}.`,
        },
      };
    }

    const { cart } = await getCart(getCartId(request), context.storefrontClient);
    const pointsCart = cart as PointsCart | null;

    switch (action) {
      case ACTIONS.CALCULATE_POINTS:
        return json(await calculatePoints(pointsCart));

      case ACTIONS.UNDO_REDEEM: {
        const undone = await undoRedeem(pointsCart);
        if (undone) return json(null);

        const { error } = RedemptionError.cartUpdateFailed();
        return { type: "error", status: 502, error };
      }

      default: {
        const customer = await Customer.lookup(context);
        if (customer.status === "guest") {
          return {
            type: "error",
            status: 401,
            error: { code: "customer_not_authenticated", message: "Customer is not authenticated" },
          };
        }

        const points = Number(formData.get("points"));
        if (!Points.isValid(points)) return json(RedemptionError.invalidPoints());

        if (customer.status === "unavailable") return json(RedemptionError.loyaltyUnavailable());
        if (!customer.loyalty) return json(RedemptionError.noPointsBalance());

        return json(await redeemPoints(pointsCart, customer.loyalty.customerId, points));
      }
    }
  });
}
