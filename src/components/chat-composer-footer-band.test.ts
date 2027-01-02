// @ts-nocheck
// Source pins for the message box's controls: one row on desktop (#7312), with
// the project and model in one button (ComposerContextMenu), and a footer band
// that appears for linked work and on phones. The write surface stays minimal:
// textarea, then tools, project and model, voice and send.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (relativePath: string) =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");

const source = [
  read("./chat-view.tsx"),
  read("./chat-view/chat-composer-dock.tsx"),
  read("./chat-view/chat-header.tsx"),
].join("\n");
const metaLineSource = read("./chat-view/chat-view-meta-line.tsx");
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

// #5954 E-b2: one Tools menu, placed by width. From tablet width (≥768px) it
// sits in the action cluster where the context meter sat; phones keep the
// floating tab and its rest-state geometry unchanged.
const actionsMenuMatch = source.match(/const composerActionsMenu = \(\s*<ComposerActionsMenu[\s\S]*?\n  \);/);
assert.ok(actionsMenuMatch, "the Tools menu is built once");
const actionsMenu = actionsMenuMatch[0];
assert.match(actionsMenu, /triggerVariant="tools"/, "the grouped actions cascade is the Tools control");
assert.match(edgeActions, /\{composerOnEdge \? composerActionsMenu : null\}/, "phones keep the floating Tools tab");
assert.match(
  controlRow,
  /<div className="cave-composer-control-row">\s*<div className="cave-composer-utility-row">\s*\{composerOnEdge \? \(\s*<ComposerContextMeter[\s\S]*?\/>\s*\) : composerActionsMenu\}/,
  "desktop puts Tools in the action cluster, where the meter was",
);
assert.match(
  controlRow,
  /<ComposerContextMeter[\s\S]*?<div className="cave-composer-submit-row">[\s\S]*?<EnhanceControl[\s\S]*?aria-label="Voice call"[\s\S]*?aria-label=\{planSelected \? "Draft plan" : "Send message"\}/,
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
assert.match(controlRow, /\{!composerOnEdge && !offlineReadOnly \? chatContextControls : null\}/, "desktop has the project and model button in its one row (#7312)");
assert.doesNotMatch(controlRow, /<ComposerOptionsMenu/, "the composer actions should no longer expose the legacy options menu");
assert.doesNotMatch(source, /<ComposerLinkedWorkActions\b/, "ChatView should not mount the menu-row linked-work actions directly — the band uses the chip strip");

// Desktop's context meter sits beside Send.
assert.match(
  controlRow,
  /className="cave-composer-submit-row">\s*\{!composerOnEdge && !offlineReadOnly \? \(\s*<ComposerContextMeter[\s\S]*?\{!showFooterBand \? linkedContextRow : null\}/,
  "desktop's context meter and Create task lead the send side of the row",
);
// The edge tabs are phone geometry: a narrow desktop window or a tablet
// (768–1023px) has room for the desktop action row and gets it.
assert.match(source, /const composerOnEdge = useIsPhone\(\);/, "only phone widths float Tools and the mode tabs on the panel edge");
assert.match(
  readFileSync(new URL("../lib/use-viewport.ts", import.meta.url), "utf8"),
  /const PHONE_QUERY = "\(max-width: 767px\)";[\s\S]*export function useIsPhone\(\): boolean \{\s*return useMediaQuery\(PHONE_QUERY\);/,
  "the phone hook matches the phone-only CSS breakpoint",
);
assert.match(css, /\.cave-composer-edge-actions:empty \{\s*display: none;/, "an empty edge row takes no space");
assert.match(
  css,
  /@media \(min-width: 768px\) \{\s*\.cave-chat-linear \.cave-composer-dock:not\(:has\(\.cave-composer-edge-actions:not\(:empty\)\)\) \{\s*padding-top: var\(--space-3\);/,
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
  /const chatContextControls = \([\s\S]*?<ComposerContextMenu[\s\S]*?runtime=\{modelHarness\}[\s\S]*?modelValue=\{composerModelValue\}[\s\S]*?onPickRuntime=\{handleSelectRuntime\}[\s\S]*?onPickModel=\{handleSelectModel\}/,
  "chatContextControls is constructed once as ComposerContextMenu with preserved runtime/model picker props",
);
// Phones keep the button on the line below the message, for new AND active
// chats (cave-zfmqm). Read-only offline transcripts are the one exclusion.
assert.match(
  source,
  /\{showFooterBand \? \(\s*<div className="cave-composer-footer-band">\s*\{composerOnEdge && !offlineReadOnly \? chatContextControls : null\}\s*\{linkedContextRow\}/,
  "the band holds the phone's button, plus linked work",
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
  /<ComposerContextMenu\s*\n\s*projects=\{projects\}\s*allowNoProject=\{false\}\s*projectValue=\{resolvedProjectId\}\s*\n\s*onProjectChange=\{setProjectIdDraft\}/,
  "the chips show the resolved authorized project selection and write the draft",
);
assert.match(
  source,
  /<ComposerContextMenu[\s\S]{0,260}\ballowNoProject=\{false\}/,
  "the fresh draft picker only offers registered projects",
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
  /<ComposerContextMenu[\s\S]*?popoverPlacement=\{composerPopoverPlacement\}[\s\S]*?\/>/,
  "the project and model button receives the new-session placement",
);
assert.match(
  source,
  /const composerAutocompletePosition = inlineComposer \? "top-full mt-2" : "bottom-full mb-2";[\s\S]*?cave-composer-popover absolute left-0 right-0 \$\{composerAutocompletePosition\}/,
  "inline slash and mention suggestions open below the composer too",
);
assert.doesNotMatch(
  source,
  /<ProjectPicker\b|<ComposerRuntimeChip|<ComposerGitChip|<ComposerContextPill\b/,
  "the legacy picker cluster and combined pill stay gone",
);

// ── One menu, and each row opens its own picker on the button (#7312) ───────
assert.match(pill, /<Popover\s*\n\s*open=\{view === "menu"\}[\s\S]*?anchorRef=\{buttonRef\}[\s\S]*?<PopoverBody role="menu" ariaLabel="Project and model"/, "the button opens one labelled menu");
assert.match(pill, /open=\{view === "branch" \|\| view === "worktree"\}[\s\S]*?ariaLabel=\{view === "worktree" \? "Worktree actions" : undefined\}/, "worktree actions keep their own name");
assert.match(pill, /context\.hasGit && context\.worktree \? \([\s\S]*?context\.hasGit \? \(/, "the git rows go away for git-less chats");
assert.match(
  pill,
  /<GitBranchMenuPopover[\s\S]*?\{\.\.\.branchPopoverExtras\(context\)\}/,
  "the branch menu carries the PR + Git-changes rows (hub parity)",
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
  metaLineSource,
  /className=\{`cave-chat-meta-line[^`]*`\}[^>]*aria-live/,
  "the meta-line row is not an aria-live region, so inline controls are not announced",
);
assert.match(
  metaLineSource,
  /className="cave-chat-meta-line__meta(?: [^"]*)?"[^>]*aria-live="polite"/,
  "the live region is the meta text span",
);

// ── Band chrome: attached underside strip, one tone deeper ──────────────────
assert.match(
  css,
  /\.cave-composer-footer-band \{[\s\S]*?border-top: 1px solid var\(--border-hairline\);[\s\S]*?background: color-mix\(in oklch, var\(--bg-base\) 62%, transparent\);/,
  "the band is the darker hairline-topped strip clipped into the panel's bottom corners",
);

// ── The button: names shorten, the access level never does ─────────────────
const contextCss = read("../styles/composer-context-controls.css");
assert.match(contextCss, /\.cave-context-button__project,\s*\.cave-context-button__model \{[\s\S]*?text-overflow: ellipsis;/);
assert.match(contextCss, /\.cave-context-button__access \{ flex: none;/);
assert.match(pill, /import \{ Button \} from "@opencoven\/ui\/components\/ui\/button";/);
assert.doesNotMatch(pill, /<button\b/, "context controls use the shared button for popup semantics, focus and states");
assert.doesNotMatch(contextCss, /\.cave-context-button(?::hover|:disabled|\[aria-expanded)/, "the button inherits the package's states");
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
// #6927 item 14: Latest centres on the column (the column is centred in the
// scroller), so it clears the right-aligned Show/Hide controls on tool blocks.
assert.match(
  ruleBody(transcriptCss, ".cave-new-response-content"),
  /margin-inline:\s*auto;/,
  "Latest centres on the reading column",
);
assert.doesNotMatch(
  transcriptCss,
  /\.cave-new-response-content\s*\{[^}]*margin-(?:left|right)\s*:/,
  "no rule pushes Latest back to one edge of the column",
);
assert.doesNotMatch(
  transcriptCss,
  /\.cave-chat-linear \.cave-chat-thread \.cave-md > :is\(p, ul, ol, blockquote\)\s*\{[^}]*max-width/,
  "prose fills the column under the default Full reading width; the narrower presets cap .cave-md",
);
// ── Footer action family and send ────────────────────────────────────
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
  transcriptCss,
  /\.cave-chat-linear \.cave-composer-footer-action,[\s\S]*?\.cave-chat-linear \.cave-composer-plus \{[\s\S]*?width:\s*var\(--space-8\);[\s\S]*?height:\s*var\(--space-8\);/,
  "in-chat Call and Add controls should use the reference-sized 32px token",
);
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
  /@media \(max-width: 767px\)[\s\S]*?\.cave-chat-linear \.cave-composer-footer-action,[\s\S]*?\.cave-chat-linear \.cave-composer-plus \{[\s\S]*?width:\s*var\(--touch-target\);[\s\S]*?height:\s*var\(--touch-target\);/,
  "chat-specific action sizing should restore mobile touch targets",
);

// ── Adaptive context overflow + header containment + mobile touch targets ────
assert.match(
  contextCss,
  /\.cave-context-button__project,\n\.cave-context-button__model \{\n  min-width: 0;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;/,
  "the project and model shorten on one line instead of wrapping",
);
assert.match(
  contextCss,
  /\.cave-composer-footer-band \.cave-context-button:focus-visible \{ outline-offset: var\(--ring-offset-inset\); \}/,
  "the phone's band clips, so the button's focus ring sits inside it",
);

console.log("chat-composer-footer-band.test.ts: ok");
