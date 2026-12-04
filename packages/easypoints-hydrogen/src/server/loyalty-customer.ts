import { gql } from "@shopify/hydrogen/customer-account";

import { parseCustomerLoyalty } from "../shared/customer-loyalty";

import { CUSTOMER_LOYALTY_QUERY } from "./graphql";

import type { Context } from "./context";
import type { CustomerLoyaltyMetafield } from "../types";
import type { ShopifyRequestContext } from "@shopify/hydrogen";
import type {
  CustomerAccountClient,
  CustomerSession,
  ReadonlyCustomerSessionManager,
} from "@shopify/hydrogen/customer-account";

/** The request's Customer Account API client, customer session, session storage and context. */
export interface CustomerAccountOptions {
  client: CustomerAccountClient;
  /** The customer session that reads the access token from `sessionManager`. */
  session: CustomerSession;
  sessionManager: ReadonlyCustomerSessionManager;
  requestContext: ShopifyRequestContext;
}

/** Shape of the `CustomerLoyalty` query result (no codegen, so typed explicitly). */
interface CustomerLoyaltyQueryData {
  customer: {
    id: string;
    loyalty: { value: string | null; type?: string | null } | null;
  } | null;
}

// The Customer Account client rejects documents that its own `gql` did not build.
const CUSTOMER_LOYALTY_DOCUMENT = gql(CUSTOMER_LOYALTY_QUERY);

/**
 * The outcome of a customer loyalty query: no logged-in customer, a failed query, or the customer
 * with their loyalty metafield (`null` when it is absent or invalid).
 */
export type CustomerLoyaltyLookup =
  | { status: "guest" }
  | { status: "unavailable" }
  | { status: "customer"; loyalty: CustomerLoyaltyMetafield | null };

/**
 * Fetches and normalizes the logged-in customer's loyalty metafield.
 *
 * Never throws. Answers `guest` when the session holds no usable access token or the query returns
 * no customer, and `unavailable` when the query reports GraphQL errors or throws (logged to
 * `console.error`). A metafield that is absent, empty or fails validation gives `loyalty: null`.
 *
 * @param customerAccount - The request's Customer Account client, session, storage and context.
 */
export async function queryCustomerLoyalty({
  client,
  session,
  sessionManager,
  requestContext,
}: CustomerAccountOptions): Promise<CustomerLoyaltyLookup> {
  try {
    const accessToken = await session.getAccessToken(sessionManager, requestContext);
    if (!accessToken) return { status: "guest" };

    const result = await client.graphql(CUSTOMER_LOYALTY_DOCUMENT, { accessToken });
    if (result.errors?.length) {
      console.error("Error fetching customer loyalty:", result.errors);
      return { status: "unavailable" };
    }

    const data = result.data as CustomerLoyaltyQueryData | null;
    if (!data?.customer) return { status: "guest" };

    return { status: "customer", loyalty: parseCustomerLoyalty(data.customer) };
  } catch (error) {
    console.error("Error fetching customer loyalty:", error);
    return { status: "unavailable" };
  }
}

// Keyed by the request's context, so each request queries once and nothing outlives the request.
const lookups = new WeakMap<Context, Promise<CustomerLoyaltyLookup>>();

/**
 * The request's customer: a guest, a failed query, or the customer with their loyalty metafield.
 * Queries the Customer Account API at most once per context, and never throws.
 */
export function lookup(context: Context): Promise<CustomerLoyaltyLookup> {
  let result = lookups.get(context);
  if (!result) {
    result = context.customerAccount
      ? queryCustomerLoyalty(context.customerAccount)
      : Promise.resolve({ status: "guest" });
    lookups.set(context, result);
  }
  return result;
}

/** The logged-in customer's loyalty metafield, or `null` for a guest and on any failure. */
export async function fetchLoyalty(context: Context): Promise<CustomerLoyaltyMetafield | null> {
  const result = await lookup(context);
  return result.status === "customer" ? result.loyalty : null;
}
