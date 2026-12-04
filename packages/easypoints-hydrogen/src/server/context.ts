import type { EasyPointsApi } from "./loyalty";
import type { CustomerAccountOptions } from "./loyalty-customer";
import type { CachingStrategy, StorefrontClient } from "@shopify/hydrogen";

/** The clients and settings every easyPoints server function reads for one request. */
export interface Context {
  /** The easyPoints REST API client, authenticated with the merchant's token. */
  api: EasyPointsApi;
  /** The request's Storefront API client, the one passed to `handleShopifyRoutes`. */
  storefrontClient: StorefrontClient;
  /** The cache strategy for the shop and product loyalty queries; absent for uncached queries. */
  cache?: CachingStrategy;
  /** The request's Customer Account client and session; `null` makes every visitor a guest. */
  customerAccount: CustomerAccountOptions | null;
}
