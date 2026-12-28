/**
 * Familiar Orders — the nine vocations a familiar belongs to.
 *
 * Every `[[familiar]]` in `familiars.toml` declares one `order`, checked by
 * `coven doctor` against `orders.toml`; the daemon passes it through on
 * `/api/v1/familiars`. Cave uses it for one thing here: the default avatar.
 *
 * A familiar with no portrait of its own shows its Order's emblem from the
 * Nine Orders card set (crown, cat, spider, owl, rabbit, bat, fox, raven
 * signal, moth) instead of a generic sparkle. The tiles live in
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
] as const;

export type FamiliarOrderId = (typeof FAMILIAR_ORDER_IDS)[number];

const KNOWN = new Set<string>(FAMILIAR_ORDER_IDS);

/** The declared order as a known id, or null for absent / unknown values. */
export function normalizeFamiliarOrder(raw: unknown): FamiliarOrderId | null {
  if (typeof raw !== "string") return null;
  const id = raw.trim().toLowerCase();
  return KNOWN.has(id) ? (id as FamiliarOrderId) : null;
}

/** Same-origin static path of the Order's emblem tile. */
export function familiarOrderEmblemUrl(order: FamiliarOrderId): string {
  return `/familiar-orders/${order}.webp`;
}

/**
 * The image to draw for a familiar outside `FamiliarAvatar` (cards, docks and
 * pickers that render `AuthedImage` directly): its Order emblem when it has a
 * known Order, else its own portrait. Same rule as FamiliarAvatar, so a
 * familiar looks the same on every surface.
 */
export function familiarAvatarSrc(
  familiar: { order?: string | null; avatarUrl?: string | null } | null | undefined,
): string | undefined {
  const order = normalizeFamiliarOrder(familiar?.order);
  if (order) return familiarOrderEmblemUrl(order);
  return familiar?.avatarUrl ?? undefined;
}
