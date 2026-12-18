// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./familiars-view-sections.tsx", import.meta.url), "utf8");
const card = source.match(/function FamiliarRosterCard[\s\S]*?\n\}\n/)?.[0] ?? "";

assert.ok(card.length > 0, "FamiliarRosterCard function should be present in familiars-view-sections.tsx");

assert.match(card, /aria-label=\{`Open \$\{familiar\.display_name\}`\}/, "Card has accessible label naming the familiar");

assert.match(
  card,
  /<FamiliarAvatar familiar=\{familiar\} size="lg" \/>/,
  "Card renders the shared FamiliarAvatar (framed square tile) so uploaded images win over glyph fallback",
);

assert.match(card, /familiar\.display_name/, "Card shows display name");
assert.match(card, /familiar\.role \|\| familiar\.harness \|\| familiar\.id/, "Card shows role / harness / id fallback chain");

// Growth health replaces the duplicated online/offline presence dot: the
// roster card now shows healthLabel with the status-dot + word pattern
// (design language §3 — color is never the only channel) (cave-mo4q).
assert.match(
  card,
  /healthLabel,/, 
  "Card accepts the growth healthLabel (destructured prop)",
);
assert.match(
  source,
  /healthLabel: "active" \| "steady" \| "quiet" \| "stalled"/,
  "The card prop type names the four growth health states",
);
assert.match(
  card,
  /familiars-view__health-dot familiars-view__health-dot--\$\{healthLabel\}/,
  "Card renders the growth-health dot",
);
assert.match(
  card,
  /\{healthLabel\}/,
  "Card shows the health word beside the dot",
);
assert.doesNotMatch(
  card,
  /daemonRunning|"online" \? "offline"/,
  "The duplicated online/offline presence dot is gone",
);

assert.match(
  card,
  /stats\.hasActiveSession \?[\s\S]*active session/,
  "Active-session pill rendered when stats.hasActiveSession",
);

assert.match(
  card,
  /responseNeeded \?[\s\S]*response needed/,
  "Response-needed chip rendered when responseNeeded",
);

assert.match(card, /No sessions yet/, "Activity line handles zero-session case");
assert.match(card, /this week/, "Activity line shows sessionsLast7d label");

assert.match(
  card,
  /memoryStatus === "loading"[\s\S]*<Skeleton variant="text-sm"/,
  "Memory tile shimmers while the fetch is in flight",
);

// De-boxed card contracts (cave-g2r6): wrapper owns the wash/hairline visual
// so the open button and the analytics link are sibling controls inside it —
// the link no longer floats orphaned outside the card boundary.
assert.match(
  card,
  /className="familiars-view__card group relative flex h-full flex-col"/,
  "The wrapper div carries the card visual (wash + soft hairline via CSS)",
);
assert.doesNotMatch(
  card,
  /border border-\[var\(--border-hairline\)\] bg-\[var\(--bg-raised\)\]/,
  "The open button no longer draws its own hard border box",
);
assert.match(
  card,
  /familiars-view__card-footer[\s\S]*familiars-view__analytics-link[\s\S]*<Icon name="ph:chart-line-up"[\s\S]*Analytics/,
  "The analytics link is folded into the card footer",
);
assert.match(
  card,
  /className="familiars-view__analytics-link focus-ring/,
  "The footer analytics link is keyboard-focusable with the shared focus ring",
);
assert.doesNotMatch(card, /latestMemory|last write|No memories yet/, "Memory appears only in the stat band");
assert.match(card, /\{ACTIVITY_DAYS\}-day activity · \{stripTotal\}/, "The activity range and count are visible text");
assert.match(card, /line-clamp-2">\{role\}/, "The original role is allowed two lines");
assert.match(card, /roleClipped \|\| showFullRole[\s\S]*Read full role for/, "A clipped role exposes a named control");
assert.match(card, /returnFocusTo=\{roleTriggerRef\}[\s\S]*>\{role\}<\/p>/, "The role dialog shows the original wording and restores focus");

// CSS contracts for the de-boxed card.
const css = readFileSync(new URL("../styles/globals/shell-responsive.css", import.meta.url), "utf8");
assert.match(
  css,
  /\.familiars-view__card \{[\s\S]{0,400}?box-shadow: inset 0 0 0 1px color-mix\(in oklch, var\(--border-hairline\) 55%, transparent\);/,
  "Card hairline is a soft inset wash, not a hard border",
);
assert.match(
  css,
  /\.familiars-view__card:hover \{[\s\S]{0,400}?transform: translateY\(-1px\);/,
  "Hover gives a quiet lift",
);
assert.match(
  css,
  /@media \(prefers-reduced-motion: reduce\) \{\s*\n\s*\.familiars-view__card,\s*\n\s*\.familiars-view__card:hover \{\s*\n\s*transform: none;/,
  "The hover lift is removed under prefers-reduced-motion",
);

const heading = css.match(/\.familiars-view__wordmark \{([^}]+)\}/)?.[1] ?? "";
assert.match(heading, /var\(--font-serif\)/, "The roster heading uses the display serif");
assert.doesNotMatch(heading, /background/, "The roster heading is plain");

console.log("familiar-roster-card: all assertions passed");
