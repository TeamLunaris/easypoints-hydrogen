"use client";

import { useCallback, useRef, useState } from "react";

import { postCartPoints } from "../cartPointsRequest";
import { useCustomerLoyalty } from "./useCustomerLoyalty";

import { CART_POINTS_ACTIONS } from "../../shared/cartPoints";

import type { PointsActionError, RedeemPointsResponse } from "../../shared/cartPoints";

/** Params for {@link useCartRedemption}. */
export interface UseCartRedemptionParams {
  /** Redeemable balance. Falls back to the provider's `customerLoyalty.balance`. */
  pointsBalance?: number | null;
  /** Disable submitting while cart changes are unconfirmed, e.g. `state.pending.lines.size > 0`. */
  isPending?: boolean;
  /** Called after a redeem or undo changed the cart on the server, e.g. to call the cart store's `refresh()`. */
  onCartChange?: () => void;
}

interface RedemptionOutcome {
  redeemedPoints: number | null;
  error: PointsActionError | null;
}

const NO_OUTCOME: RedemptionOutcome = { redeemedPoints: null, error: null };

/** Adaptive stepper increment for a balance — bigger balances step in coarser amounts. */
const getStepValue = (balance: number) => {
  if (balance >= 5000) return 500;
  if (balance >= 1000) return 100;
  if (balance >= 100) return 10;
  return 1;
};

/**
 * The redeem numeric field: parse + clamp on every write, plus the adaptive stepper.
 *
 * Returns the public `field` (the hook's `input` group), the normalized integer `amount` the
 * submit uses, and a `reset` to clear the field on undo.
 */
function useRedeemInput(balance: number) {
  const [value, setField] = useState("");

  const step = getStepValue(balance);
  const parsed = Number.parseInt(value, 10);
  const amount = Number.isNaN(parsed) ? 0 : parsed;

  // Clamp a numeric value to [0, balance] and store it as the input string (empty when <= 0) —
  // the source's `updatePointsValue`, the single point where the field is normalized.
  const setClamped = useCallback(
    (next: number) => {
      const clamped = Math.min(Math.max(next, 0), balance);
      setField(clamped > 0 ? `${clamped}` : "");
    },
    [balance],
  );

  // Field setter for the input's onChange: empty stays empty, otherwise parse + clamp.
  const setValue = useCallback(
    (raw: string) => {
      if (!raw) {
        setField("");
        return;
      }

      setClamped(Number.parseInt(raw, 10));
    },
    [setClamped],
  );

  const increment = useCallback(() => setClamped(amount + step), [setClamped, amount, step]);
  const decrement = useCallback(() => setClamped(amount - step), [setClamped, amount, step]);
  const setMax = useCallback(() => setClamped(balance), [setClamped, balance]);
  const reset = useCallback(() => setField(""), []);

  return {
    amount,
    reset,
    field: { value, setValue, increment, decrement, setMax, step },
  };
}

/**
 * Drives the active cart's points-redemption flow: input + validation + adaptive stepper +
 * REDEEM/UNDO submit. Bound to the current cart (posts to the cart-points handler, gated on
 * pending cart changes) — not a general-purpose coupon creator.
 *
 * @param params - See {@link UseCartRedemptionParams}.
 * @returns The resolved `pointsBalance` (explicit param, else provider loyalty, else `null` when no
 * redemption context exists) plus three groups:
 * - `input` — the numeric field. `value` is the current string; `setValue(raw)` parses and clamps
 *   it to `[0, balance]` (empty stays empty); `increment` / `decrement` step by `step` (the adaptive
 *   1 / 10 / 100 / 500 increment for the balance), also clamped; `setMax` fills the full balance.
 * - `form` — the action surface: `submit` / `undo` fire the REDEEM / UNDO actions, `isValid`
 *   gates submit (a positive amount, and no pending cart change), `isSubmitting` is true while a
 *   redeem or undo is in flight. A call while one is in flight does nothing.
 * - `result` — the outcome: `redeemedPoints` (points locked in after a successful redeem, else
 *   `null`) and `error` (the structured `{ code?, message }` from a failed redeem or undo, else
 *   `null`). A new submit or undo clears both until it resolves.
 */
export function useCartRedemption(params: UseCartRedemptionParams = {}) {
  const loyalty = useCustomerLoyalty();

  const { isPending = false } = params;
  const pointsBalance = params.pointsBalance ?? loyalty?.balance ?? null;

  const { field, amount, reset } = useRedeemInput(pointsBalance ?? 0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [outcome, setOutcome] = useState<RedemptionOutcome>(NO_OUTCOME);

  // State updates land after a render, so a double click needs the ref to see the first request.
  const inFlight = useRef(false);
  const onCartChange = useRef(params.onCartChange);
  onCartChange.current = params.onCartChange;

  // A null balance means there's nothing to redeem (guest / un-enrolled customer). The hook stays
  // render-safe and returns `pointsBalance: null`; the form is simply never submittable.
  const isValid = pointsBalance !== null && !isPending && amount > 0;

  const post = useCallback(
    async (fields: Record<string, string>, toOutcome: (data: unknown) => RedemptionOutcome) => {
      if (inFlight.current) return;
      inFlight.current = true;
      setIsSubmitting(true);
      setOutcome(NO_OUTCOME);

      const result = await postCartPoints(fields);

      inFlight.current = false;
      setIsSubmitting(false);
      if (!result.ok) {
        setOutcome({ redeemedPoints: null, error: result.error });
        return;
      }

      const next = toOutcome(result.data);
      setOutcome(next);
      if (!next.error) onCartChange.current?.();
    },
    [],
  );

  const submit = useCallback(() => {
    if (!isValid) return;

    void post({ action: CART_POINTS_ACTIONS.REDEEM_POINTS, points: String(amount) }, (data) => {
      const response = data as RedeemPointsResponse;
      return response.success
        ? { redeemedPoints: response.points, error: null }
        : { redeemedPoints: null, error: response.error };
    });
  }, [post, amount, isValid]);

  const undo = useCallback(() => {
    reset();
    void post({ action: CART_POINTS_ACTIONS.UNDO_REDEEM }, () => NO_OUTCOME);
  }, [post, reset]);

  return {
    pointsBalance,
    input: field,
    form: { submit, undo, isValid, isSubmitting },
    result: outcome,
  };
}
