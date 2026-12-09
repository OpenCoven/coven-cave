import { asciiSlug } from "./ascii-slug.ts";

/** Stable DOM id for a Settings group and its search/deep-link target. */
export function settingsGroupId(label: string): string {
  return `settings-group-${asciiSlug(label)}`;
}
