/** Returns the ID at the end of a Shopify GID: `"1"` for `gid://shopify/Product/1?variant=2`. */
export function gidToId(gid: string): string {
  const lastSegment = gid.slice(gid.lastIndexOf("/") + 1);
  return lastSegment.split("?")[0] ?? "";
}
