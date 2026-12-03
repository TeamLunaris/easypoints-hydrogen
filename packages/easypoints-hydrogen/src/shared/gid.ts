/** Returns the ID at the end of a Shopify GID: `"1"` for `gid://shopify/Product/1?variant=2`. */
export function gidToId(gid: string): string {
  return gid.slice(gid.lastIndexOf("/") + 1).split("?")[0] ?? "";
}
