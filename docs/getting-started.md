# Integrating easyPoints into a Hydrogen 2026.10 storefront

A step-by-step guide to wiring [`@teamlunaris/easypoints-hydrogen`](../packages/easypoints-hydrogen)
1.x into a Shopify Hydrogen 2026.10 app. Hydrogen 2026.4 and earlier use 0.1.x.
[`examples/storefront`](../examples/storefront) is the Hydrogen 2026.10 React Router template with
these steps applied: see `app/root.tsx`, `app/routes/products.$handle.tsx` and `app/routes/cart.tsx`.

---

## Integration guide

The library splits into three import entries; respect the boundary:

| Entry | Use from | Holds the token? |
| --- | --- | --- |
| `@teamlunaris/easypoints-hydrogen/server` | the server entry, loaders | **Yes, server only** |
| `@teamlunaris/easypoints-hydrogen/client` | hooks + provider (browser) | No |
| `@teamlunaris/easypoints-hydrogen` | isomorphic types, components, tier helpers | No |

Never import `/server` from browser code: the entry guards against it, and it carries
`EASY_POINTS_API_TOKEN`.

### 1. Create the integration and register its handlers

In the request middleware, where the storefront creates its Storefront API client and calls
`handleShopifyRoutes`, create the integration for the request and add `easyPoints.handlers`:

```ts
import {createEasyPoints} from '@teamlunaris/easypoints-hydrogen/server';

const easyPoints = createEasyPoints({
  token: env.EASY_POINTS_API_TOKEN ?? '',
  endpoint: env.EASY_POINTS_API_ENDPOINT, // optional
  storefrontClient,
  // {client, session, sessionManager, requestContext}, or null without Customer Accounts
  customerAccount,
  cartPoints: {lineFilter: (line) => true}, // optional: the lines that earn and redeem points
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

`customerAccount` is the request's `createCustomerAccountClient` client, the `customerSession`, and
the request's session manager and request context.

The handler group serves `POST /api/cart/points` and answers the CalculatePoints, RedeemPoints and
UndoRedeem actions against the cart in the request's `cart` cookie. Hydrogen also routes
`/<locale>/api/cart/points` to it, and answers `405` to other methods.

Without `customerAccount`, every visitor gets guest points, and a redemption answers `401`.

**Caching.** Pass `cache: Cache.long()` (or another strategy) to `createEasyPoints` to cache the
shop and product loyalty queries. Do this only when `createStorefrontClient` has a `cache`: the
Storefront API client throws on a cache strategy without one.

### 2. Read loyalty in loaders

Pass `easyPoints` to your loaders the way your framework passes request context, such as
`context.set(easyPointsContext, easyPoints)` in React Router middleware:

```ts
const points = await easyPoints.productPoints({handle, selectedOptions});
const loyalty = await easyPoints.getCustomerLoyalty();
const shop = await easyPoints.getShopLoyalty();
```

All three return `null` for "no data" (signed out, missing metafield, unparseable value) instead of
throwing. One `easyPoints` queries the Customer Account API at most once.

`getCustomerLoyalty` reads the access token from the customer session and does not refresh it. A
customer whose token expired gets guest points until the customer-account handlers refresh it.

#### Or read the metafield in your own customer query

If a page already runs a Customer Account query, add the loyalty fields to it instead of a second
round-trip. Copy the fragment into your own Customer Account `gql` call:

```ts
import {gql} from '@shopify/hydrogen/customer-account';

const CUSTOMER_LOYALTY_METAFIELD_FRAGMENT = gql(`
  fragment CustomerLoyaltyMetafield on Customer {
    loyalty: metafield(namespace: "loyalty", key: "easy_points_attributes") {
      value
      type
    }
  }
`);

const CUSTOMER_QUERY = gql(
  `
  query Customer {
    customer {
      id
      ...CustomerLoyaltyMetafield
    }
  }
`,
  [CUSTOMER_LOYALTY_METAFIELD_FRAGMENT],
);
```

`hydrogen gql check` reads each fragment from a `gql` call in your source, so it reports
`Unknown fragment` for a fragment imported from a package. The library exports the same document
as `CUSTOMER_LOYALTY_METAFIELD_FRAGMENT` (from `/server`); a project that does not run
`hydrogen gql check` can pass it in the fragment array directly.

`parseCustomerLoyalty` turns the result into a usable object — `JSON.parse` → camelCase → schema
validation → the customer's `id` — and returns `null` on any failure:

```ts
import {parseCustomerLoyalty} from '@teamlunaris/easypoints-hydrogen';

const loyalty = parseCustomerLoyalty(data.customer);
```

### 3. Wrap the app in the provider

```tsx
import {EasyPointsProvider} from '@teamlunaris/easypoints-hydrogen/client';

<EasyPointsProvider currencyCode="USD" customerLoyalty={loyalty}>
  {/* app */}
</EasyPointsProvider>;
```

The provider is optional: every hook also accepts its values explicitly.

### 4. Render the headless components

All components are unstyled; they expose data via render props, and the markup is yours.

| Where | Imports | What it shows |
| --- | --- | --- |
| product page | `ProductPoints` (isomorphic), `easyPoints.productPoints` (server) | points earned per product |
| account page | `CustomerLoyalty`, `TierProgress` | balance + current tier, progress to next tier |
| cart | `useCartPoints` (`/client`), `CartRedemption` (isomorphic) | cart points total + redeem/undo flow |

The cart hooks read Hydrogen's cart store. Pass `isPending` so they wait for the server to confirm
a line change, and `onCartChange` so a redemption reaches the store:

```tsx
const cart = useCart((state) => state.data);
const isPending = useCart((state) => state.pending.lines.size > 0);
const {refresh} = useCartActions();

const {totalPoints} = useCartPoints(cart, {isPending});

<CartRedemption isPending={isPending} onCartChange={refresh}>
  {({input, form, result}) => …}
  {/* input.{value,setValue,step}, form.{submit,undo,isValid,isSubmitting}, result.{redeemedPoints,error} */}
</CartRedemption>;
```

The hooks post to `/api/cart/points` without a locale prefix. `result.error` carries the handler's
`{code, message}`, for example `customer_not_authenticated` (no logged-in customer),
`no_points_balance` (a customer without loyalty data) or `network_error`.

### 5. Environment

```sh
EASY_POINTS_API_TOKEN=          # Bearer token; requests are unauthenticated without it
EASY_POINTS_API_ENDPOINT=       # optional, default https://loyalty.slrs.io/api
```

Typecheck and build work without a token; the loyalty calls degrade to "no points". A full live
smoke needs a real Shopify store + token.
