// Parity gate for the siderail's shared header (scope switcher + New chat).
//
// Home (SidebarMinimal) and Chat (WorkspaceSidebar) are separate components
// with separate stylesheets. For a long time each declared this header's chrome
// by hand, and the only parity contract was a `/* Matches .cnav__new on the
// Chat rail */` comment — so the copies drifted: a hardcoded 10px radius
// against var(--radius-control) (themes.css moves that token to 7/12/16/18px),
// --text-sm against --text-base, 32px against 34px. Toggling Home <-> Chat
// visibly restyled controls that never move.
//
// No existing gate could catch that: every drifted value was token-legal, and
// the design lint / codemod / drift-ratchet check that values come from the
// scale — never that two components which must look identical picked the SAME
// value. This file is that missing check. It asserts the structure (one
// component, one namespace, one panel surface) rather than the numbers, so it
// keeps holding as the design evolves.
//
// See docs/specs/2026-08-06-sidebar-rail-parity-design.md.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

const railHeader = read("./sidebar-rail-header.tsx");
const homeSidebar = read("./sidebar-minimal.tsx");
const chatSidebar = read("./workspace-sidebar.tsx");
const railHeaderCss = read("../styles/globals/rail-header.css");
const workspaceContextSwitcherCss = read("../styles/globals/workspace-context-switcher.css");
const homeCss = read("../styles/sidebar-minimal/shell-chrome.css");
const chatCss = read("../styles/globals/shell-navigation.css");
const globals = read("../app/globals.css");

// ── One component, rendered ONCE ────────────────────────────────────────────
// There used to be two sidebars, each mounting this header, and the guard was
// that both used the shared component rather than forking it. They are one
// sidebar now (cave-fh9so): SidebarMinimal renders the header, and the chat
// list is embedded inside it as a section. So the guard becomes stronger —
// exactly one host mounts it, and the embedded list must not grow a second.
assert.match(
  homeSidebar,
  /import \{ SidebarRailHeader \} from "@\/components\/sidebar-rail-header";/,
  "the sidebar imports the shared header instead of building its own",
);
assert.match(homeSidebar, /<SidebarRailHeader/, "the sidebar renders the shared header");
assert.doesNotMatch(
  chatSidebar,
  /<SidebarRailHeader/,
  "the embedded chat list does not mount a second header",
);

// The switcher and the primary action must not be re-mounted directly by either
// sidebar — that is exactly how the two forked in the first place.
assert.doesNotMatch(
  homeSidebar,
  /<FamiliarQuickSwitch|<FamiliarSwitcher/,
  "the Home rail reaches the familiar switcher only through the shared header",
);
assert.doesNotMatch(
  chatSidebar,
  /<FamiliarSwitcher/,
  "the Chat rail reaches the familiar switcher only through the shared header",
);

// Neither sidebar mounts ProjectPicker directly — both reach it through WorkspaceContextSwitcher.
assert.doesNotMatch(homeSidebar, /<ProjectPicker/, "the Home rail does not mount ProjectPicker directly");
assert.doesNotMatch(chatSidebar, /<ProjectPicker/, "the Chat rail does not mount ProjectPicker directly");

assert.match(railHeader, /<WorkspaceContextSwitcher/);
assert.doesNotMatch(railHeader, /<SidebarScopeSelector|<ProjectPicker/);
assert.match(railHeader, /allFamiliars=\{familiars\}/);
// Only the one host that mounts the header carries contextMode. "mobile"
// because the desktop project/familiar pickers live in the title bar (#4967)
// and rendering them here as well showed the same two controls twice.
for (const [name, sidebar] of [["Home", homeSidebar]]) {
  assert.match(
    sidebar,
    /contextMode=\{mode === "chat" \? "hidden" : "mobile"\}/,
    `the ${name} rail keeps mobile context outside Chat and hides it on Chat`,
  );
}

// The ⌘N trailing slot still exists on the shared header for hosts that want
// it; the embedded chat list no longer mounts the header at all, so it has no
// hint of its own to fork (cave-fh9so).
assert.match(
  railHeader,
  /\{newChatTrailing\}/,
  "the shared button renders whatever trailing content its host supplies",
);

// ── One namespace, declared once ────────────────────────────────────────────
assert.match(globals, /@import "\.\.\/styles\/globals\/rail-header\.css";/, "the shared sheet is imported");
assert.match(
  globals,
  /@import "\.\.\/styles\/globals\/workspace-context-switcher\.css";/,
  "the workspace context switcher sheet is imported",
);

for (const [name, css] of [
  ["Home", homeCss],
  ["Chat", chatCss],
]) {
  // Selectors only — both sheets carry prose pointing at rail-header.css.
  assert.doesNotMatch(
    css,
    /^[^\r\n]*\.rail-header[\w-]*[^\r\n]*\{/m,
    `the ${name} sheet does not override the shared header — one declaration is the point`,
  );
}

// The retired forks must stay retired; re-adding one is the regression.
assert.doesNotMatch(
  homeCss,
  /^[^\r\n]*(\.sidebar-familiar-switch\b|\.sidebar-actions:not\(\.sidebar-actions--footer\))[^\r\n]*\{/m,
  "the Home rail's forked switcher and New-chat CTA styles stay retired",
);
assert.doesNotMatch(
  chatCss,
  /^[^\r\n]*(\.cnav__switcher\b|\.cnav__quick\b|\.cnav__new\b)[^\r\n]*\{/m,
  "the Chat rail's forked header styles stay retired",
);

// ── Shared rail size and radius ────────────────────────────────────────────
const crewRule =
  workspaceContextSwitcherCss.match(/\.workspace-context-switcher__crew \.familiar-switcher__trigger--labeled \{[\s\S]*?\n\}/)?.[0] ?? "";
const newRule = railHeaderCss.match(/\.rail-header__new \{[\s\S]*?\n\}/)?.[0] ?? "";

for (const [label, rule] of [
  ["familiar switcher", crewRule],
  ["New chat", newRule],
]) {
  assert.match(rule, /border-radius: var\(--radius-control\);/, `the ${label} takes its radius from the token`);
  assert.match(rule, /min-height: var\(--rail-control\);/, `the ${label} shares the rail control height`);
  assert.doesNotMatch(rule, /border-radius:\s*\d+px/, `the ${label} does not hardcode a radius`);
  assert.doesNotMatch(rule, /\n\s*height:\s*\d+px/, `the ${label} does not pin a fixed height`);
}

assert.match(newRule, /font-size: var\(--text-base\);/, "the New chat label uses the rail's base type size");
assert.match(crewRule, /border: 1px solid var\(--border-hairline\);/, "the familiar switcher uses a quiet hairline");
assert.match(crewRule, /background: var\(--bg-subtle\);/, "the familiar switcher rests on the rail's subtle surface");
assert.match(crewRule, /width: 100%;/, "the familiar switcher fills the available rail width");

// The Home/Chat switcher is retired (cave-fh9so) and section-tabs.css became
// sidebar-sections.css. What replaced it is a plain heading per group, so the
// assertion is that the headings are NOT controls.
const sidebarSectionsCss = read("../styles/sidebar-minimal/sidebar-sections.css");
assert.doesNotMatch(sidebarSectionsCss, /\.nav-sections\b/, "the retired switcher leaves no styles behind");
assert.match(
  sidebarSectionsCss,
  /\.sidebar-section__label \{[\s\S]*?text-transform: uppercase;/,
  "a section heading is a quiet label rather than a control",
);

// ── One panel surface and one content inset ─────────────────────────────────
// The rail's background belongs to the shared .shell-nav ancestor; both
// sections render transparent over it, so toggling cannot change the shade.
assert.match(chatCss, /--rail-pad: 4px;/, "the rail declares one content inset on the shared ancestor");
// The inset is not a free choice: it is what puts the expanded panel's icon
// column exactly where the collapsed rail centres its squares (#4351).
assert.match(chatCss, /--rail-lead: 8px;/, "the rail declares one leading padding for its controls");
assert.match(chatCss, /--rail-control: 32px;/, "the rail declares one control box size");
assert.match(
  chatCss,
  /\.cnav \{[\s\S]*?--cnav-pad: var\(--rail-pad\);/,
  "the Chat section derives its inset from the shared token",
);
assert.match(railHeaderCss, /padding: 0 var\(--rail-pad\);/, "the shared header sits at the shared inset");
assert.match(
  homeCss,
  /\.sidebar-minimal \{[\s\S]*?background: transparent;/,
  "the Home section paints no panel background of its own",
);
assert.match(
  chatCss,
  /\.cnav \{[\s\S]*?background: transparent;/,
  "the Chat section paints no panel background of its own",
);

// ── One vertical rhythm ─────────────────────────────────────────────────────
// Matching horizontal insets are not enough: the rail also has to START at the
// same offset and space its bands the same way in both rooms, or it jumps
// vertically on every Home/Chat toggle. Two separate regressions came from
// exactly this — .sidebar-minimal carried `gap: 10px` (a blanket column gap
// between every band, which .cnav has no equivalent of) and `padding: 10px 0`
// (which pushed Home's whole column down). Neither container may reintroduce
// either; vertical spacing belongs to the SHARED bands.
const homeContainer = homeCss.match(/^\.sidebar-minimal \{[\s\S]*?\n\}/m)?.[0] ?? "";
const chatContainer = chatCss.match(/^\.cnav \{[\s\S]*?\n\}/m)?.[0] ?? "";
assert.notEqual(homeContainer, "", "the Home rail container rule exists");
assert.notEqual(chatContainer, "", "the Chat rail container rule exists");

// Parse the declared values rather than pattern-matching them — a lookahead
// after `\s*` backtracks and quietly passes.
function declared(rule: string, prop: string) {
  const m = rule.match(new RegExp(`\\n\\s*${prop}:([^;]*);`));
  return m ? m[1].trim() : null;
}
const ZERO = /^0(px)?$/;

for (const [name, rule] of [
  ["Home", homeContainer],
  ["Chat", chatContainer],
]) {
  const gap = declared(rule, "gap");
  assert.ok(
    gap === null || ZERO.test(gap),
    `the ${name} rail container declares no column gap (found "${gap}") — the shared bands own their spacing`,
  );
  // Block padding shifts the whole column; a horizontal-only shorthand is fine.
  const pad = declared(rule, "padding");
  const blockPad = pad === null ? "0" : pad.split(/\s+/)[0];
  assert.ok(
    ZERO.test(blockPad),
    `the ${name} rail container declares no block padding (found "${pad}") — both rails start at the same offset`,
  );
  for (const prop of ["padding-block", "padding-top", "padding-bottom"]) {
    const v = declared(rule, prop);
    assert.ok(v === null || ZERO.test(v), `the ${name} rail container sets no ${prop} (found "${v}")`);
  }
}

// The spacing under the header is declared once, on the shared header itself.
assert.match(
  railHeaderCss,
  /\.rail-header \{[\s\S]*?margin-bottom: var\(--space-4\);/,
  "the shared header owns the gap beneath it in both rooms",
);

// ── Design-system hygiene ───────────────────────────────────────────────────
assert.doesNotMatch(railHeaderCss, /#[0-9a-fA-F]{3,8}\b/, "no hardcoded colors in the shared header styles");
assert.match(railHeaderCss, /@media \(max-width: 1023px\)/, "the shared header meets the mobile touch target");
assert.match(railHeader, /className="rail-header__new focus-ring"/, "the primary action carries the shared focus ring");

assert.match(railHeader, /selectedFamiliarIds \?\? EMPTY_SELECTED_FAMILIAR_IDS/);

assert.doesNotMatch(crewRule, /border: 2px solid var\(--accent-presence\)/, "the familiar trigger keeps a quiet border");

// ── No raw 10px gaps in workspace-context-switcher.css ──────────────────────
assert.doesNotMatch(
  workspaceContextSwitcherCss,
  /\bgap:\s*10px\b/,
  "workspace-context-switcher.css gap uses spacing tokens, not raw 10px",
);

assert.doesNotMatch(
  workspaceContextSwitcherCss,
  /\.ph-caret-up-down-bold/,
  "collapsed CSS must not target the generated icon class name — use the stable caret class",
);
