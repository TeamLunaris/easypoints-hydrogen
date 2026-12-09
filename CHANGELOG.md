# Changelog

All notable changes to `@teamlunaris/easypoints-hydrogen` are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

Hydrogen 2026.10 only. Hydrogen 2026.4 and earlier stay on 0.1.x.

### Changed

- The `@shopify/hydrogen` peer dependency is `^2026.10.0`.
- **`createEasyPoints({token, storefrontClient, customerAccount})`** replaces
  `createEasyPointsClient(...).init(...)`. It is created per request and returns `handlers` for
  `handleShopifyRoutes`, plus `productPoints(args)`, `getCustomerLoyalty()`, `getShopLoyalty()`
  and `api`. `getCustomerLoyalty` queries the Customer Account API at most once per request.
- **`POST /api/cart/points`** is a Hydrogen handler group (`easyPoints.handlers`) in place of the
  `createCartPointsAction` React Router action. A redemption without a customer answers `401`
  `{error: {code: "customer_not_authenticated", message}}`, an unknown action `400`, other methods
  `405`. A logged-in customer without loyalty data gets `no_points_balance`, and a failed customer
  query `loyalty_unavailable`.
- `lineFilter` moves from `createCartPointsAction` to `createEasyPoints({cartPoints: {lineFilter}})`.
- Customer loyalty reads use the 2026.10 Customer Account client and customer session
  (`customerAccount: {client, session, sessionManager, requestContext}`).
- Storefront API caching is opt-in through `createEasyPoints({cache})`.
- The GraphQL constants are `gql` documents, not `#graphql` strings:
  `CUSTOMER_LOYALTY_METAFIELD_FRAGMENT` and `CUSTOMER_LOYALTY_QUERY` from the Customer Account
  `gql`, `SHOP_LOYALTY_QUERY` and `COLLECTION_LOYALTY_METAFIELD_FRAGMENT` from the Storefront
  `gql`. A project that runs `hydrogen gql check` still copies a fragment into its own `gql` call,
  because the check reads fragments only from the project's source.
- `useCartPoints` and `useCartRedemption` post with `fetch`. `isPending` replaces `isOptimistic`.
- A redemption keeps the cart's other attributes.
- A failed cart write answers `cart_update_failed`: in the body of a redemption, and as a `502`
  for an undo. Both used to report success.
- `RedeemPointsResponse` is `{success: true, points} | {success: false, error}`. A failed
  redemption no longer echoes the requested `points`, and always has an `error`.

### Added

- `useCartRedemption({onCartChange})` and `CartRedemption`'s `onCartChange`, called after a redeem
  or undo changed the cart, to refresh the cart store.
- The `network_error` code in `useCartRedemption`'s `result.error`, when the request fails or the
  answer is not JSON.

### Removed

- The `react-router` peer dependency.
- `createEasyPointsClient`, `createCartPointsAction`, the free `productPoints`,
  `queryCustomerLoyalty` and `fetchShopLoyalty` functions, `ContextError` and
  `CustomerNotAuthenticatedError`, and the `Context`, `CreateEasyPointsClientParams` and
  `EasyPointsClient` types.
- `FETCHER_REDEMPTION_KEY` and the `route` option on `EasyPointsProvider` and the hooks.
- `PRODUCT_LOYALTY_QUERY` and `COLLECTIONS_LOYALTY_FRAGMENT`. `productPoints` runs the product
  query.

## [0.1.0] - 2026-07-13

Initial release: the easyPoints loyalty integration extracted into a standalone, publishable
library.

### Added

- **Server loyalty client** (`/server`): `createEasyPointsClient` factory (mounted as
  `context.loyalty`), the `createCartPointsAction` resource-route dispatcher (calculate / redeem /
  undo), `productPoints`, `queryCustomerLoyalty`, `fetchShopLoyalty`, error classes, and the
  loyalty GraphQL queries + fragments.
- **React hooks + provider** (`/client`): `EasyPointsProvider`, `useCartPoints`,
  `useCartRedemption`, `useTierProgress`, `useCustomerLoyalty`.
- **Headless render-prop components** (root entry): `CustomerLoyalty`, `TierProgress`,
  `ProductPoints`, `CartRedemption`.
- **Isomorphic utilities & types** (root + `/types`): `keysToCamel`, tier logic
  (`getCurrentTier`, `getNextTier`, `getMaintenanceTier`, `getProgressTier`), the cart-points route
  contract, and Valibot-backed domain types.

[Unreleased]: https://github.com/TeamLunaris/easypoints-hydrogen/compare/0.1.0...HEAD
[0.1.0]: https://github.com/TeamLunaris/easypoints-hydrogen/releases/tag/0.1.0
