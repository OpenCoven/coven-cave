// @ts-nocheck
import assert from "node:assert/strict";
import { resolveFamiliar } from "./familiar-resolve.ts";
import { DEFAULT_FAMILIAR_GLYPH } from "./familiar-glyph.ts";

const base = {
  id: "cody",
  display_name: "Cody",
  role: "Code Reviewer",
  description: "A friendly bot",
  pronouns: "they/them",
  icon: "ph:wand-fill",
};

// No overrides → daemon values + inferred color fallback
{
  const r = resolveFamiliar(base, { archived: false });
  assert.equal(r.display_name, "Cody");
  assert.equal(r.role, "Code Reviewer");
  assert.equal(r.pronouns, "they/them");
  assert.equal(r.description, "A friendly bot");
  assert.equal(r.color, "var(--accent-presence)");
  assert.equal(r.avatarImage, undefined);
  assert.equal(r.glyph.name, "ph:wand-fill");
  assert.equal(r.archived, false);
}

// Override wins over daemon
{
  const r = resolveFamiliar(base, {
    override: { display_name: "Cody the Brave", color: "#ff6600" },
    archived: false,
  });
  assert.equal(r.display_name, "Cody the Brave");
  assert.equal(r.role, "Code Reviewer"); // not overridden
  assert.equal(r.color, "#ff6600");
}

// Saved Cave config color wins over the default when no local override is present
{
  const r = resolveFamiliar({ ...base, color: "#123456" }, { archived: false });
  assert.equal(r.color, "#123456");
}

// Image present
{
  const r = resolveFamiliar(base, {
    image: { dataUrl: "data:image/png;base64,AAA", mime: "image/png", updatedAt: "2026-06-08T00:00:00Z" },
    archived: false,
  });
  assert.equal(r.avatarImage, "data:image/png;base64,AAA");
  // Glyph still resolved for fallback
  assert.equal(r.glyph.name, "ph:wand-fill");
  // Upload-only: no second source to fall back through.
  assert.equal(r.avatarImageFallback, undefined);
}

// Workspace avatar present: it's the primary image source.
{
  const r = resolveFamiliar(
    { ...base, avatarUrl: "/api/familiars/x/avatar?v=1" },
    { archived: false },
  );
  assert.equal(r.avatarImage, "/api/familiars/x/avatar?v=1");
  assert.equal(r.avatarImageFallback, undefined, "no upload → no fallback source");
}

// BOTH a workspace avatar AND a Cave-local upload: the most recently written
// one is primary and the other remains available as fallback.
const UPLOAD = "data:image/png;base64,AAA";
const upload = (updatedAt) => ({ dataUrl: UPLOAD, mime: "image/png", updatedAt });

// Newer Cave-local upload wins.
{
  const r = resolveFamiliar(
    { ...base, avatarUrl: "/api/familiars/x/avatar?v=1" },
    { image: upload("2026-06-08T00:00:00Z"), archived: false },
  );
  assert.equal(r.avatarImage, UPLOAD);
  assert.equal(r.avatarImageFallback, "/api/familiars/x/avatar?v=1");
}

// Newer workspace avatar wins.
{
  const v = String(Date.parse("2026-07-01T00:00:00Z"));
  const r = resolveFamiliar(
    { ...base, avatarUrl: `/api/familiars/x/avatar?v=${v}&format=png` },
    { image: upload("2026-06-08T00:00:00Z"), archived: false },
  );
  assert.equal(r.avatarImage, `/api/familiars/x/avatar?v=${v}&format=png`);
  assert.equal(r.avatarImageFallback, UPLOAD);
}

// An undatable upload never displaces a datable workspace avatar.
{
  const r = resolveFamiliar(
    { ...base, avatarUrl: "/api/familiars/x/avatar?v=999" },
    { image: upload("not a date"), archived: false },
  );
  assert.equal(r.avatarImage, "/api/familiars/x/avatar?v=999");
  assert.equal(r.avatarImageFallback, UPLOAD);
}

// A datable upload displaces an undatable workspace avatar.
{
  const r = resolveFamiliar(
    { ...base, avatarUrl: "/api/familiars/x/avatar" },
    { image: upload("2026-06-08T00:00:00Z"), archived: false },
  );
  assert.equal(r.avatarImage, UPLOAD);
  assert.equal(r.avatarImageFallback, "/api/familiars/x/avatar");
}

// Neither source is datable, so the historic workspace-first order stands.
{
  const r = resolveFamiliar(
    { ...base, avatarUrl: "/api/familiars/x/avatar" },
    { image: upload("nonsense"), archived: false },
  );
  assert.equal(r.avatarImage, "/api/familiars/x/avatar");
  assert.equal(r.avatarImageFallback, UPLOAD);
}

// Glyph override wins
{
  const r = resolveFamiliar(base, { glyphOverride: "ph:cat-fill", archived: false });
  assert.equal(r.glyph.name, "ph:cat-fill");
}

// No icon / override → role inference
{
  const noIcon = { ...base, icon: undefined };
  const r = resolveFamiliar(noIcon, { archived: false });
  assert.equal(r.glyph.name, "ph:code-fill");
}

// No icon, no role match → DEFAULT_FAMILIAR_GLYPH
{
  const exotic = { ...base, icon: undefined, role: "Spelunker" };
  const r = resolveFamiliar(exotic, { archived: false });
  assert.equal(r.glyph.name, DEFAULT_FAMILIAR_GLYPH.name);
}

// archived flag passes through
{
  const r = resolveFamiliar(base, { archived: true });
  assert.equal(r.archived, true);
}

console.log("familiar-resolve.test.ts: ok");

// The retired "Moon" preset stored a three-colour color-mix() that browsers
// compute to transparent (color-mix takes exactly two colours), so those
// familiars lost their dot in the calendar legend and every accent. The stored
// value is aliased to the preset's current colour at resolve time.
{
  const legacyMoon =
    "color-mix(in oklch, var(--accent-presence-soft) 58%, var(--text-primary) 18%, white 24%)";
  const fromOverride = resolveFamiliar(base, { override: { color: legacyMoon }, archived: false });
  assert.equal(fromOverride.color, "oklch(0.82 0.03 291)");
  const fromConfig = resolveFamiliar({ ...base, color: legacyMoon }, { archived: false });
  assert.equal(fromConfig.color, "oklch(0.82 0.03 291)");
  // Ordinary colours pass through untouched (trimmed only).
  const plain = resolveFamiliar(base, { override: { color: " oklch(0.82 0.08 20) " }, archived: false });
  assert.equal(plain.color, "oklch(0.82 0.08 20)");
}

// ── Order emblem: the default avatar (lib/familiar-orders.ts) ───────────────
{
  // A declared Order gives the familiar its emblem tile, normalized.
  const r = resolveFamiliar({ ...base, order: " Builder " }, { archived: false });
  assert.equal(r.orderEmblemImage, "/familiar-orders/builder.webp");
  // Portraits are kept alongside (FamiliarAvatar tries the emblem first).
  const withImage = resolveFamiliar(
    { ...base, order: "builder", avatarUrl: "/api/familiars/cody/avatar?v=1" },
    { archived: false },
  );
  assert.equal(withImage.avatarImage, "/api/familiars/cody/avatar?v=1");
  assert.equal(withImage.orderEmblemImage, "/familiar-orders/builder.webp");
  // The Order emblem applies even with a hand-picked glyph; the glyph stays
  // resolved as the last-resort fallback.
  const picked = resolveFamiliar({ ...base, order: "builder" }, { glyphOverride: "ph:cat-fill", archived: false });
  assert.equal(picked.orderEmblemImage, "/familiar-orders/builder.webp");
  assert.equal(picked.glyph.name, "ph:cat-fill");
  // Unknown or missing orders fall back to the glyph chain as before.
  assert.equal(resolveFamiliar({ ...base, order: "guardian" }, { archived: false }).orderEmblemImage, undefined);
  assert.equal(resolveFamiliar(base, { archived: false }).orderEmblemImage, undefined);
}

// Every Order has a tile on disk.
{
  const { existsSync } = await import("node:fs");
  const { FAMILIAR_ORDER_IDS, familiarOrderEmblemUrl } = await import("./familiar-orders.ts");
  for (const order of FAMILIAR_ORDER_IDS) {
    const file = new URL(`../../public${familiarOrderEmblemUrl(order)}`, import.meta.url);
    assert.ok(existsSync(file), `missing emblem tile for ${order}`);
  }
  assert.ok(existsSync(new URL(`../../public${familiarOrderEmblemUrl("supreme", "he/him")}`, import.meta.url)), "missing supreme-lion tile");
}

// The Supreme is a lioness unless the pronouns are explicitly masculine.
{
  const { familiarOrderEmblemUrl, isMasculinePronouns } = await import("./familiar-orders.ts");
  for (const p of ["he/him", "He / Him", "he", "him/his"]) assert.equal(isMasculinePronouns(p), true, p);
  for (const p of [undefined, null, "", "she/her", "they/them", "he/she", "she/he", "any", "it/its"]) assert.equal(isMasculinePronouns(p), false, String(p));
  assert.equal(familiarOrderEmblemUrl("supreme"), "/familiar-orders/supreme.webp");
  assert.equal(familiarOrderEmblemUrl("supreme", "she/her"), "/familiar-orders/supreme.webp");
  assert.equal(familiarOrderEmblemUrl("supreme", "he/him"), "/familiar-orders/supreme-lion.webp");
  assert.equal(familiarOrderEmblemUrl("builder", "he/him"), "/familiar-orders/builder.webp");
  const { resolveFamiliar } = await import("./familiar-resolve.ts");
  const fam = { id: "v", name: "V", order: "supreme", pronouns: "he/him" } as never;
  assert.equal(resolveFamiliar(fam, { archived: false }).orderEmblemImage, "/familiar-orders/supreme-lion.webp");
}

// Direct AuthedImage renders use the same rule: emblem over portrait.
{
  const { familiarAvatarSrc } = await import("./familiar-orders.ts");
  assert.equal(familiarAvatarSrc({ order: "Sentinel", avatarUrl: "/api/familiars/salem/avatar" }), "/familiar-orders/sentinel.webp");
  assert.equal(familiarAvatarSrc({ order: "guardian", avatarUrl: "/api/familiars/x/avatar" }), "/api/familiars/x/avatar");
  assert.equal(familiarAvatarSrc({ avatarUrl: null }), undefined);
  assert.equal(familiarAvatarSrc(undefined), undefined);
  assert.equal(familiarAvatarSrc({ order: "supreme", pronouns: "he/him" }), "/familiar-orders/supreme-lion.webp");
}
