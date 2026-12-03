/** Returns the ID at the end of a Shopify GID: `"1"` for `gid://shopify/Product/1?variant=2`. */
export function gidToId(gid: string): string {
  const path = gid.split(/[?#]/)[0] ?? "";
  const lastSegment = path.slice(path.lastIndexOf("/") + 1);
  return lastSegment;
}
