# @teamlunaris/easypoints-hydrogen

[![npm](https://img.shields.io/npm/v/@teamlunaris/easypoints-hydrogen?logo=npm&label=npm)](https://www.npmjs.com/package/@teamlunaris/easypoints-hydrogen)
[![GitHub Packages](https://img.shields.io/github/v/tag/TeamLunaris/easypoints-hydrogen?logo=github&label=GitHub%20Packages)](https://github.com/TeamLunaris/easypoints-hydrogen/pkgs/npm/easypoints-hydrogen)
[![JSR](https://jsr.io/badges/@teamlunaris/easypoints-hydrogen)](https://jsr.io/@teamlunaris/easypoints-hydrogen)
[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0--only-blue.svg)](./LICENSE)

Headless React building blocks and a server-side client that integrate the
[easyPoints](https://www.easypoints.jp/) loyalty program into
[Shopify Hydrogen](https://hydrogen.shopify.dev/) storefronts.

- **Server integration**: holds the API token, serves `POST /api/cart/points` as a Hydrogen
  handler group, talks to the easyPoints REST API and reads loyalty data from Shopify metafields.
- **React hooks + provider**: cart points, redemption, tier progress, customer loyalty.
- **Headless (unstyled) components**: render-prop building blocks; you own all markup and styles.
- **TypeScript types**: validated at the trust boundary with [Valibot](https://valibot.dev/) and
  exported for consumers.

## Install

Use whichever package manager your Hydrogen app uses:

```sh
npm install @teamlunaris/easypoints-hydrogen
```

```sh
pnpm add @teamlunaris/easypoints-hydrogen
```

Peer dependencies, provided by your Hydrogen app: `@shopify/hydrogen` and `react` (and
`react-dom` if your usage needs it). The package does not depend on a router.

**Requirements:** Hydrogen 2026.10 · React 18.3 or 19 · Node ≥ 22.13. Hydrogen 2026.4 and earlier
use 0.1.x.

## Entry points

The package splits along the browser/server trust boundary. Respect it:

| Import                                    | Environment     | Contents                                                                                                           |
| ----------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------ |
| `@teamlunaris/easypoints-hydrogen`        | browser + SSR   | isomorphic: domain types, tier logic, and the headless render-prop components                                      |
| `@teamlunaris/easypoints-hydrogen/client` | browser + SSR   | React hooks (`useCartPoints`, `useCartRedemption`, `useTierProgress`, `useCustomerLoyalty`) + `EasyPointsProvider` |
| `@teamlunaris/easypoints-hydrogen/server` | **server only** | `createEasyPoints` (cart-points handlers, product/customer/shop reads), GraphQL fragments                           |
| `@teamlunaris/easypoints-hydrogen/types`  | types only      | TypeScript types for loyalty data                                                                                  |

> The `/server` entry holds `EASY_POINTS_API_TOKEN` and **throws if imported in the browser**.
> Never import it from client code. The root and `/client` entries are safe everywhere.

## Quickstart

The wiring is three steps. See [the getting-started guide](https://github.com/TeamLunaris/easypoints-hydrogen/blob/main/docs/getting-started.md) for the full walkthrough.

**1. Create the integration per request and register its handlers**, in the request middleware
that creates the Storefront API client and calls `handleShopifyRoutes`:

```ts
import { createEasyPoints } from "@teamlunaris/easypoints-hydrogen/server";

const easyPoints = createEasyPoints({
  token: env.EASY_POINTS_API_TOKEN ?? "",
  endpoint: env.EASY_POINTS_API_ENDPOINT, // optional, defaults to https://loyalty.slrs.io/api
  storefrontClient,
  customerAccount, // {client, session, sessionManager, requestContext}, or null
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

Loaders call the reads on the same object:

```ts
const points = await easyPoints.productPoints({ handle, selectedOptions });
```

**2. Wrap your app in the provider** to share the currency and the customer's loyalty:

```tsx
import { EasyPointsProvider } from "@teamlunaris/easypoints-hydrogen/client";

<EasyPointsProvider currencyCode="USD" customerLoyalty={loyalty}>
  {/* app */}
</EasyPointsProvider>;
```

**3. Render headless components and use hooks.** All components are unstyled and expose data via
render props; the markup is yours. The cart hooks read Hydrogen's cart store:

```tsx
import { CartRedemption } from "@teamlunaris/easypoints-hydrogen";
import { useCartPoints } from "@teamlunaris/easypoints-hydrogen/client";

const cart = useCart((state) => state.data);
const isPending = useCart((state) => state.pending.lines.size > 0);
const { refresh } = useCartActions();

const { totalPoints } = useCartPoints(cart, { isPending });

<CartRedemption isPending={isPending} onCartChange={refresh}>
  {({ input, form, result }) => /* your form */ null}
</CartRedemption>;
```

A redeem or undo changes the cart on the server, so `onCartChange` must refresh the cart store.

## Documentation

- **[Getting started](https://github.com/TeamLunaris/easypoints-hydrogen/blob/main/docs/getting-started.md)**: step-by-step Hydrogen integration.
- **[`examples/storefront`](https://github.com/TeamLunaris/easypoints-hydrogen/tree/main/examples/storefront)**: the Hydrogen 2026.10 React Router template wired to the package.
- **API reference**: published to [JSR](https://jsr.io/@teamlunaris/easypoints-hydrogen), generated
  from the source doc comments.

## License

[GPL-3.0-only](./LICENSE)
