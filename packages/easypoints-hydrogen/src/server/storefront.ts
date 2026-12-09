import type {
  CachingStrategy,
  StorefrontApi,
  StorefrontClient,
  StorefrontGraphqlResult,
} from "@shopify/hydrogen";

/** Options for {@link queryStorefront}. */
export interface StorefrontQueryOptions<Variables> {
  variables?: Variables;
  /** Throws inside the client when the Storefront API client was created without a cache. */
  cache?: CachingStrategy;
}

type Graphql<Doc extends StorefrontApi.DocumentNode> = (
  query: Doc,
  options: StorefrontQueryOptions<StorefrontApi.VariablesOf<Doc>>,
) => Promise<StorefrontGraphqlResult<Doc>>;

/**
 * Runs a Storefront API `gql` document.
 *
 * @returns The response data, or `null` when the response carries GraphQL errors or no data.
 * @throws The client's errors for failed requests and timeouts.
 */
export async function queryStorefront<const Doc extends StorefrontApi.DocumentNode>(
  storefrontClient: StorefrontClient,
  query: Doc,
  { variables, cache }: StorefrontQueryOptions<StorefrontApi.VariablesOf<Doc>> = {},
): Promise<StorefrontApi.ResultOf<Doc> | null> {
  // The client's option types do not resolve for a generic `Doc`, and accept `cache` only when the
  // client's `Extra` type declares it.
  const graphql = storefrontClient.graphql as unknown as Graphql<Doc>;
  const { data, errors } = await graphql(query, cache ? { variables, cache } : { variables });

  return errors?.length || !data ? null : data;
}
