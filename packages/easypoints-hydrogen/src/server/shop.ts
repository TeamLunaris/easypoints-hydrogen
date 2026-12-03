import * as v from "valibot";

import { ShopLoyaltyValueSchema } from "../shared/loyalty-schema";

import { SHOP_LOYALTY_QUERY } from "./graphql";
import { queryStorefront } from "./storefront";

import type { ShopLoyaltyValue } from "../types";
import type { CachingStrategy, StorefrontClient } from "@shopify/hydrogen";

/** Shape of the `ShopLoyalty` query result (no codegen, so typed explicitly). */
interface ShopLoyaltyQueryResponse {
  shop: {
    loyalty?: { value: string } | null;
  };
}

/**
 * Parses the shop loyalty metafield. The metafield value is always a string from GraphQL.
 *
 * @param response - The {@link SHOP_LOYALTY_QUERY} data.
 * @returns The parsed {@link ShopLoyaltyValue}, or `null` when the response or metafield is absent,
 *   empty, not valid JSON, or fails schema validation.
 */
export function parseLoyaltyAttributes(
  response: ShopLoyaltyQueryResponse | null,
): ShopLoyaltyValue | null {
  const raw = response?.shop.loyalty?.value;
  if (!raw || raw === "") {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  // Validate the shape rather than trusting it: a malformed metafield (e.g. missing `point_rules`)
  // would otherwise throw downstream in `productPoints` on `shopLoyalty.point_rules[tierUid]`.
  const result = v.safeParse(ShopLoyaltyValueSchema, parsed);
  if (!result.success) {
    console.error("Invalid shop loyalty metafield:", v.flatten(result.issues));
    return null;
  }

  return result.output;
}

/**
 * Fetches and parses the shop's loyalty attributes.
 *
 * @param storefrontClient - The Storefront API client for the request.
 * @param cache - The cache strategy for the query; omit it for an uncached query.
 * @returns The parsed {@link ShopLoyaltyValue}, or `null` when unavailable.
 */
export async function fetchShopLoyalty(
  storefrontClient: StorefrontClient,
  cache?: CachingStrategy,
): Promise<ShopLoyaltyValue | null> {
  return parseLoyaltyAttributes(
    await queryStorefront<ShopLoyaltyQueryResponse>(storefrontClient, SHOP_LOYALTY_QUERY, {
      cache,
    }),
  );
}
