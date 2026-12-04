import assert from "node:assert/strict";
import ts from "typescript";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  compareFindings,
  readBaseline,
  scanRepository,
  scanSource,
} from "./ui-consistency.mjs";
import {
  ACTIVE_RULES,
  SEMANTIC_EXCEPTIONS,
} from "./ui-consistency-policy.mjs";

function exactHeadingPattern(heading) {
  const escapedHeading = heading.replace(/[.*+?^\${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escapedHeading}$`, "m");
}

const designLanguage = readFileSync(
  new URL("../docs/coven-design-language.md", import.meta.url),
  "utf8",
);

assert.match(
  designLanguage,
  /Section 10 is authoritative for interface language/,
  "Section 10 is the interface language authority",
);

const vocabularyHeading = exactHeadingPattern("### Vocabulary");
assert.match(
  "### Vocabulary",
  vocabularyHeading,
  "exact heading matcher accepts the intended heading",
);
assert.doesNotMatch(
  "#### Vocabulary",
  vocabularyHeading,
  "exact heading matcher rejects demoted headings",
);
assert.doesNotMatch(
  "### Vocabulary and tone",
  vocabularyHeading,
  "exact heading matcher rejects suffixed headings",
);

for (const heading of [
  "## 10. Interface copy and field contract",
  "### Vocabulary",
  "### Action copy",
  "### Field semantics",
  "### Placeholder grammar",
  "### State copy",
]) {
  assert.match(
    designLanguage,
    exactHeadingPattern(heading),
    `design language contains ${heading}`,
  );
}

assert.match(
  designLanguage,
  /\*\*Tasks\*\* is the top-level user-facing noun/,
  "Tasks is the canonical destination noun",
);
assert.match(
  designLanguage,
  /A\s+placeholder\s+never\s+replaces\s+a\s+persistent\s+label/,
  "placeholder-only labeling is forbidden",
);
assert.match(
  designLanguage,
  /`Search <items>…`/,
  "search placeholder grammar is explicit",
);
assert.match(
  designLanguage,
  /\*\*Couldn't load <object>\*\*/,
  "failure grammar names the failed object",
);
assert.match(
  designLanguage,
  exactHeadingPattern("### OpenCoven UI component ownership"),
  "design language names the shared component owner",
);
assert.ok(designLanguage.includes("@opencoven/ui") && designLanguage.includes("pnpm dev:ui"), "design language identifies the public contract and linked development path");

// ── fact pins: the design doc must match the shipped code ──────────────────
// docs/coven-design-language.md quotes token values, palette counts, and file
// paths from the codebase. These pins fail CI when a refactor or retune makes
// the doc lie, so drift gets reconciled instead of accumulating (the doc
// carried a full palette's worth of stale values before cave-kf3x).

const repoRoot = new URL("../", import.meta.url);
const caveReadme = readFileSync(new URL("README.md", repoRoot), "utf8");
const foundations = readFileSync(
  new URL("src/styles/globals/foundations.css", repoRoot),
  "utf8",
);
const agentsNotes = readFileSync(new URL("AGENTS.md", repoRoot), "utf8");

assert.match(caveReadme, /versioned `@opencoven\/ui` package/, "README identifies the production dependency");
assert.match(caveReadme, /docs\/workflows\/canonical-ui\.md/, "README links the reproducible update workflow");

const componentRoot = new URL("src/", repoRoot);
const disclosureParts = new Set(["DisclosureSection", "DisclosureStatusCards", "DisclosureFacts", "DisclosureList", "DisclosureNote", "DisclosureActions"]);
for (const entry of readdirSync(componentRoot, { recursive: true })) {
  if (!/\.[jt]sx?$/.test(entry) || entry.includes(".test.")) continue;
  const name = `src/${entry.split(path.sep).join("/")}`;
  const source = readFileSync(new URL(name, repoRoot), "utf8");
  if (!["src/lib/icon.tsx", "src/components/familiar-glyph.tsx"].includes(name)) {
    assert.doesNotMatch(source, /from\s+["'](?:@iconify\/react|lucide-react|react-icons(?:\/[^"']+)?|@(?:heroicons|fortawesome|tabler|phosphor-icons)\/[^"']+|@radix-ui\/react-icons)["']/, `Use the offline Phosphor registry in ${name}`);
  }
  if (/<(?:details|summary)\b|createElement\(\s*["'](?:details|summary)["']/.test(source)) {
    const tree = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, entry.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    function checkNative(node) {
      const tag = ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node) ? node.tagName.getText(tree)
        : ts.isCallExpression(node) && /(?:^|\.)createElement$/.test(node.expression.getText(tree)) && ts.isStringLiteral(node.arguments[0]) ? node.arguments[0].text : undefined;
      assert.ok(tag !== "summary" && tag !== "details", `Use a button disclosure in ${name}`);
      ts.forEachChild(node, checkNative);
    }
    checkNative(tree);
  }
  if (!source.includes("/ui/disclosure")) continue;
  const tree = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const sectionTags = new Set();
  for (const statement of tree.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const specifier = statement.moduleSpecifier.text;
    if (specifier.startsWith("@opencoven/") || !specifier.endsWith("/ui/disclosure")) continue;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const binding of bindings.elements) {
      if ((binding.propertyName ?? binding.name).text === "Disclosure") sectionTags.add(binding.name.text);
    }
  }
  if (!sectionTags.size) continue;
  function check(node) {
    if (ts.isJsxElement(node) && sectionTags.has(node.openingElement.tagName.getText(tree))) {
      for (const child of node.children) {
        if (ts.isJsxText(child) && !child.getText(tree).trim()) continue;
        const tag = ts.isJsxElement(child) ? child.openingElement.tagName : ts.isJsxSelfClosingElement(child) ? child.tagName : undefined;
        assert.ok(tag && disclosureParts.has(tag.getText(tree)), `Compose disclosure contents with the shared card parts in ${name}`);
      }
      function checkControl(child) {
        if (ts.isJsxOpeningElement(child) || ts.isJsxSelfClosingElement(child)) {
          assert.ok(!["button", "dl", "ul"].includes(child.tagName.getText(tree)), `Use Button, DisclosureFacts or DisclosureList in ${name}`);
        }
        ts.forEachChild(child, checkControl);
      }
      ts.forEachChild(node, checkControl);
    }
    ts.forEachChild(node, check);
  }
  check(tree);
}

const allowedBeautifulUiPaths = [
  "src/components/ui/beautiful/",
  "src/app/aesthetic/beautiful/",
];
const allowedBeautifulUiFiles = new Set(["src/styles/beautiful-ui.css"]);
const buiMatches = spawnSync(
  "git",
  ["grep", "--untracked", "-n", "-I", "-E", "\\bbui-[a-z0-9-]+\\b", "--", "src"],
  {
    cwd: fileURLToPath(repoRoot),
    encoding: "utf8",
  },
);
if (buiMatches.status !== 0 && buiMatches.status !== 1) {
  throw new Error(`git grep failed while checking bui-* isolation: ${buiMatches.stderr.trim()}`);
}
const buiLeakage = buiMatches.stdout
  .trim()
  .split("\n")
  .filter(Boolean)
  .filter((match) => {
    const relativePath = match.slice(0, match.indexOf(":"));
    return (
      !allowedBeautifulUiFiles.has(relativePath)
      && !allowedBeautifulUiPaths.some((allowedPath) => relativePath.startsWith(allowedPath))
    );
  });
assert.deepEqual(
  buiLeakage,
  [],
  "bui-* vocabulary stays inside the Beautiful UI adapter and explicit gallery",
);

/** First definition wins = the :root dark value. */
function tokenValue(css, name) {
  const m = css.match(new RegExp(`^\\s*${name}:\\s*([^;]+);`, "m"));
  assert.ok(m, `foundations.css defines ${name}`);
  return m[1].trim();
}

/** Same lookup, scoped to the light-mode override block. */
function lightTokenValue(css, name) {
  const lightStart = css.indexOf(':root[data-mode="light"]');
  assert.ok(lightStart > 0, "foundations.css has the light-mode override");
  return tokenValue(css.slice(lightStart), name);
}

// 1. Every repo path the doc cites exists (line-number suffixes stripped;
//    glob patterns skipped). Citations must not point at deleted/renamed files.
for (const [, cited] of designLanguage.matchAll(/`((?:src|docs|scripts)\/[^`\s]+)`/g)) {
  if (cited.includes("*")) continue;
  const bare = cited.replace(/:[\d-]+$/, "");
  assert.ok(
    existsSync(new URL(bare, repoRoot)),
    `design doc cites ${cited}, but ${bare} does not exist — update the citation`,
  );
}

// 2. No line-number citations into the old globals.css monolith — the file is
//    an import facade now, and bare `globals.css:N` references rot silently.
assert.doesNotMatch(
  designLanguage,
  /`globals\.css:\d/,
  "cite src/styles/globals/* files, not line offsets into the globals.css facade",
);

// 3. Palette count belongs to the design contract, not another agent-guide copy.
const themeIdsSource = readFileSync(new URL("src/lib/theme-palettes.ts", repoRoot), "utf8");
const themeIdsBlock = themeIdsSource.match(/THEME_IDS = \[([\s\S]*?)\] as const/);
assert.ok(themeIdsBlock, "theme-palettes.ts declares THEME_IDS");
const paletteCount = (themeIdsBlock[1].match(/"[a-z0-9-]+"/g) ?? []).length;
assert.ok(paletteCount >= 12, "sanity: palette roster parsed");
assert.match(
  designLanguage,
  new RegExp(`every one of the ${paletteCount} theme\\s+palettes`),
  `doc §1 states the shipped palette count (${paletteCount})`,
);
assert.match(
  designLanguage,
  new RegExp(`\\(${paletteCount} palettes:`),
  `doc §2 theming lists the shipped palette count (${paletteCount})`,
);
assert.match(
  designLanguage,
  new RegExp(`${paletteCount * 2} palette×mode combinations`),
  "doc §2 derives the combination count from the roster",
);
assert.ok(
  agentsNotes.includes("src/lib/theme-palettes.ts"),
  "AGENTS.md points to the canonical palette roster instead of copying its count",
);

// 4. Quoted token values match the live token contract.
for (const [token, docAlias] of [
  ["--bg-panel", "--bg-panel"],
  ["--background", "--bg-base"],
  ["--card", "--bg-raised"],
  ["--bg-elevated", "--bg-elevated"],
  ["--bg-hover", "--bg-hover"],
  ["--code-surface", "--code-surface"],
  ["--muted-foreground", "--text-secondary"],
]) {
  const value = tokenValue(foundations, token);
  assert.ok(
    designLanguage.includes(`\`${value}\``),
    `doc quotes ${docAlias} as a stale value — foundations.css now defines ${token}: ${value}`,
  );
}

const accentDark = tokenValue(foundations, "--accent-presence");
const accentLight = lightTokenValue(foundations, "--accent-presence");
assert.ok(
  designLanguage.toLowerCase().includes(accentDark.toLowerCase()),
  `doc states the dark accent hex (${accentDark})`,
);
assert.ok(
  designLanguage.toLowerCase().includes(accentLight.toLowerCase()),
  `doc states the light accent hex (${accentLight})`,
);

const mutedPct = (css) => {
  const m = tokenValue(css, "--text-muted").match(/(\d+)%/);
  assert.ok(m, "--text-muted is a percentage mix");
  return m[1];
};
assert.ok(
  designLanguage.includes(`${mutedPct(foundations)}%, transparent`),
  `doc states the dark --text-muted mix (${mutedPct(foundations)}%)`,
);
const lightSlice = foundations.slice(foundations.indexOf(':root[data-mode="light"]'));
assert.ok(
  designLanguage.includes(`${mutedPct(lightSlice)}% light`),
  `doc states the light --text-muted mix (${mutedPct(lightSlice)}%)`,
);

const strongPct = (css) => {
  const m = tokenValue(css, "--border-strong").match(/(\d+)%/);
  assert.ok(m, "--border-strong is a percentage mix");
  return m[1];
};
assert.ok(
  designLanguage.includes(`${strongPct(foundations)}% dark / ${strongPct(lightSlice)}% light`),
  `doc states the --border-strong mixes (${strongPct(foundations)}/${strongPct(lightSlice)})`,
);

// 5. Icon-count claim stays within 15% of the real ICON_NAMES roster, and
//    every ph:* icon name the doc cites must exist in that roster.
const iconSource = readFileSync(new URL("src/lib/icon.tsx", repoRoot), "utf8");
const iconBlock = iconSource.match(/ICON_NAMES = \[([\s\S]*?)\] as const/);
assert.ok(iconBlock, "icon.tsx declares ICON_NAMES");
const iconNames = new Set(
  (iconBlock[1].match(/"ph:[a-z0-9-]+"/g) ?? []).map((name) => name.slice(1, -1)),
);
const iconCount = iconNames.size;
const iconClaim = designLanguage.match(/\(~(\d+) icons\)/);
assert.ok(iconClaim, "doc §5 states an approximate icon count");
assert.ok(
  Math.abs(Number(iconClaim[1]) - iconCount) / iconCount <= 0.15,
  `doc §5 claims ~${iconClaim[1]} icons but ICON_NAMES has ${iconCount} — refresh the claim`,
);
for (const cited of designLanguage.match(/`ph:[a-z0-9-]+`/g) ?? []) {
  const name = cited.slice(1, -1);
  assert.ok(
    iconNames.has(name),
    `doc cites \`${name}\` but ICON_NAMES has no such icon — use a shipped name`,
  );
}

// 6. Agent entry points keep pointing at the design system.
assert.match(
  agentsNotes,
  /^## Design System \(any UI work\)$/m,
  "AGENTS.md keeps the design-system section",
);
assert.ok(
  agentsNotes.includes("docs/coven-design-language.md"),
  "AGENTS.md links the design-language contract",
);
assert.ok(
  agentsNotes.includes("src/lib/design-token-drift.test.ts"),
  "AGENTS.md names the drift-ratchet gate",
);

// ── scanner rule pins ──────────────────────────────────────────────────────
// Each active rule gets a positive and negative fixture. These assertions
// prove the policy can reject drift without treating syntax or technical
// diagnostics as user-facing copy.

const tsxFindings = scanSource({
  path: "src/components/example.tsx",
  source: [
    'const spread = { title: "History", ...shared };',
    '<input placeholder="Search tasks..." />',
    '<EmptyState subtitle="Loading saved sketches..." />',
    '<span>Waiting for Sage...</span>',
    '<button>Submit</button>',
    'return <select value={value}>',
  ].join("\n"),
});
assert.deepEqual(
  tsxFindings.map((finding) => finding.rule),
  [
    "components/no-native-select",
    "copy/no-ascii-ellipsis",
    "copy/no-ascii-ellipsis",
    "copy/no-ascii-ellipsis",
    "copy/no-generic-submit",
  ],
  "scanner finds every seeded React rule without treating spread syntax as copy",
);

const multilineTsxFindings = scanSource({
  path: "src/components/multiline.tsx",
  source: [
    "return (",
    "  <section>",
    "    <button>",
    '      {"Submit"}',
    "    </button>",
    "    <select",
    "      value={value}",
    "    />",
    '    <div>{saving ? "Saving..." : "Save"}</div>',
    '    <>{busy && "Still saving..."}</>',
    '    <span>{`Waiting ${name}...`}</span>',
    '    <>{`Status ${busy ? "Loading..." : "Idle"}`}</>',
    '    <>{(busy && "Loading...") || fallback}</>',
    '    <>{"Loading..." ?? fallback}</>',
    '    <div title="Run">{debug && console.log("Waiting...")}</div>',
    "  </section>",
    ");",
  ].join("\n"),
});
assert.deepEqual(
  multilineTsxFindings.map((finding) => finding.rule),
  [
    "components/no-native-select",
    "copy/no-ascii-ellipsis",
    "copy/no-ascii-ellipsis",
    "copy/no-ascii-ellipsis",
    "copy/no-ascii-ellipsis",
    "copy/no-ascii-ellipsis",
    "copy/no-ascii-ellipsis",
    "copy/no-generic-submit",
  ],
  "scanner follows rendered TSX across lines without flagging technical literals",
);
assert.match(
  multilineTsxFindings[0]?.excerpt ?? "",
  /^<select value=\{value\} \/>$/,
  "native-select excerpts include the normalized opening element",
);

const swiftFindings = scanSource({
  path: "apps/ios/CovenCave/CovenCave/Views/Example.swift",
  source: [
    'Button("Submit") { save() }',
    'Text("Loading tasks...")',
    'Button("Save") { logger.debug("Waiting...") }',
  ].join("\n"),
});
assert.deepEqual(
  swiftFindings.map((finding) => finding.rule),
  ["copy/no-ascii-ellipsis", "copy/no-generic-submit"],
  "scanner applies equivalent copy rules to SwiftUI literals",
);

const rustFindings = scanSource({
  path: "src-tauri/src/example.rs",
  source: [
    'window.set_title("Loading tasks...");',
    'window.set_title(title); println!("Waiting...");',
    'println!("Loading tasks...");',
    'tracing::error!("Failed to display alert...");',
  ].join("\n"),
});
assert.deepEqual(
  rustFindings.map((finding) => finding.rule),
  ["copy/no-ascii-ellipsis"],
  "scanner checks UI-bound Rust copy but ignores log-only diagnostics",
);

assert.deepEqual(
  ACTIVE_RULES.map((rule) => rule.id),
  [
    "components/no-native-select",
    "components/no-private-ui-import",
    "components/no-native-adapter-control",
    "components/no-native-room-text-field",
    "components/no-native-board-field",
    "components/no-native-migrated-control",
    "components/no-native-file-picker",
    "components/no-native-search",
    "components/no-native-range",
    "components/no-native-switch",
    "copy/no-ascii-ellipsis",
    "copy/no-generic-submit",
  ],
  "Active rules have a deterministic order",
);

for (const path of ["src/components/github-card/review-section.tsx", "src/components/role-surfaces/x-comms/dispatch-card.tsx"]) {
  assert.deepEqual(scanSource({ path, source: "const Trigger = () => <button aria-expanded={open} />" }).map(item => item.rule), ["components/no-native-adapter-control"]);
}
assert.deepEqual(
  scanSource({ path: "src/components/ui/button.tsx", source: 'import Button from "@opencoven/ui/dist/button"; export const Duplicate = () => <button />' }).map(item => item.rule),
  ["components/no-native-adapter-control", "components/no-private-ui-import"],
);
for (const component of ["marketplace-card", "skill-explore-card", "marketplace-entry-button"]) {
  const path = `src/components/marketplace/${component}.tsx`;
  assert.deepEqual(scanSource({ path, source: "const Control = () => <button />" }).map(item => item.rule), ["components/no-native-adapter-control"]);
  assert.deepEqual(scanSource({ path, source: "const Control = () => <Button />" }), []);
}
assert.deepEqual(
  scanSource({ path: "src/components/example.tsx", source: 'const Setting = () => <button role={"switch"} aria-checked={false} />' }).map(item => item.rule),
  ["components/no-native-switch"],
);
assert.deepEqual(scanSource({ path: "src/components/example.tsx", source: 'const Setting = () => <Switch checked={true} />' }), []);
for (const [file, hostControl] of [
  ["code-terminal-workspace", '<button role="option" aria-selected={selected} />'],
  ["code-terminal-drawer", '<button aria-expanded={open} aria-controls={drawerId} />'],
]) {
  const path = `src/components/${file}.tsx`;
  assert.deepEqual(scanSource({ path, source: "const Control = () => <button>Split</button>" }).map(finding => finding.rule), ["components/no-native-migrated-control"]);
  assert.deepEqual(scanSource({ path, source: `const Host = () => ${hostControl}` }), []);
}

for (const type of ['"range"', '{compact ? "range" : "number"}']) {
  assert.deepEqual(scanSource({ path: "src/components/example.tsx", source: `const Field = () => <input type=${type} />` }).map(item => item.rule), ["components/no-native-range"]);
}

for (const type of ['"search"', '{"search"}']) {
  assert.deepEqual(scanSource({ path: "src/components/example.tsx", source: `const Field = () => <input type=${type} />` }).map(item => item.rule), ["components/no-native-search"]);
}
assert.deepEqual(scanSource({ path: "src/components/example.tsx", source: 'const Field = () => <Input type="search" />' }), []);
for (const [path, native, shared] of [
  ["src/components/chat-broadcast-composer.tsx", '<button aria-label="Cancel broadcast" />', '<DialogBackdrop aria-label="Cancel broadcast" />'],
  ["src/components/chat-threads-sheet.tsx", '<button className="absolute inset-0" />', "<DialogBackdrop />"],
  ["src/components/workspace-rail-sheet.tsx", '<button aria-label="Close code rail" />', '<button aria-label="Open file" />'],
  ["src/components/role-surfaces/chart-room-step-sheet.tsx", '<button className="cr-modal__scrim" />', "<DialogBackdrop />"],
  ["src/components/role-surfaces/navigator-surface.tsx", '<button aria-label="Close project stats" />', "<DialogBackdrop />"],
  ["src/components/chat-reasoning-disclosure.tsx", "<details />", "<Disclosure />"],
  ["src/components/chat-view.tsx", '<details className="cave-tool-group cave-work-line" />', '<details className="cave-mobile-context" />'],
  ["src/components/composer-host-chip.tsx", '<input type="text" />', "<Input />"],
  ["src/components/settings-github.tsx", '<input type="checkbox" />', "<Checkbox />"],
  ["src/components/code-new-session.tsx", '<input type="checkbox" />', "<Checkbox />"],
  ["src/components/vault-panel.tsx", '<input type="checkbox" />', "<Checkbox />"],
  ["src/components/settings-shell.tsx", '<input type="checkbox" />', "<Checkbox />"],
  ["src/components/thread-signals-section.tsx", '<input type="checkbox" />', "<Checkbox />"],
  ["src/components/grimoire-graph-view.tsx", '<input type="checkbox" />', "<Checkbox />"],
  ["src/components/first-use-guide.tsx", '<input type="checkbox" />', "<Checkbox />"],
  ["src/components/settings-device-access.tsx", '<input type="checkbox" />', "<Checkbox />"],
  ["src/components/projects-view.tsx", '<input type="checkbox" />', "<Checkbox />"],
  ["src/components/ui/beautiful/RecordsTable.tsx", '<input type="checkbox" />', "<Checkbox />"],
  ["src/components/github-subscriptions-modal.tsx", '<input type="checkbox" />', "<Switch />"],
  ["src/components/github-subscriptions-modal.tsx", "<input />", "<Input />"],
  ["src/components/auto-mode-feedback-modal.tsx", "<textarea />", "<Textarea />"],
  ["src/components/auto-mode-feedback-modal.tsx", '<button role="radio" />', "<SegmentedRadioGroup />"],
  ["src/components/auto-mode-feedback-modal.tsx", "<button aria-pressed={on} />", "<Button aria-pressed={on} />"],
  ["src/components/first-use-guide.tsx", '<input type="radio" />', "<SegmentedRadioGroup />"],
  ["src/components/first-use-guide.tsx", "<button />", "<Button />"],
  ["src/components/first-use-guide.tsx", "<textarea />", "<Textarea />"],
  ["src/components/marketplace/knowledge-pack-seed-modal.tsx", '<input type="checkbox" />', "<Checkbox />"],
  ["src/components/marketplace/knowledge-pack-seed-modal.tsx", '<input type="radio" />', "<SegmentedRadioGroup />"],
  ["src/components/marketplace/knowledge-pack-seed-modal.tsx", '<button role="radio" />', "<SegmentedRadioGroup />"],
  ["src/components/marketplace/knowledge-pack-seed-modal.tsx", "<input />", "<Input />"],
  ["src/components/composer-options-menu.tsx", '<button role="radio" />', "<SegmentedRadioGroup />"],
  ["src/components/role-surfaces/x-comms/segmented.tsx", '<button role="radio" />', "<SegmentedRadioGroup />"],
  ["src/components/quick-chat-controls.tsx", "<textarea />", "<Textarea />"],
  ["src/components/weave-map.tsx", "<button aria-pressed={active} />", "<SegmentedControl />"],
  ["src/components/weave-rail.tsx", "<button aria-pressed={active} />", "<SegmentedControl />"],
  ["src/components/role-surfaces/chart-room-chain.tsx", "<button aria-pressed={selected} />", "<SegmentedControl />"],
  ["src/components/role-surfaces/navigator-surface.tsx", "<button aria-pressed={active} />", "<CovenButton aria-pressed={active} />"],
]) {
  assert.deepEqual(scanSource({ path, source: "const Control = () => " + native }).map(item => item.rule), ["components/no-native-migrated-control"]);
  assert.deepEqual(scanSource({ path, source: "const Control = () => " + shared }), []);
}
const boardPath = "src/components/board-inspector.tsx";
for (const control of ["<textarea />", '<input type="date" />', "<input />"]) {
  assert.deepEqual(scanSource({ path: boardPath, source: "const Field = () => " + control }).map(item => item.rule), ["components/no-native-board-field"]);
}
for (const control of ['<input ref={fileInputRef} type="file" hidden />', '<CovenInput type="date" />']) {
  assert.deepEqual(scanSource({ path: boardPath, source: "const Field = () => " + control }), []);
}
const backingFileInput = '<input ref={fileInputRef} type="file" hidden />';
const fileFindings = (path, source) => scanSource({path, source: "const Picker = () => <>" + source + "</>"}).map(entry => entry.rule);
assert.deepEqual(fileFindings("src/components/home-composer.tsx", backingFileInput), []);
assert.deepEqual(fileFindings("src/components/home-composer.tsx", backingFileInput.repeat(2)), ["components/no-native-file-picker"]);
assert.deepEqual(fileFindings("src/components/home-composer.tsx", backingFileInput.replace(" hidden", "")), ["components/no-native-file-picker"]);
assert.deepEqual(fileFindings("src/components/example.tsx", backingFileInput), ["components/no-native-file-picker"]);

for (const surface of ["canvas-editor", "chat-settings-view", "familiar-studio-brain-tab", "github-view", "group-chat-view", "settings-shell", "stitch-intake", "vault-panel", "voice-provider-settings"]) {
  const path = `src/components/${surface}.tsx`;
  for (const field of ['<input />', '<input type="number" />', '<input type={visible ? "text" : "password"} />']) {
    assert.deepEqual(fileFindings(path, field), ["components/no-native-migrated-control"]);
  }
  assert.deepEqual(fileFindings(path, '<Input /><textarea /><input type="color" />'), []);
}

assert.deepEqual(fileFindings("src/components/chat-find-band.tsx", "<button /><input />"), [
  "components/no-native-migrated-control", "components/no-native-migrated-control",
]);

const roomPath = "src/components/role-surfaces/example.tsx";
for (const control of ["<input />", '<input type={"email"} />', "<textarea />"]) {
  assert.deepEqual(scanSource({ path: roomPath, source: "export const Field = () => " + control }).map(item => item.rule), ["components/no-native-room-text-field"]);
}
assert.deepEqual(scanSource({ path: roomPath, source: 'const Picker = () => <input type="file" />' }).map(finding => finding.rule), ["components/no-native-file-picker"]);
for (const source of [
  'export { X } from "@opencoven/ui/internal";',
  'const missing = import("@opencoven/ui/components/ui/missing-component");',
  'const privateModule = require("@opencoven/ui/src/index");',
]) {
  assert.deepEqual(scanSource({ path: "src/components/example.tsx", source }).map(item => item.rule), ["components/no-private-ui-import"]);
}
assert.deepEqual(scanSource({
  path: "src/components/example.tsx",
  source: 'import { Button } from "@opencoven/ui/components/ui/button";',
}), []);
const finding = {
  rule: "copy/no-ascii-ellipsis",
  path: "src/components/example.tsx",
  excerpt: '<input placeholder="Search tasks..." />',
};
assert.equal(compareFindings([finding], [finding], []).ok, true, "exact baseline is clean");
assert.equal(compareFindings([finding], [], []).newFindings.length, 1, "new debt fails");
assert.equal(
  compareFindings([], [finding], []).resolvedBaseline.length,
  1,
  "stale baseline debt fails",
);
assert.equal(
  compareFindings(
    [finding],
    [],
    [{ ...finding, reason: "Browser-owned syntax example." }],
  ).ok,
  true,
  "reasoned semantic exception suppresses a live finding",
);
assert.equal(
  compareFindings(
    [],
    [],
    [{ ...finding, reason: "Browser-owned syntax example." }],
  ).staleExceptions.length,
  1,
  "stale exceptions fail",
);
assert.equal(
  compareFindings([finding], [], [{ ...finding, reason: "" }]).invalidExceptions.length,
  1,
  "exceptions require reasons",
);
assert.throws(
  () => scanRepository("/definitely-not-a-coven-repository"),
  /ENOENT|source root is not a directory/,
  "missing live roots fail closed",
);

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const baseline = readBaseline(
  path.join(repositoryRoot, "scripts/ui-consistency-baseline.json"),
);
const repositoryResult = compareFindings(
  scanRepository(repositoryRoot),
  baseline.findings,
  SEMANTIC_EXCEPTIONS,
);
assert.equal(
  repositoryResult.ok,
  true,
  JSON.stringify(
    {
      newFindings: repositoryResult.newFindings,
      resolvedBaseline: repositoryResult.resolvedBaseline,
      staleExceptions: repositoryResult.staleExceptions,
      invalidExceptions: repositoryResult.invalidExceptions,
      invalidBaselineFindings: repositoryResult.invalidBaselineFindings,
      duplicateBaselineKeys: repositoryResult.duplicateBaselineKeys,
      duplicateExceptionKeys: repositoryResult.duplicateExceptionKeys,
      outOfOrderBaseline: repositoryResult.outOfOrderBaseline,
    },
    null,
    2,
  ),
);

console.log(
  `ui-consistency.test.mjs: contract, scanner, and baseline ok (${paletteCount} palettes, ${iconCount} icons)`,
);
