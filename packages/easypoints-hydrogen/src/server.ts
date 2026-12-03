// Server-only entry for `@teamlunaris/easypoints-hydrogen/server`.
//
// This module holds the easyPoints API token and talks to the loyalty API from within
// Hydrogen loaders/actions. It must NEVER be bundled into the browser. The guard below
// fails loudly if it is imported in a client context (workerd/SSR has no `window`).
if (typeof window !== "undefined") {
  throw new Error(
    "@teamlunaris/easypoints-hydrogen/server is server-only and must not be imported in the browser.",
  );
}

export { createEasyPoints } from "./server/loyalty";
export type {
  CreateEasyPointsOptions,
  EasyPoints,
  EasyPointsApi,
  EasyPointsServices,
} from "./server/loyalty";
export type { CustomerAccountOptions } from "./server/loyalty-customer";
export type { ProductPoints, ProductPointsArgs } from "./server/product";
export type { CartLine, CartPointsHandler, CartPointsOptions } from "./server/routes/cartPoints";

export { EasyPointsClientError } from "./server/errors";

// Merchants embed the fragments in their own codegen.
export {
  COLLECTION_LOYALTY_METAFIELD_FRAGMENT,
  COLLECTIONS_LOYALTY_FRAGMENT,
  CUSTOMER_LOYALTY_METAFIELD_FRAGMENT,
  CUSTOMER_LOYALTY_QUERY,
  PRODUCT_LOYALTY_QUERY,
  SHOP_LOYALTY_QUERY,
} from "./server/graphql";
