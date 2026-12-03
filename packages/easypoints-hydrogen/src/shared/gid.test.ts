import { describe, expect, test } from "vite-plus/test";

import { gidToId } from "./gid";

describe("gidToId", () => {
  test.each([
    ["gid://shopify/Product/1", "1"],
    ["gid://shopify/Product/1?variant=gid://shopify/ProductVariant/2", "1"],
    ["gid://shopify/Product/1#top", "1"],
  ])("%s gives %s", (gid, id) => {
    expect(gidToId(gid)).toBe(id);
  });
});
