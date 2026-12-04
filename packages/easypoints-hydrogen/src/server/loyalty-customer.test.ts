import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import * as Customer from "./loyalty-customer";

import { makeContext, makeCustomerAccount } from "../test-support/context";
import { loyaltyMetafield } from "../test-support/fixtures/loyalty";

/** A complete (snake_case) metafield value as the API returns it. */
const METAFIELD_VALUE = JSON.stringify({
  balance: 100,
  currency_value: 100,
  tier: "Gold",
  tier_uid: "abc",
  point_value: 1,
  expiration_date: null,
  tier_name: "Gold",
  percentage: 1,
  include_tax: false,
  tier_maintenance_data: {
    maintenance_data: {
      amount: "¥0",
      currency: "JPY",
      raw_amount: 0,
      deadline: null,
      spent_requirement: { amount: "¥0", currency: "JPY", raw_amount: 0 },
    },
    advancement_data: {
      amount: "¥0",
      currency: "JPY",
      raw_amount: 0,
      deadline: null,
      spent_requirement: { amount: "¥0", currency: "JPY", raw_amount: 0 },
      tier_uid: "abc",
      tier_name: "Gold",
      tiers: [],
    },
  },
});

type CustomerAccountFixture = Parameters<typeof makeCustomerAccount>[0];

/** Looks up the customer with a new context, so no earlier lookup is memoized. */
const lookupWith = (customerAccount: ReturnType<typeof makeCustomerAccount>["customerAccount"]) =>
  Customer.lookup({ ...makeContext().context, customerAccount });

const query = (fixture: CustomerAccountFixture) =>
  lookupWith(makeCustomerAccount(fixture).customerAccount);

const loggedInWith = (loyalty: { value: string | null } | null) =>
  query({
    graphql: async () => ({ data: { customer: { id: "gid://shopify/Customer/1", loyalty } } }),
  });

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Customer.lookup", () => {
  test("answers guest without a query when the session has no access token", async () => {
    const { customerAccount, graphql } = makeCustomerAccount({ accessToken: "" });

    expect(await lookupWith(customerAccount)).toEqual({ status: "guest" });
    expect(graphql).not.toHaveBeenCalled();
  });

  test("sends the session's access token with a Customer Account document", async () => {
    const { customerAccount, getAccessToken, graphql } = makeCustomerAccount({
      accessToken: "shcat_1",
    });

    await lookupWith(customerAccount);

    expect(getAccessToken).toHaveBeenCalledWith(
      customerAccount.sessionManager,
      customerAccount.requestContext,
    );
    expect(graphql).toHaveBeenCalledWith(expect.objectContaining({ source: expect.any(String) }), {
      accessToken: "shcat_1",
    });
  });

  test("answers unavailable and logs when the query reports GraphQL errors", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await query({
      graphql: async () => ({
        data: { customer: { id: "1", loyalty: { value: METAFIELD_VALUE } } },
        errors: [{ message: "boom" }],
      }),
    });

    expect(result).toEqual({ status: "unavailable" });
    expect(errorSpy).toHaveBeenCalled();
  });

  test("answers guest when there is no customer in the response", async () => {
    expect(await query({ graphql: async () => ({ data: { customer: null } }) })).toEqual({
      status: "guest",
    });
  });

  test("answers a customer without loyalty when the metafield is absent", async () => {
    expect(await loggedInWith(null)).toEqual({ status: "customer", loyalty: null });
  });

  test("answers a customer without loyalty when the metafield value is empty", async () => {
    expect(await loggedInWith({ value: "" })).toEqual({ status: "customer", loyalty: null });
  });

  test("parses and camelCases a valid loyalty metafield", async () => {
    const result = await loggedInWith({ value: METAFIELD_VALUE });

    expect(result).toEqual({
      status: "customer",
      loyalty: {
        customerId: "gid://shopify/Customer/1",
        balance: 100,
        currencyValue: 100,
        tier: "Gold",
        tierUid: "abc",
        pointValue: 1,
        expirationDate: null,
        tierName: "Gold",
        percentage: 1,
        includeTax: false,
        tierMaintenanceData: {
          maintenanceData: {
            amount: "¥0",
            currency: "JPY",
            rawAmount: 0,
            deadline: null,
            spentRequirement: { amount: "¥0", currency: "JPY", rawAmount: 0 },
          },
          advancementData: {
            amount: "¥0",
            currency: "JPY",
            rawAmount: 0,
            deadline: null,
            spentRequirement: { amount: "¥0", currency: "JPY", rawAmount: 0 },
            tierUid: "abc",
            tierName: "Gold",
            tiers: [],
          },
        },
      },
    });
  });

  test("answers a customer without loyalty and logs when the metafield shape is incomplete", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    // Missing tier, tierMaintenanceData, etc. — the shape consumers like useTierProgress rely on.
    const partial = JSON.stringify({
      balance: 100,
      currency_value: 100,
      tier_uid: "abc",
      point_value: 1,
    });

    expect(await loggedInWith({ value: partial })).toEqual({ status: "customer", loyalty: null });
    expect(errorSpy).toHaveBeenCalled();
  });

  test("answers unavailable and logs when the query throws", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await query({
      graphql: async () => {
        throw new Error("network down");
      },
    });

    expect(result).toEqual({ status: "unavailable" });
    expect(errorSpy).toHaveBeenCalled();
  });

  test("answers guest without a customer account", async () => {
    const { context } = makeContext({ customerLoyalty: null });

    expect(await Customer.lookup(context)).toEqual({ status: "guest" });
  });

  test("queries the Customer Account API once per context", async () => {
    const { customerAccount, graphql } = makeCustomerAccount({});
    const first = { ...makeContext().context, customerAccount };
    const second = { ...first };

    await Promise.all([Customer.lookup(first), Customer.lookup(first)]);
    expect(graphql).toHaveBeenCalledTimes(1);

    await Customer.lookup(second);
    expect(graphql).toHaveBeenCalledTimes(2);
  });
});

describe("Customer.fetchLoyalty", () => {
  test("returns the customer's loyalty metafield", async () => {
    const loyalty = loyaltyMetafield();
    const { context } = makeContext({ customerLoyalty: loyalty });

    expect(await Customer.fetchLoyalty(context)).toEqual(loyalty);
  });

  test("returns null when the query fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { context } = makeContext({ customerLookup: { status: "unavailable" } });

    expect(await Customer.fetchLoyalty(context)).toBe(null);
  });
});
