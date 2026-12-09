# AGENTS.md: using `@teamlunaris/easypoints-hydrogen`

Guidance for AI coding assistants writing code **in a Shopify Hydrogen storefront that consumes this
library**. (This is not a guide for modifying the library itself.) Follow it to wire easyPoints
loyalty correctly on the first try.

## What this package is

Headless building blocks + a server-side client that add the [easyPoints](https://www.easypoints.jp/)
loyalty program to a Hydrogen storefront. It computes points earned per product, shows tier
progress, and drives cart redemption. Components are **headless (unstyled)**: they expose data via
render props and the consumer supplies all markup.

**Targets:** Hydrogen 2026.10 · React 18.3 or 19 · Node ≥ 22.13. No router dependency.

## The one rule that matters: the trust boundary

There are four entry points. Import from the right one:

| Import                                    | Safe in browser?   | Use it for                                    |
| ----------------------------------------- | ------------------ | --------------------------------------------- |
| `@teamlunaris/easypoints-hydrogen`        | ✅                 | domain types, tier logic, headless components |
| `@teamlunaris/easypoints-hydrogen/client` | ✅                 | React hooks + `EasyPointsProvider`            |
| `@teamlunaris/easypoints-hydrogen/server` | ❌ **server only** | `createEasyPoints`, GraphQL queries           |
| `@teamlunaris/easypoints-hydrogen/types`  | ✅ (types only)    | TypeScript types                              |

**Never import `/server` from client/browser code.** It holds `EASY_POINTS_API_TOKEN` and throws at
runtime if it reaches a browser context. Only import it from the server entry and server-only modules.

## Configuration

Set in the Hydrogen environment (`context.env`):

- `EASY_POINTS_API_TOKEN`: **Bearer** token for the easyPoints API (not Basic Auth). Requests are
  unauthenticated without it; local dev still boots (calls degrade to "no points").
- `EASY_POINTS_API_ENDPOINT`: optional; defaults to `https://loyalty.slrs.io/api`.

## The canonical wiring recipe

1. **Create the integration per request** in the request middleware, where the Storefront API
   client is created, and **register its handlers** with `handleShopifyRoutes`. The handler group
   serves `POST /api/cart/points` (`CART_POINTS_ROUTE_PATH`), also under a locale prefix:

   ```ts
   import { createEasyPoints } from "@teamlunaris/easypoints-hydrogen/server";

   const easyPoints = createEasyPoints({
     token: env.EASY_POINTS_API_TOKEN ?? "",
     endpoint: env.EASY_POINTS_API_ENDPOINT,
     storefrontClient,
     // {client, session, sessionManager, requestContext}, or null without Customer Accounts
     customerAccount,
     cartPoints: { lineFilter: (line) => true }, // optional: the lines that earn and redeem points
   });

   const handled = handleShopifyRoutes({
     request,
     requestContext,
     storefrontClient,
     sessionManager,
     handlers: [cartHandlers, customerAccountHandlers, easyPoints.handlers],
   });
   if (handled) return handled;
   ```

   Hand `easyPoints` to loaders through the framework's request context. Without
   `customerAccount`, every visitor gets guest points.

2. **Add the customer loyalty fragment to a customer query**: copy the fragment text of
   `CUSTOMER_LOYALTY_METAFIELD_FRAGMENT` into the merchant's own Customer Account `gql` call.
   `hydrogen gql check` reads fragments only from `gql` calls in the project's source, so it
   reports `Unknown fragment` for the imported document. Hand the customer node to
   `parseCustomerLoyalty` to validate + camelCase the raw metafield JSON before passing it to
   components (it returns `null` for a signed-out customer or an unset metafield, so no guard needed):

   ```ts
   import { parseCustomerLoyalty } from "@teamlunaris/easypoints-hydrogen";
   const loyalty = parseCustomerLoyalty(data.customer);
   ```

   Or read it with `easyPoints.getCustomerLoyalty()`.

3. **Wrap the app** with `<EasyPointsProvider currencyCode="USD" customerLoyalty={loyalty}>`.
   Optional: every hook also accepts its inputs explicitly.

4. **Render data.** Server-side, compute product points in the loader with
   `easyPoints.productPoints({ handle, selectedOptions })`.
   Client-side, use the hooks / headless components with Hydrogen's cart store:

   ```tsx
   const cart = useCart((state) => state.data);
   const isPending = useCart((state) => state.pending.lines.size > 0);
   const { refresh } = useCartActions();

   const { totalPoints } = useCartPoints(cart, { isPending });
   const redemption = useCartRedemption({ isPending, onCartChange: refresh });
   ```

## API surface (what to reach for)

- **Server** (`/server`): `createEasyPoints`, which returns `handlers`, `productPoints`,
  `getCustomerLoyalty`, `getShopLoyalty` and `api` (`fetch`, `createCoupon`); `gql` documents
  (`CUSTOMER_LOYALTY_METAFIELD_FRAGMENT`, `CUSTOMER_LOYALTY_QUERY`, `SHOP_LOYALTY_QUERY`,
  `COLLECTION_LOYALTY_METAFIELD_FRAGMENT`); `EasyPointsClientError`.
- **Client** (`/client`): `EasyPointsProvider`, `useCartPoints`, `useCartRedemption`,
  `useTierProgress`, `useCustomerLoyalty`.
- **Isomorphic** (root): components `CustomerLoyalty`, `TierProgress`, `ProductPoints`,
  `CartRedemption`; utilities `keysToCamel`, `getCurrentTier`, `getNextTier`, `getMaintenanceTier`,
  `getProgressTier`; the cart-points contract (`CART_POINTS_ROUTE_PATH`, `CART_POINTS_ACTIONS`).

## Gotchas

- **Components are unstyled render-props.** They render no markup; pass a `children` function that
  receives the data and returns your own JSX. All accept an optional `fallback` (default `null`) for
  the no-data state.
- **Server functions return `null` on "no data" instead of throwing** (not logged in, missing
  metafield, unparseable value). Render an empty/signed-out state; don't wrap them in try/catch
  expecting errors. `getCustomerLoyalty()` returns `null` for anonymous shoppers, and a
  redemption without a customer answers `401` with `{ error: { code, message } }`.
- **Pass `isPending` to the cart hooks** (`state.pending.lines.size > 0`), so they wait for the
  server to confirm a line change.
- **Pass `onCartChange: refresh`** to `useCartRedemption` or `CartRedemption`. A redeem or undo
  changes the cart on the server, and the cart store shows it only after `refresh()`.
- **`cache` is opt-in.** Pass `cache: Cache.long()` to `createEasyPoints` only when
  `createStorefrontClient` has a `cache`; otherwise the Storefront API client throws.
- **Snake vs camel:** the library already camelCases all API and metafield data at the boundary, so
  you normally never touch this. The exported `keysToCamel` helper is only needed in the one case
  where you parse a raw metafield value yourself (see the customer loyalty fragment step).
