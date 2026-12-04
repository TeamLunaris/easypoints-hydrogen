import type { CachingStrategy, StorefrontClient } from "@shopify/hydrogen";

/** Options for {@link queryStorefront}. */
export interface StorefrontQueryOptions {
  variables?: Record<string, unknown>;
  /** Throws inside the client when the Storefront API client was created without a cache. */
  cache?: CachingStrategy;
}

// The package's documents are plain strings with no inferred types, so it calls `graphql()` untyped.
type UntypedGraphql = (
  query: string,
  options: StorefrontQueryOptions,
) => Promise<{ data?: unknown; errors?: unknown[] }>;

/**
 * Runs a Storefront API document.
 *
 * @returns The response data, or `null` when the response carries GraphQL errors or no data.
 * @throws The client's errors for failed requests and timeouts.
 */
export async function queryStorefront<T>(
  storefrontClient: StorefrontClient,
  query: string,
  { variables, cache }: StorefrontQueryOptions = {},
): Promise<T | null> {
  const client = storefrontClient as unknown as { graphql: UntypedGraphql };
  const { data, errors } = await client.graphql(
    query,
    cache ? { variables, cache } : { variables },
  );

  return errors?.length || !data ? null : (data as T);
}
