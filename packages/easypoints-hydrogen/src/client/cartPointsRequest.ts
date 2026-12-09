import { CART_POINTS_ROUTE_PATH } from "../shared/cartPoints";

import type { PointsActionError } from "../shared/cartPoints";

/** The outcome of a cart-points request: the handler's JSON, or the error it answered with. */
export type CartPointsResult<T> = { ok: true; data: T } | { ok: false; error: PointsActionError };

/**
 * Posts `fields` as a form to the cart-points handler.
 *
 * @returns The response body on a 2xx; otherwise the handler's `{ error }`, or a `network_error`
 *   when the request fails or the body is not JSON.
 * @throws The `AbortError` when `signal` aborts.
 */
export async function postCartPoints<T>(
  fields: Record<string, string>,
  signal?: AbortSignal,
): Promise<CartPointsResult<T>> {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.append(key, value);

  let response: Response;
  let json: unknown;
  try {
    response = await fetch(CART_POINTS_ROUTE_PATH, { method: "POST", body, signal });
    json = await response.json();
  } catch (error) {
    if (signal?.aborted) throw error;
    return {
      ok: false,
      error: { code: "network_error", message: "The points request failed. Please try again." },
    };
  }

  if (response.ok) return { ok: true, data: json as T };

  const error = (json as { error?: PointsActionError } | null)?.error;
  return {
    ok: false,
    error: error ?? {
      code: "network_error",
      message: `The points request failed (${response.status}).`,
    },
  };
}
