import { gql } from "@shopify/hydrogen";
import * as v from "valibot";

import { CollectionBonusPointsSchema } from "../shared/loyalty-schema";
import * as Points from "../shared/points";

import { COLLECTION_LOYALTY_METAFIELD_FRAGMENT } from "./graphql";
import * as Customer from "./loyalty-customer";
import { fetchShopLoyalty } from "./shop";
import { queryStorefront } from "./storefront";

import type { CollectionBonusPoints } from "../shared/loyalty-schema";
import type { ProductPoints } from "../shared/points";
import type { Context } from "./context";
import type { CountryCode, SelectedOptionInput } from "@shopify/hydrogen/storefront-api-types";

/** Arguments identifying the product/variant to score and the quantity in the cart. */
export interface ProductPointsArgs {
  handle: string;
  selectedOptions: SelectedOptionInput[];
  quantity?: number;
}

/**
 * Calculates the reward points for a product from its price, the customer's tier, and any
 * applicable collection bonus.
 *
 * Rate = `percentage / 100 + maxCollectionBonusRatio`, where `percentage` is the shop's default
 * earn rate unless the customer's tier has an override in `shopLoyalty.point_rules[tierUid]`, and
 * `maxCollectionBonusRatio` is the largest `point_value / currency_value` across the product's
 * active collections. Points are `floor(price * rate)` per unit, scaled by quantity, where `price`
 * is in the currency's smallest unit (see {@link toMinorUnits}).
 *
 * Resolves to `null` (rather than throwing) on every "no data" path — missing product, missing
 * price, missing shop loyalty — and logs unexpected errors to `console.error`.
 *
 * @param args - The product handle, selected options, and quantity (default `1`).
 * @returns The computed {@link ProductPoints}, or `null` when unavailable.
 */
export async function productPoints(
  context: Context,
  { handle, selectedOptions, quantity = 1 }: ProductPointsArgs,
): Promise<ProductPoints | null> {
  try {
    const [product, shopLoyalty, customerLoyalty] = await Promise.all([
      fetchProductLoyalty(context, { handle, selectedOptions }),
      fetchShopLoyalty(context),
      Customer.fetchLoyalty(context),
    ]);

    if (!product) return null;
    if (product.price === null) return null;
    if (!shopLoyalty) return null;

    return Points.forProduct({
      price: product.price,
      collections: product.collections,
      shopLoyalty,
      customerLoyalty,
      quantity,
    });
  } catch (error) {
    console.error(error);
    return null;
  }
}

/**
 * Converts a `MoneyV2` amount string into an integer count of the currency's smallest unit,
 * using `currencyCode` to determine the number of fraction digits (e.g. JPY → 0, USD → 2,
 * BHD → 3). Rounding to an integer here avoids the float drift of `amount * 100`
 * (e.g. `19.99 * 100 === 1998.9999999999998`) leaking into the downstream `Math.floor`.
 */
function toMinorUnits({ amount, currencyCode }: { amount: string; currencyCode: string }): number {
  const value = Number(amount);
  if (Number.isNaN(value)) {
    throw new Error(
      `Invalid amount "${amount}" with currency code "${currencyCode}" in toMinorUnits`,
    );
  }

  let fractionDigits = 2;
  try {
    fractionDigits =
      new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: currencyCode,
      }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    console.warn(`Unknown currency code "${currencyCode}" in toMinorUnits; using 2 decimals.`);
  }

  return Math.round(value * 10 ** fractionDigits);
}

// Stays unexported: declaration files cannot name the type of a Storefront `gql` document built
// from fragments, because it refers to gql.tada, which Hydrogen does not re-export.
const COLLECTIONS_LOYALTY_FRAGMENT = gql(
  `
  fragment CollectionsLoyalty on Product {
    collections(first: $firstCollections) {
      nodes {
        id
        ...CollectionLoyaltyMetafield
      }
    }
  }
`,
  [COLLECTION_LOYALTY_METAFIELD_FRAGMENT],
);

const PRODUCT_LOYALTY_QUERY = gql(
  `
  query ProductLoyalty(
    $handle: String!
    $selectedOptions: [SelectedOptionInput!]!,
    # The Storefront API client overwrites a variable named $country with the request's country.
    $shopCountry: CountryCode = US,
    $firstCollections: Int = 10
  ) @inContext(country: $shopCountry) {
    product(handle: $handle) {
      id
      selectedOrFirstAvailableVariant(selectedOptions: $selectedOptions) {
        price {
          amount
          currencyCode
        }
      }
      ...CollectionsLoyalty
    }
  }
`,
  [COLLECTIONS_LOYALTY_FRAGMENT],
);

/** Options for {@link fetchProductLoyalty}; `shopCountry`/`firstCollections` mirror the query defaults. */
interface FetchProductLoyaltyOptions {
  handle: string;
  selectedOptions: SelectedOptionInput[];
  shopCountry?: CountryCode;
  firstCollections?: number;
}

/**
 * Fetches a product's price and its collections' bonus-point metafields, with the context's cache
 * strategy.
 *
 * @param options - The product handle, selected options, optional `shopCountry` (default `US`)
 *   and `firstCollections` (default `10`).
 * @returns `{ price, collections }` (`price` is in the currency's smallest unit and may be `null`
 *   when the variant has no parseable amount), or `null` when the product is not found or the
 *   query returns GraphQL errors.
 */
export async function fetchProductLoyalty(
  context: Context,
  {
    handle,
    selectedOptions,
    shopCountry = "US",
    firstCollections = 10,
  }: FetchProductLoyaltyOptions,
): Promise<{ price: number | null; collections: CollectionBonusPoints[] } | null> {
  const data = await queryStorefront(context.storefrontClient, PRODUCT_LOYALTY_QUERY, {
    variables: { handle, selectedOptions, shopCountry, firstCollections },
    cache: context.cache,
  });
  const product = data?.product;
  if (!product) return null;

  const variantPrice = product.selectedOrFirstAvailableVariant?.price;
  const price = variantPrice ? toMinorUnits(variantPrice) : null;

  const collections: CollectionBonusPoints[] = product.collections.nodes.flatMap((node) => {
    const { bonusPoints } = node;
    if (!bonusPoints) return [];

    let parsed: unknown;
    try {
      parsed = JSON.parse(bonusPoints.value);
    } catch {
      return [];
    }

    // Drop a malformed bonus metafield (same as unparseable JSON above): an invalid shape would
    // otherwise yield NaN ratios that the `>=` comparison silently swallows, skewing the points math.
    const result = v.safeParse(CollectionBonusPointsSchema, parsed);
    return result.success ? [result.output] : [];
  });

  return { price, collections };
}

export type { ProductPoints } from "../shared/points";
