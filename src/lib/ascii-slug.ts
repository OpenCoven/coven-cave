/** Join lowercase ASCII alphanumeric runs with single dashes. */
export function asciiSlug(value: string): string {
  // Collapsing separators first leaves at most one dash at either edge.
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}
