import { ICON_NAMES, type IconName } from "@/lib/icon";

const FALLBACK_ICON: IconName = "ph:chat-centered-text";

/** Prompt icons come from data (frontmatter / catalog), so validate against
 *  the curated icon set and fall back rather than trusting the string. */
export function promptIconName(icon?: string): IconName {
  return icon && (ICON_NAMES as readonly string[]).includes(icon)
    ? (icon as IconName)
    : FALLBACK_ICON;
}
