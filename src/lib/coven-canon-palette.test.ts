// The Coven theme is the OpenCoven UI v2 canon: graphite structures, lavender
// acts (issue 7180). This pins every canon role to the Cave token that carries
// it, in both modes, as the cascade resolves it.
//
// tests/canonical-ui-consumer.spec.ts checks the same thing in a browser, where
// the @opencoven/ui Coven sheet also takes part.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { contrastRatio, resolveThemeColor, themeTokens, type Rgba, type TokenMap } from "./theme-contrast.ts";
import { THEME_IDS, THEME_META } from "./theme-palettes.ts";

const css = ["foundations", "themes"]
  .map((name) => readFileSync(new URL(`../styles/globals/${name}.css`, import.meta.url), "utf8"))
  .join("\n");

// One value steps off the canon: light `subtle` is #696470 there, which reads
// 4.47:1 on the selected surface and less on a faint accent tint. Four steps
// darker holds 4.5:1 on both.
const CANON = {
  dark: {
    ground: "#131313", raised: "#1b1b1b", quiet: "#232323", selected: "#2c2c2c",
    text: "#f1eff4", muted: "#c0bbc7", subtle: "#9c97a4", hairline: "#333333", edge: "#747474",
    action: "#b3a7e6", actionHover: "#c5bcef", onAction: "#17141f", focus: "#c9bff2", presence: "#a99de0",
    success: "#93e0b0", pending: "#f3cd7c", blocked: "#ffb1a8", evidence: "#e4e0ea",
    successFill: "#13231a", pendingFill: "#2a2213", blockedFill: "#2f1819", evidenceFill: "#212121",
  },
  light: {
    ground: "#f7f6f8", raised: "#ffffff", quiet: "#f0eef2", selected: "#e6e1ee",
    text: "#1c1a21", muted: "#56515d", subtle: "#65606c", hairline: "#dedae3", edge: "#8a8493",
    action: "#5d4d9f", actionHover: "#4d3f88", onAction: "#ffffff", focus: "#5d4d9f", presence: "#8a7dc6",
    success: "#17683a", pending: "#6e4a00", blocked: "#8a1c1c", evidence: "#47434f",
    successFill: "#e8f4ec", pendingFill: "#fbf1d6", blockedFill: "#fbeaea", evidenceFill: "#efedf1",
  },
} as const;
type Role = keyof (typeof CANON)["dark"];

const TOKENS: Record<Role, readonly string[]> = {
  ground: ["--background", "--bg-base", "--destructive-foreground"],
  raised: ["--card", "--popover", "--bg-panel", "--bg-raised"],
  quiet: ["--secondary", "--muted", "--bg-elevated"],
  selected: ["--accent", "--bg-hover"],
  text: ["--foreground", "--text-primary", "--card-foreground", "--popover-foreground", "--secondary-foreground", "--accent-foreground"],
  muted: ["--muted-foreground", "--text-secondary"],
  subtle: ["--text-muted", "--oc-text-subtle"],
  hairline: ["--border", "--border-hairline", "--oc-border"],
  edge: ["--border-strong", "--input", "--oc-border-strong"],
  action: ["--primary", "--accent-presence", "--brand", "--color-info"],
  actionHover: ["--accent-presence-hover", "--oc-action-hover"],
  onAction: ["--primary-foreground", "--accent-presence-foreground"],
  focus: ["--ring", "--ring-focus"],
  presence: ["--presence", "--oc-presence"],
  success: ["--color-success", "--oc-success-text"],
  pending: ["--color-warning", "--oc-pending-text"],
  blocked: ["--color-danger", "--destructive", "--danger-text", "--oc-blocked-text"],
  evidence: ["--oc-evidence-text"],
  successFill: ["--oc-success-bg"],
  pendingFill: ["--oc-pending-bg"],
  blockedFill: ["--oc-blocked-bg"],
  evidenceFill: ["--oc-evidence-bg"],
};

const hex = (color: Rgba) =>
  `#${[color.r, color.g, color.b].map((channel) => Math.round(Math.min(1, Math.max(0, channel)) * 255).toString(16).padStart(2, "0")).join("")}`;

const drift: string[] = [];
for (const mode of ["dark", "light"] as const) {
  const tokens = themeTokens(css, "coven", mode);
  for (const role of Object.keys(TOKENS) as Role[]) {
    for (const token of TOKENS[role]) {
      const color = resolveThemeColor(tokens, token);
      const shown = color ? `${hex(color)}${color.alpha < 1 ? ` at ${color.alpha.toFixed(2)}` : ""}` : "undefined";
      if (shown !== CANON[mode][role]) drift.push(`${mode} ${role}: ${token} is ${shown}, the canon is ${CANON[mode][role]}`);
    }
  }
}
assert.deepEqual(drift, [], `Coven tokens off the canon:\n${drift.join("\n")}`);

// The swatch in Settings and the browser chrome colour are literals, so they
// have to name the same palette.
assert.deepEqual(
  [THEME_META.coven.accentDark, THEME_META.coven.accentLight, THEME_META.coven.bgDark, THEME_META.coven.bgLight],
  [CANON.dark.action, CANON.light.action, CANON.dark.ground, CANON.light.ground],
  "Coven's swatch and theme-color match its palette",
);

// Inks are read on every surface Coven puts them on, not only on the ground.
const INKS = ["--text-primary", "--text-secondary", "--text-muted", "--accent-presence", "--accent-presence-soft", "--color-success", "--color-warning", "--color-danger"];
const SURFACES = ["--bg-base", "--bg-panel", "--bg-elevated", "--bg-hover"];
const read = (tokens: TokenMap, token: string) => {
  const color = resolveThemeColor(tokens, token);
  assert.ok(color, `coven: ${token} resolves`);
  return color;
};
for (const mode of ["dark", "light"] as const) {
  const tokens = themeTokens(css, "coven", mode);
  for (const surface of SURFACES) {
    for (const ink of INKS) {
      const ratio = contrastRatio(read(tokens, ink), read(tokens, surface));
      assert.ok(ratio >= 4.5, `coven ${mode}: ${ink} on ${surface} is ${ratio.toFixed(2)}:1, needs 4.5:1`);
    }
  }
  // Small text also sits on faint accent tints: a chosen filter, an urgent card.
  const tinted: TokenMap = new Map([...tokens, ["--faint-tint", "color-mix(in oklch, var(--accent-presence) 14%, var(--bg-base))"]]);
  const onTint = contrastRatio(read(tinted, "--text-muted"), read(tinted, "--faint-tint"));
  assert.ok(onTint >= 4.5, `coven ${mode}: --text-muted on a faint accent tint is ${onTint.toFixed(2)}:1, needs 4.5:1`);
  for (const status of ["success", "pending", "blocked", "evidence"]) {
    const ratio = contrastRatio(read(tokens, `--oc-${status}-text`), read(tokens, `--oc-${status}-bg`));
    assert.ok(ratio >= 4.5, `coven ${mode}: ${status} ink on its fill is ${ratio.toFixed(2)}:1, needs 4.5:1`);
  }
}

// A project's initials are 10px and take any hue (projectTint), so they are
// read at every one, on the tile's own wash.
const primitives = readFileSync(new URL("../styles/globals/primitives.css", import.meta.url), "utf8");
const initialsInk = primitives.match(/\.project-avatar \{[^}]*?\n  color: ([^;]+);/)?.[1] ?? "";
assert.match(initialsInk, /var\(--tile, var\(--accent-presence\)\)/, "a project's initials take the project's colour");
for (const mode of ["dark", "light"] as const) {
  for (let hue = 0; hue < 360; hue += 15) {
    const tokens: TokenMap = new Map([
      ...themeTokens(css, "coven", mode),
      ["--initials", initialsInk.replace("var(--tile, var(--accent-presence))", `oklch(0.74 0.12 ${hue})`)],
      ["--tile-wash", `color-mix(in oklab, oklch(0.74 0.12 ${hue}) 14%, var(--bg-elevated))`],
    ]);
    const ratio = contrastRatio(read(tokens, "--initials"), read(tokens, "--tile-wash"));
    assert.ok(ratio >= 4.5, `coven ${mode}: project initials at hue ${hue} are ${ratio.toFixed(2)}:1, need 4.5:1`);
  }
}

// The canon belongs to Coven alone. Named palettes inherit the shared base for
// what they do not set, and nothing of Coven's may leak through it.
for (const id of THEME_IDS) {
  if (id === "coven") continue;
  for (const mode of ["dark", "light"] as const) {
    const tokens = themeTokens(css, id, mode);
    for (const [token, role] of [["--color-danger", "blocked"], ["--color-success", "success"], ["--text-muted", "subtle"]] as const) {
      const color = resolveThemeColor(tokens, token);
      assert.ok(color, `${id}/${mode}: ${token} resolves`);
      assert.notEqual(hex(color), CANON[mode][role], `${id}/${mode}: ${token} stays the shared value, not Coven's`);
    }
  }
}

console.log("coven-canon-palette.test.ts: ok");
