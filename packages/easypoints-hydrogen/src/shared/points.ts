import type {
  CollectionBonusPoints,
  CustomerLoyaltyMetafield,
  ShopLoyaltyValue,
} from "./loyalty-schema";

/** The points a product earns. */
export interface ProductPoints {
  /** Points for `quantity` units, rounded down once. */
  totalPoints: number;
  /** Points for one unit, rounded down. */
  singlePoints: number;
}

/** What the points for one product depend on. */
export interface ProductPointsInput {
  /** The variant price in the currency's smallest unit. */
  price: number;
  collections: CollectionBonusPoints[];
  shopLoyalty: ShopLoyaltyValue;
  /** `null` for a guest, who earns the shop rate. */
  customerLoyalty: CustomerLoyaltyMetafield | null;
  quantity: number;
}

/**
 * The points a product earns: the price times the customer's tier rate (else the shop rate) plus
 * the best active collection bonus ratio, rounded down.
 */
export function forProduct({
  price,
  collections,
  shopLoyalty,
  customerLoyalty,
  quantity,
}: ProductPointsInput): ProductPoints {
  let { percentage } = shopLoyalty;
  if (customerLoyalty && shopLoyalty.point_rules[customerLoyalty.tierUid]) {
    percentage = shopLoyalty.point_rules[customerLoyalty.tierUid].percentage;
  }

  const maxCollectionBonusRatio = collections.reduce((maxRatio, collection) => {
    if (collection.active) {
      const ratio = collection.point_value / collection.currency_value;
      return ratio >= maxRatio ? ratio : maxRatio;
    }

    return maxRatio;
  }, 0.0);

  const rate = percentage / 100 + maxCollectionBonusRatio;
  const rawPoints = price * rate;

  const totalPoints = Math.floor(rawPoints * quantity);
  const singlePoints = Math.floor(rawPoints);

  return { totalPoints, singlePoints };
}

/** Whether `points` is an amount a customer can redeem: a positive integer. */
export function isValid(points: number): boolean {
  return Number.isInteger(points) && points > 0;
}
