// @ts-nocheck
// Source pins for the chat composer's context grammar after the 2026-07-22
// split (cave-g21f) and the adaptive-placement refactor: context chips
// (ComposerContextChips — project · worktree · branch · model) are constructed once as
// chatContextControls and placed adaptively: footer-band cluster for new chats
// (inlineComposer), session-header div for active chats (!inlineComposer).
// The linked-work strip always lives in the footer band regardless of
// placement. The grouped ComposerActionsMenu keeps its four groups. The write
// surface stays minimal: textarea, then attach · voice · grouped menu · send.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (relativePath: string) =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");

const source = read("./chat-view.tsx");
const pill = read("./composer-context-pill.tsx");
const activityCss = read("../styles/cave-chat/activity.css");
const transcriptCss = read("../styles/cave-chat/transcript.css");
const css = [
  "../styles/cave-composer.css",
  "../styles/cave-chat.css",
  "../styles/cave-chat/activity.css",
  "../styles/cave-chat/transcript.css",
]
  .map((sheet) => read(sheet))
  .join("\n");

// ── Composer controls: edge Tools · voice · live context · enhance · send ───
const edgeActionsMatch = source.match(
  /<div className="cave-composer-edge-actions">[\s\S]*?<\/div>\s*<ComposerAttachmentFeedback[\s\S]*?\/>\s*\{attachments\.length > 0/,
);
assert.ok(edgeActionsMatch, "expected the composer edge-actions row in ChatView");
const edgeActions = edgeActionsMatch[0];

const controlRowMatch = source.match(
  /<div className="cave-composer-control-row">[\s\S]*?<div className="cave-composer-submit-row">[\s\S]*?<\/div>\s*<\/div>/,
);
assert.ok(controlRowMatch, "expected the composer control row in ChatView");

const controlRow = controlRowMatch[0];

// #5954 E-b2: one Tools menu, placed by width. Desktop (≥1024px) puts it in
// the action cluster where the context meter sat; narrower layouts keep the
// floating tab and its phone rest-state geometry unchanged.
const actionsMenuMatch = source.match(/const composerActionsMenu = \(\s*<ComposerActionsMenu[\s\S]*?\n  \);/);
assert.ok(actionsMenuMatch, "the Tools menu is built once");
const actionsMenu = actionsMenuMatch[0];
assert.match(actionsMenu, /triggerVariant="tools"/, "the grouped actions cascade is the Tools control");
assert.match(edgeActions, /\{isMobile \? composerActionsMenu : null\}/, "narrow layouts keep the floating Tools tab");
assert.match(
  controlRow,
  /<div className="cave-composer-control-row">\s*\{isMobile \? \(\s*<ComposerContextMeter[\s\S]*?\/>\s*\) : composerActionsMenu\}/,
  "desktop puts Tools in the action cluster, where the meter was",
);
assert.match(
  controlRow,
  /<ComposerContextMeter[\s\S]*?<div className="cave-composer-submit-row">[\s\S]*?<EnhanceControl[\s\S]*?aria-label="Voice call"[\s\S]*?aria-label="Send message"/,
  "the control row should keep truthful context, Enhance, Voice, and Send in order",
);
assert.doesNotMatch(controlRow, /cave-composer-mode-switch/, "access mode belongs in the grouped Response options menu");
assert.match(
  actionsMenu,
  /<ComposerActionsMenu\s*\n\s*attach=\{\{\s*\n\s*onSelect: \(\) => fileInputRef\.current\?\.click\(\)/,
  "attachment moved into the Tools menu ('Add files or photos') — no standalone attach button",
);
assert.doesNotMatch(
  controlRow,
  /aria-label="Attach images, videos, or files"/,
  "the standalone attach button is gone from the control row (it lives in the + menu now)",
);
assert.doesNotMatch(controlRow, /<ComposerPlusMenu/, "the composer actions should no longer expose the legacy plus menu");
assert.doesNotMatch(controlRow, /<ComposerContextChips/, "the context chips are placed adaptively (footer band for inlineComposer, session header for !inlineComposer) — never in the control row");
assert.doesNotMatch(controlRow, /<ComposerOptionsMenu/, "the composer actions should no longer expose the legacy options menu");
assert.doesNotMatch(source, /<ComposerLinkedWorkActions\b/, "ChatView should not mount the menu-row linked-work actions directly — the band uses the chip strip");

// Desktop's context meter rides the chips row (#5954 E-b2), so the empty
// composer loses the floating tab's reserved line.
assert.match(
  source,
  /className="cave-composer-footer-band__cluster">\s*\{chatContextControls\}\s*\{!isMobile \? \(\s*<ComposerContextMeter/,
  "desktop's context meter sits in the chips row",
);
assert.match(css, /\.cave-composer-edge-actions:empty \{\s*display: none;/, "an empty edge row takes no space");
assert.match(
  css,
  /@media \(min-width: 1024px\) \{\s*\.cave-chat-linear \.cave-composer-dock:not\(:has\(\.cave-composer-edge-actions:not\(:empty\)\)\) \{\s*padding-top: var\(--space-3\);/,
  "with nothing overhanging the panel, the dock drops the tab's headroom",
);

// ── The footer band is the panel's last section, after the control row ──────
assert.match(
  source,
  /className="cave-composer-control-row"[\s\S]*?className="cave-composer-footer-band"/,
  "the footer band renders after the composer controls, inside the panel",
);
// chatContextControls is constructed once with all runtime/model picker props preserved
assert.match(
  source,
  /const chatContextControls = \([\s\S]*?<ComposerContextChips[\s\S]*?runtime=\{modelHarness\}[\s\S]*?modelValue=\{composerModelValue\}[\s\S]*?onPickRuntime=\{handleSelectRuntime\}[\s\S]*?onPickModel=\{handleSelectModel\}/,
  "chatContextControls is constructed once as ComposerContextChips with preserved runtime/model picker props",
);
// The band carries the context cluster for new AND active chats (cave-zfmqm).
// It was gated on `inlineComposer`, with active chats getting the controls in
// the session header instead; the header is a title and its verbs now, so
// re-introducing that gate would strand an active chat with no way to change
// project or model. Read-only offline transcripts are the one exclusion —
// there is nothing to compose.
assert.match(
  source,
  /className="cave-composer-footer-band">[\s\S]*?\{!offlineReadOnly \? \([\s\S]*?<div className="cave-composer-footer-band__cluster">[\s\S]*?\{chatContextControls\}[\s\S]*?<\/div>[\s\S]*?\) : null\}[\s\S]*?\{linkedContextRow\}/,
  "the band mounts the context cluster for every composable chat, plus linked work",
);
assert.doesNotMatch(source, /<FollowUpCards|cave-chat-followups/, "the footer has no recommendation section");
// The session header carries NO context controls (cave-zfmqm) — neither the
// inline title-row copy nor the `.cave-chat-header-context` strip beneath it.
// Both are asserted absent so a half-removal, or a quiet reintroduction of the
// picker toolbar onto the title row, fails here.
assert.doesNotMatch(
  source,
  /contextControls=/,
  "the session header takes no context controls",
);
assert.doesNotMatch(
  source,
  /cave-chat-header-context">/,
  "and no below-title context strip survives",
)
assert.doesNotMatch(
  source.match(/<footer[\s\S]*?className="cave-composer-shell"/)?.[0] ?? "",
  /cave-chat-followups/,
  "latest assistant options no longer float above the composer shell",
);

// ── Split chips (cave-g21f): project · worktree · branch · model as separate controls ──
assert.match(
  source,
  /<ComposerContextChips\s*\n\s*projects=\{projects\}\s*allowNoProject=\{!sessionId\}\s*projectValue=\{resolvedProjectId\}\s*\n\s*onProjectChange=\{setProjectIdDraft\}/,
  "the chips show the resolved authorized project selection and write the draft",
);
assert.match(
  source,
  /<ComposerContextChips[\s\S]{0,260}\ballowNoProject=\{!sessionId\}/,
  "workspace selection is offered on a fresh draft",
);
assert.match(
  source,
  /createProject=\{createProject\}[\s\S]{0,600}?projectRoot=\{activeProjectRoot\}[\s\S]{0,120}?onOpenUrl=\{onOpenUrl\}/,
  "the chips fold in the add-project flow and the git/PR context (register + grant, branch, PR open)",
);
assert.match(
  source,
  /const composerPopoverPlacement = inlineComposer \? "bottom-start" : undefined;/,
  "brand-new inline composers prefer opening menus below while docked chats retain their existing placement",
);
assert.match(
  source,
  /<ComposerActionsMenu[\s\S]*?popoverPlacement: composerPopoverPlacement,[\s\S]*?\/>/,
  "the grouped actions receive the new-session placement",
);
assert.match(
  source,
  /<ComposerContextChips[\s\S]*?popoverPlacement=\{composerPopoverPlacement\}[\s\S]*?\/>/,
  "the individual context chips receive the new-session placement",
);
assert.match(
  source,
  /const composerAutocompletePosition = inlineComposer \? "top-full mt-2" : "bottom-full mb-2";[\s\S]*?cave-composer-popover absolute left-0 right-0 \$\{composerAutocompletePosition\}/,
  "inline slash and mention suggestions open below the composer too",
);
assert.doesNotMatch(
  source,
  /cave-composer-footer-band__context|<ProjectPicker\b|<ComposerRuntimeChip|<ComposerGitChip|<ComposerContextPill\b/,
  "neither the legacy picker cluster nor the combined pill render — the chips are the band's context grammar",
);

// ── Each chip opens its own picker; the hub popover is gone ─────────────────
// Project, runtime and model stay primary; git and tuning live in the disclosure.
assert.match(pill, /aria-label=\{`Project:[\s\S]*?aria-label=\{`Runtime:[\s\S]*?aria-label=\{`Selected model:[\s\S]*?aria-label="More composer options"/, "primary choices remain independently labelled (the model as the selection for the next message, #5954)");
assert.match(pill, /className="cave-context-controls__secondary" hidden=\{!optionsOpen\}[\s\S]*?aria-label=\{`Worktree:[\s\S]*?aria-label=\{`Branch:[\s\S]*?context\.controlChips\.map/, "secondary options retain independent pickers behind the disclosure");
assert.match(pill, /const worktreeRef = useRef/, "worktree has its own independent ref anchor");
assert.match(pill, /const branchRef = useRef/, "branch has its own independent ref anchor");
assert.match(pill, /name="ph:tree-structure"/, "the worktree chip uses the tree-structure icon");
assert.doesNotMatch(
  pill,
  /aria-label=\{`Branch:[\s\S]{0,200}?context\.worktree[\s\S]{0,50}?`\}/,
  "worktree is no longer folded into the branch chip's accessible name",
);
assert.match(
  pill,
  /<GitBranchMenuPopover\s*\n\s*open=\{menu === "worktree"\}[\s\S]*?anchorRef=\{worktreeRef\}[\s\S]*?<ComposerEnvironmentPopover\s*\n\s*open=\{menu === "branch"\}[\s\S]*?anchorRef=\{branchRef\}[\s\S]*?<GitBranchMenuPopover\s*\n\s*open=\{menu === "branch-list"\}[\s\S]*?anchorRef=\{branchRef\}/,
  "the worktree chip keeps its own GitBranchMenuPopover; the branch chip opens the Environment popover (#5958) whose Branch row chains into the branch list on the same anchor",
);
assert.match(
  pill,
  /open=\{menu === "worktree"\}[\s\S]*?ariaLabel="Worktree actions"[\s\S]*?menuLabel="Worktree actions"/,
  "the worktree chip opens a menu whose accessible labels match the trigger",
);
assert.match(
  pill,
  /ComposerContextView\s*=\s*\|?\s*null\s*\|[\s\S]*?"worktree"/,
  "ComposerContextView supports the worktree picker state",
);
assert.match(pill, /context\.hasGit \? \(/, "the branch chip elides for git-less composers (home, no-project chats)");
assert.doesNotMatch(
  pill,
  /"hub"|<PopoverLabel>|ComposerContextActionRows|splitControls/,
  "the combined pill's hub popover, action rows, and the splitControls flag are retired",
);
assert.match(
  pill,
  /<GitBranchMenuPopover[\s\S]*?\{\.\.\.branchPopoverExtras\(context\)\}/,
  "the branch chip's menu carries the PR + Git-changes rows (hub parity)",
);
assert.match(
  pill,
  /placement=\{context\.config\.popoverPlacement\}/,
  "runtime and branch pickers honor the caller's preferred vertical side",
);

// ── Header: MetaLine + adaptive context controls (never linkedContextRow) ───
const header = source.match(/<header className="cave-chat-linear-header[\s\S]*?<\/header>/)?.[0] ?? "";
assert.ok(header, "chat header is present");
assert.doesNotMatch(
  header,
  /linkedContextRow/,
  "the header never carries the linked-context strip (that always stays in the band)",
);
// Interactive controls must not be nested inside MetaLine's live region —
// the context div is placed *after* </MetaLine>, not inside it.
// The controls ride the title row inline now (cave-fh9so). The guard this
// assertion exists for is unchanged and stronger: they must not sit inside an
// aria-live region. The row is no longer one — the live region was narrowed to
// the meta text span that actually changes.
assert.doesNotMatch(
  source,
  /className=\{`cave-chat-meta-line[^`]*`\}[^>]*aria-live/,
  "the meta-line row is not an aria-live region, so inline controls are not announced",
);
assert.match(
  source,
  /className="cave-chat-meta-line__meta(?: [^"]*)?"[^>]*aria-live="polite"/,
  "the live region is the meta text span",
);

// ── Band chrome: attached underside strip, one tone deeper ──────────────────
assert.match(
  css,
  /\.cave-composer-footer-band \{[\s\S]*?border-top: 1px solid var\(--border-hairline\);[\s\S]*?background: color-mix\(in oklch, var\(--bg-base\) 62%, transparent\);/,
  "the band is the darker hairline-topped strip clipped into the panel's bottom corners",
);

// ── Chip chrome: shared quiet 28px chips in the composer sheet ──────────────
assert.match(
  css,
  /\.cave-composer-footer-band__cluster \{[\s\S]{0,200}?min-width: 0;[\s\S]{0,400}?flex: 1 1 0;/,
  "the band's chip cluster fills the row from a zero basis, so its chips scroll inside it instead of pushing the linked strip onto its own line (#6014)",
);
assert.match(
  css,
  /\.cave-context-chip \{[\s\S]{0,400}?height: 28px;[\s\S]{0,300}?border-radius: var\(--radius-control\);\s*\n\s*background: transparent;\s*\n\s*color: var\(--text-secondary\);\s*\n\s*font-size: var\(--text-sm\);/,
  "the context chips are the quiet 28px control-radius family, defined in the shared composer sheet",
);
assert.match(
  css,
  /\.cave-context-chip\[aria-expanded="true"\] \{[\s\S]{0,200}?--accent-presence/,
  "an open chip shows the accent open-state (pill parity)",
);
assert.doesNotMatch(css, /\.cave-context-pill/, "the combined pill's CSS is retired with it");

// ── The reading measure stays on content while the composer uses the full dock
assert.match(
  activityCss,
  /\.cave-chat-linear \{[\s\S]*--cave-chat-measure:\s*calc\(100% - 2 \* var\(--cave-chat-gutter\)\);/,
  "chat activity's reading column spans the pane",
);
assert.doesNotMatch(activityCss, /--cave-composer-measure/, "the retired narrow composer measure stays removed");
assert.match(
  activityCss,
  /\.cave-chat-linear \.cave-chat-thread \{[\s\S]*max-width:\s*var\(--cave-chat-measure\);/,
  "chat thread should cap itself with the shared measure token",
);
assert.doesNotMatch(transcriptCss, /\.cave-chat-followups/, "removed recommendation styles do not reserve footer height");
// ── One column frame (#5950) ─────────────────────────────────────────────
// The composer narrows to the reading column (decided in #5941, reversing the
// full-pane composer), and the chrome around the transcript lines up with the
// same column instead of the pane edges. Below the measure every band keeps
// today's padding, so narrow panes are unchanged.
const columnInset = "calc((100% - var(--cave-chat-measure)) / 2)";
const ruleBody = (sheet: string, selector: string) =>
  sheet.match(new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`))?.[1] ?? "";
const sessionChromeCss = read("../styles/cave-chat/session-chrome.css");
assert.match(
  ruleBody(transcriptCss, ".cave-chat-linear .cave-composer-shell"),
  /max-width:\s*var\(--cave-chat-measure\);/,
  "the composer caps at the reading column",
);
assert.doesNotMatch(activityCss, /composer[^.]*spans the pane/i, "no comment still claims a full-pane composer");
assert.ok(
  ruleBody(activityCss, ".cave-chat-linear-header").includes(`padding-inline: max(var(--space-4), ${columnInset});`),
  "the header's title and actions line up with the column",
);
assert.ok(
  ruleBody(sessionChromeCss, ".cave-chat-context-row").includes(`padding-inline: max(var(--space-4), ${columnInset});`),
  "the stats strip lines up with the column",
);
assert.ok(
  ruleBody(transcriptCss, ".cave-chat-linear .cave-new-response-content").includes(`margin-right: max(0px, ${columnInset});`),
  "Latest sits at the column's right edge",
);
assert.doesNotMatch(
  transcriptCss,
  /\.cave-chat-linear \.cave-chat-thread \.cave-md > :is\(p, ul, ol, blockquote\)\s*\{[^}]*max-width/,
  "prose fills the column under the default Full reading width; the narrower presets cap .cave-md",
);
assert.match(
  transcriptCss,
  /\.cave-followup-card__why-popover \{[\s\S]*width:\s*min\(/,
  "follow-up rationale should render in a bounded overlay instead of resizing the footer",
);

// ── Footer action family + circular send ────────────────────────────────────
assert.match(
  controlRow,
  /className="cave-composer-footer-action focus-ring"[\s\S]*?<Icon name="ph:microphone"/,
  "the direct Voice call button should keep the compact microphone action",
);
assert.match(
  css,
  /\.cave-composer-footer-action\s*\{[\s\S]*?width:\s*30px;[\s\S]*?height:\s*30px;/,
  "footer actions should use the 30px resting-control family",
);
assert.match(
  css,
  /\.cave-composer-send\s*\{[\s\S]*?width:\s*32px;[\s\S]*?height:\s*32px;[\s\S]*?border:\s*1px solid var\(--accent-presence\);[\s\S]*?border-radius:\s*var\(--radius-pill\);[\s\S]*?background:\s*transparent;/,
  "send should remain the circular 32px accent-outline button",
);
assert.match(
  transcriptCss,
  /\.cave-chat-linear \.cave-composer-footer-action,[\s\S]*?\.cave-chat-linear \.cave-composer-plus \{[\s\S]*?width:\s*var\(--space-8\);[\s\S]*?height:\s*var\(--space-8\);/,
  "in-chat Call and Add controls should use the reference-sized 32px token",
);
assert.match(
  transcriptCss,
  /\.cave-chat-linear \.cave-composer-send \{[\s\S]*?width:\s*var\(--space-8\);[\s\S]*?height:\s*var\(--space-8\);/,
  "in-chat Send should use the reference-sized 32px token",
);
assert.match(
  css,
  /\.cave-composer-send\[data-typing="true"\]\s*\{[\s\S]*?background:\s*color-mix\(in oklch, var\(--accent-presence\) 18%, transparent\);/,
  "typing should still add the accent tint fill to the send button",
);

// The busy/cancel circle paints its glyph ON the danger fill, so the only
// legible foreground is the on-danger token. `--danger-text` resolves to
// `var(--color-danger)` — red type meant for neutral surfaces — and painting
// the ✕ with it left a solid red square with no visible icon (cave-xrvns).
for (const [sheet, label] of [
  [css, "cave-composer.css"],
  [transcriptCss, "transcript.css"],
] as const) {
  const busy = sheet.match(/\.cave-composer-send--busy[^{]*\{[^}]*\}/g) ?? [];
  assert.ok(busy.length > 0, `${label} should style the busy send button`);
  for (const rule of busy) {
    assert.doesNotMatch(
      rule,
      /color:\s*var\(--danger-text\)/,
      `${label}: the busy glyph must not reuse --danger-text (same value as the danger fill)`,
    );
  }
  assert.ok(
    busy.some((rule) => /color:\s*var\(--color-danger-foreground\)/.test(rule)),
    `${label}: the busy glyph should use the on-danger foreground token`,
  );
}

// The "↵ send · ⇧↵ newline" typing hint is gone from the chat composer
// (2026-07-21): the tinted send button already signals sendability. The
// home composer dropped its hint in the same day's parity pass, so the
// shared CSS class is retired with its last consumer.
assert.doesNotMatch(
  source,
  /cave-composer-typing-hint/,
  "the enter-to-send typing hint no longer renders in the chat composer",
);
assert.doesNotMatch(
  css,
  /cave-composer-typing-hint/,
  "the typing-hint CSS is retired with its last consumer (the home composer)",
);

// ── Reveal + mobile behavior ─────────────────────────────────────────────────
assert.match(
  css,
  /\.cave-composer-footer-band:hover \.cave-chat-linked-context \.cave-chat-linked-chip--link-task/,
  "the bare link-a-task affordance reveals on band hover",
);
// On phones the linked-context cluster stays hidden (class-wide rule) — the
// header's MobileHeaderTask chip carries the affiliation there.
assert.match(
  css,
  /@media \(max-width: 767px\) \{[\s\S]*\.cave-chat-meta-line,\s*\.cave-chat-linked-context,\s*\.cave-chat-header-row > \.cave-chat-meta-line,\s*\.cave-chat-header-row > \.cave-chat-session-actions \{\s*display: none;/,
  "mobile hides the band's linked-context cluster in favor of MobileHeaderTask, and the title row's desktop identity and actions with it",
);
assert.match(
  css,
  /@media \(max-width: 767px\)[\s\S]*?\.cave-composer-footer-action,[\s\S]*?\.cave-composer-plus,[\s\S]*?\.cave-composer-send\s*\{[\s\S]*?width:\s*var\(--touch-target\);/,
  "footer actions, plus, and send should all grow to the mobile touch target",
);
assert.match(
  transcriptCss,
  /@media \(max-width: 767px\)[\s\S]*?\.cave-chat-linear \.cave-composer-footer-action,[\s\S]*?\.cave-chat-linear \.cave-composer-plus,[\s\S]*?\.cave-chat-linear \.cave-composer-send \{[\s\S]*?width:\s*var\(--touch-target\);[\s\S]*?height:\s*var\(--touch-target\);/,
  "chat-specific action sizing should restore mobile touch targets",
);
assert.match(
  css,
  /\.composer-options__choices\s*\{[\s\S]*?flex-wrap:\s*wrap/,
  "grouped choice panels wrap inside the popover rather than the composer footer",
);

// ── Adaptive context overflow + header containment + mobile touch targets ────
assert.match(
  css,
  /\.cave-context-controls \{[\s\S]*?display: flex;[\s\S]*?overflow-x: auto;[\s\S]*?white-space: nowrap;/,
  "shared context controls should remain one horizontally scrollable line",
);
assert.match(
  css,
  /\.cave-context-controls \{[^}]*padding-block: calc\(var\(--ring-offset\) \+ var\(--ring-width\)\);/,
  "context controls need padding-block so overflow-y clip preserves the full focus-ring outline",
);

console.log("chat-composer-footer-band.test.ts: ok");
