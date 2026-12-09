"use client";

import { useEffect, useRef, useState } from "react";

import { postCartPoints } from "../cartPointsRequest";

import { CART_POINTS_ACTIONS } from "../../shared/cartPoints";

import type { CalculatePointsResponse } from "../../shared/cartPoints";

/** Per-line points map, derived from the handler's response so it stays the single source of truth. */
type PointsMap = CalculatePointsResponse["pointsMap"];

/** A cart line, narrowed to the fields this hook reads. Compatible with Hydrogen cart lines. */
export interface PointsCartLine {
  id: string;
  quantity?: number;
  merchandise?: { product?: { id?: string; handle?: string } };
}

/** Cart shape the hook reads. Compatible with the cart store's `data`. */
export interface PointsCart {
  lines?: { nodes?: PointsCartLine[] } | null;
}

/** Options for {@link useCartPoints}. */
export interface UseCartPointsOptions {
  /** Skip fetching while cart changes are unconfirmed, e.g. `state.pending.lines.size > 0`. */
  isPending?: boolean;
}

/**
 * Tracks loyalty points for the items in a cart.
 *
 * Maintains a `pointsMap` keyed by cart-line id and refetches it from the cart-points handler
 * whenever the cart stops being pending and its line ids or quantities change. The handler is the
 * single source of truth for which lines earn points and how many; this hook surfaces its
 * response verbatim. A failed request keeps the previous map.
 *
 * When `cart` is `null`/`undefined` (not yet loaded) or has no lines, the hook skips the fetch and
 * returns an empty map — it never throws.
 *
 * @param cart - The cart, or `null`/`undefined` before it loads.
 * @param options - See {@link UseCartPointsOptions}.
 * @returns `{ pointsMap, totalPoints }` — the per-line map and the summed total
 *   (`{}` and `0` until a cart resolves).
 */
export function useCartPoints(
  cart: PointsCart | null | undefined,
  { isPending = false }: UseCartPointsOptions = {},
) {
  const [fetchedMap, setFetchedMap] = useState<PointsMap>({});

  const hasCart = cart != null;
  const lines = cart?.lines?.nodes ?? [];

  // Order-stable signature: Shopify can return cart lines in a different order across calls, so
  // sort the tokens, or every cart refresh would refetch.
  const linesSignature = lines
    .map((l) => `${l.id}:${l.quantity ?? 1}`)
    .sort()
    .join(",");

  // The signature of the last request that was sent and not abandoned.
  const lastFetchedSignature = useRef<string | null>(null);

  useEffect(() => {
    if (!hasCart || isPending || linesSignature === "") return;
    if (lastFetchedSignature.current === linesSignature) return;

    lastFetchedSignature.current = linesSignature;
    const controller = new AbortController();
    let settled = false;

    postCartPoints<CalculatePointsResponse>(
      { action: CART_POINTS_ACTIONS.CALCULATE_POINTS },
      controller.signal,
    ).then(
      (result) => {
        settled = true;
        if (result.ok) setFetchedMap(result.data.pointsMap);
        else lastFetchedSignature.current = null;
      },
      () => {},
    );

    return () => {
      if (settled) return;
      controller.abort();
      lastFetchedSignature.current = null;
    };
  }, [hasCart, isPending, linesSignature]);

  const pointsMap: PointsMap = lines.length > 0 ? fetchedMap : {};
  const totalPoints = Object.values(pointsMap).reduce<number>((sum, val) => sum + (val ?? 0), 0);

  return { pointsMap, totalPoints };
}
