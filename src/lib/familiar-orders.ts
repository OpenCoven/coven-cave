/**
 * Familiar Orders — the ten vocations a familiar belongs to.
 *
 * Every `[[familiar]]` in `familiars.toml` declares one `order`, checked by
 * `coven doctor` against `orders.toml`; the daemon passes it through on
 * `/api/v1/familiars`. Cave uses it for one thing here: the default avatar.
 *
 * A familiar with no portrait of its own shows its Order's emblem from the
 * Orders card set (lioness, panther, spider, owl, rabbit, bat, fox, raven,
 * moth, cat) instead of a generic sparkle. The cat was the Builder's until
 * 2026-12-31; it now belongs to the Knight and the Builder is the panther. The Supreme is a lioness by default and
 * a lion only when the familiar's pronouns are explicitly masculine. The tiles live in
 * `public/familiar-orders/<order>.webp` and are built from the card art by
 * Lucian's `nine-orders/template/build_avatars.py`.
 *
 * Not to be confused with `cave-familiar-order.ts`, which is the user's sort
 * order for the roster.
 */

export const FAMILIAR_ORDER_IDS = [
  "supreme",
  "builder",
  "weaver",
  "examiner",
  "muse",
  "sentinel",
  "strategist",
  "herald",
  "keeper",
  "knight",
] as const;

export type FamiliarOrderId = (typeof FAMILIAR_ORDER_IDS)[number];

const KNOWN = new Set<string>(FAMILIAR_ORDER_IDS);

/** The declared order as a known id, or null for absent / unknown values. */
export function normalizeFamiliarOrder(raw: unknown): FamiliarOrderId | null {
  if (typeof raw !== "string") return null;
  const id = raw.trim().toLowerCase();
  return KNOWN.has(id) ? (id as FamiliarOrderId) : null;
}

/**
 * Explicitly masculine pronouns: he / him / his and no feminine set. Anything
 * else (she/her, they/them, it, absent, "any") keeps the default.
 */
export function isMasculinePronouns(pronouns: unknown): boolean {
  if (typeof pronouns !== "string") return false;
  const words = new Set(pronouns.toLowerCase().split(/[^a-z]+/).filter(Boolean));
  const masculine = words.has("he") || words.has("him") || words.has("his");
  const feminine = words.has("she") || words.has("her") || words.has("hers");
  return masculine && !feminine;
}

/**
 * Same-origin static path of the Order's emblem tile. The Supreme's emblem is
 * the lioness, or the lion for explicitly masculine pronouns.
 */
export function familiarOrderEmblemUrl(order: FamiliarOrderId, pronouns?: string | null): string {
  if (order === "supreme" && isMasculinePronouns(pronouns)) return "/familiar-orders/supreme-lion.webp";
  return `/familiar-orders/${order}.webp`;
}

/**
 * The image to draw for a familiar outside `FamiliarAvatar` (cards, docks and
 * pickers that render `AuthedImage` directly): its Order emblem when it has a
 * known Order, else its own portrait. Same rule as FamiliarAvatar, so a
 * familiar looks the same on every surface.
 */
export function familiarAvatarSrc(
  familiar: { order?: string | null; pronouns?: string | null; avatarUrl?: string | null } | null | undefined,
): string | undefined {
  const order = normalizeFamiliarOrder(familiar?.order);
  if (order) return familiarOrderEmblemUrl(order, familiar?.pronouns);
  return familiar?.avatarUrl ?? undefined;
}
