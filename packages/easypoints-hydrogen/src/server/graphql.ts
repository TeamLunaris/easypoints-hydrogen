import { gql } from "@shopify/hydrogen";
import { gql as customerAccountGql } from "@shopify/hydrogen/customer-account";

/**
 * Storefront API query for the loyalty metafield on the shop.
 */
export const SHOP_LOYALTY_QUERY = gql(`
  query ShopLoyalty {
    shop {
      loyalty: metafield(namespace: "loyalty", key: "easy_points_attributes") {
        value
      }
    }
  }
`);

/**
 * Customer Account API fragment for the loyalty metafield on the customer. Pass it in the fragment
 * array of the Customer Account `gql`.
 */
export const CUSTOMER_LOYALTY_METAFIELD_FRAGMENT = customerAccountGql(`
  fragment CustomerLoyaltyMetafield on Customer {
    loyalty: metafield(namespace: "loyalty", key: "easy_points_attributes") {
      value
      type
    }
  }
`);

/**
 * Customer Account API query for the loyalty metafield on the customer.
 */
export const CUSTOMER_LOYALTY_QUERY = customerAccountGql(
  `
  query CustomerLoyalty {
    customer {
      id
      ...CustomerLoyaltyMetafield
    }
  }
`,
  [CUSTOMER_LOYALTY_METAFIELD_FRAGMENT],
);

/**
 * Storefront API fragment for the bonus points metafield on a collection. Pass it in the fragment
 * array of the Storefront `gql`.
 */
export const COLLECTION_LOYALTY_METAFIELD_FRAGMENT = gql(`
  fragment CollectionLoyaltyMetafield on Collection {
    bonusPoints: metafield(namespace: "loyalty", key: "bonus_points") {
      value
      type
    }
  }
`);
