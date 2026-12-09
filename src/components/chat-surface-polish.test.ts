import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const read = (p: string) => readFileSync(resolve(here, p), "utf8");

test("chat-router zero-roster empty state leads with the Summoning Circle", () => {
  const src = read("./chat-router.tsx");
  // With zero familiars there is nothing to "choose" — the state summons
  // instead of pointing at a selector that lists nothing (cave-3em5).
  assert.match(src, /Summon your first familiar/, "summon heading present");
  assert.match(src, /requestSummonFamiliar\(\)/, "primary CTA opens the Summoning Circle");
  assert.doesNotMatch(src, /from the sidebar selector|from the left panel/, "no pointers at a selector that lists zero familiars");
  // Roster-load failure must NOT render the first-run copy (cave-atzv).
  assert.match(src, /Can&apos;t reach your familiars/, "roster-error state present");
  assert.match(src, /onRetryFamiliars/, "roster-error state offers Retry");
});

// The right companion rail (which took suppressEmpty={mode === "chat"}) was
// removed in favour of drag-to-split, so there is no rail to wire here anymore.

test("chat-surface tab strip uses the shared Vercel-style Tabs component", () => {
  const src = read("./chat-surface.tsx");
  // Tab visuals + ARIA now come from the shared component.
  assert.match(src, /import \{ PageTabs \} from "@\/components\/ui\/tabs"/, "imports shared Tabs");
  assert.match(src, /<PageTabs<FamiliarsScope>/, "renders shared Tabs for the scope strip");
});

test("shared Tabs component renders ARIA roles and the rounded 2px underline", () => {
  const src = read("./ui/tabs.tsx");
  assert.match(src, /<CovenTabs className="contents" value=\{value\}/, "the controlled selection reaches the shared tab root");
  assert.match(src, /<TabsList aria-label=\{ariaLabel\}/, "the group retains its accessible name");
  assert.match(src, /<TabsTrigger\s+key=\{t.id\}\s+value=\{t.id\}\s+id=\{tabId\}\s+aria-controls=\{panelId\}/, "each tab selects its item and identifies its panel");
  assert.match(src, /after:h-\[2px\]/, "2px underline pseudo-element present");
  assert.match(src, /after:rounded-full/, "rounded underline present");
});

test("chat empty state hint is tagged for touch-device hiding", () => {
  const src = read("./chat-empty-state.tsx");
  assert.match(src, /cave-chat-empty-hint/, "hint class applied to {modKey}↵ paragraph");
});

test("chat new-chat start screen uses a polished launch layout", () => {
  const src = read("./chat-empty-state.tsx");
  assert.match(src, /className="cave-chat-empty-shell"/, "empty state has a constrained launch shell");
  assert.match(src, /className="cave-chat-empty-familiar"/, "agent identity is grouped in a dedicated row");
  assert.match(src, /className="cave-chat-empty-project"/, "project picker uses the launch-screen project treatment");
  assert.match(src, /className="cave-chat-empty-prompts"/, "starter prompts render in a targetable responsive grid");
  assert.match(src, /className="cave-chat-empty-prompt"/, "starter prompts use the polished prompt button class");
  assert.doesNotMatch(src, /Runs on|type\s*\{" "\}|to reference files/, "empty state should not show verbose feature-instruction copy");
});

test("cave-chat.css modernizes the new-chat launch surface responsively", () => {
  const src = read("../styles/cave-chat.css");
  assert.match(
    src,
    /\.cave-chat-empty-shell\s*\{[\s\S]*?width:\s*min\(680px,\s*100%\);[\s\S]*?display:\s*grid;/,
    "launch shell is constrained and grid-based",
  );
  assert.match(
    src,
    /\.cave-chat-empty-prompts\s*\{[\s\S]*?grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);/,
    "starter prompts use a balanced two-column grid on desktop",
  );
  assert.match(
    src,
    /@media\s*\(max-width:\s*640px\)\s*\{[\s\S]*?\.cave-chat-empty-prompts\s*\{[\s\S]*?grid-template-columns:\s*1fr;/,
    "starter prompts collapse to one column on narrow screens",
  );
});

test("cave-chat.css hides the kb hint on coarse pointers", () => {
  const src = read("../styles/cave-chat.css");
  assert.match(
    src,
    /@media\s*\(pointer:\s*coarse\)\s*\{[\s\S]*?\.cave-chat-empty-hint\s*\{[\s\S]*?display:\s*none/,
    "coarse-pointer rule hides .cave-chat-empty-hint",
  );
});
