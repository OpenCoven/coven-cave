// @ts-nocheck
// Source pins for the composer runtime · model · control chips (cave-yq5l,
// split into separate Runtime / Model / Thinking / Speed chips in #5896): the
// chat composer always shows the active runtime's mark and the effective
// model as separately labelled chips, switching either is one click away, and
// the selected model's reported controls appear as their own chips only while
// the runtime reports them. These pin the contracts that make the chips
// honest: real switching (familiar-level /api/config, the only channel that
// rebinds a harness), an optimistic flip reconciled by a refetch,
// menuitemradio semantics in every popover, and capability-driven control
// chips that never invent a knob the send route could not deliver.
import { readChatViewSource } from "./chat-view/chat-view-source.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const chip = readFileSync(new URL("./composer-runtime-chip.tsx", import.meta.url), "utf8");
const logo = readFileSync(new URL("./runtime-logo.tsx", import.meta.url), "utf8");
const chatView = [
  readChatViewSource(),
  readFileSync(new URL("./chat-view/chat-header.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-composer-dock.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-overlays.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-send-controller.ts", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-recovery-actions.ts", import.meta.url), "utf8"),
].join("\n");
const workspace = readFileSync(new URL("./workspace.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../styles/composer-runtime-chip.css", import.meta.url), "utf8");
const contextPill = readFileSync(new URL("./composer-context-pill.tsx", import.meta.url), "utf8");
const actionsMenu = readFileSync(new URL("./composer-actions-menu.tsx", import.meta.url), "utf8");

// ── Split grammar (#5896): Runtime and Model are separate chips ─────────────
assert.match(
  contextPill,
  /aria-label=\{`Choose harness, current selection \$\{context\.runtimeName\}`\}/,
  "the runtime chip is a separately labelled control",
);
assert.match(
  contextPill,
  /Selected model: \$\{modelLabel\} — change model/,
  "the model chip is a separately labelled control",
);
// #5954: the composer shows the model SELECTED for the next message, which can
// differ from the model the last run reported (header identity, Last run).
assert.match(
  contextPill,
  /Selected for the next message: \$\{modelLabel\}/,
  "the model chip says it is the selection for the next message",
);
// Before model-state answers, a chat on its own saved runtime must not borrow
// the familiar's current one (cody rebound to Claude, chat still on Codex).
assert.match(
  chatView,
  /const modelHarness = canonicalHarnessId\(modelState\?\.harness \?\? session\?\.harness \?\? familiar\.harness \?\? "claude"\);/,
  "the composer runtime falls back to the session's harness before the familiar's",
);
// The phone header subtitle states the same runtime and model as the composer,
// not the familiar's config.
assert.match(
  chatView,
  /cave-mobile-header-familiar[\s\S]{0,900}?runtimeDisplayName\(modelHarness\)[\s\S]{0,200}?composerModelValue/,
  "the phone header reuses the composer's resolved runtime and model",
);
// One home per scope item: in Chat the composer owns project and model, so the
// status bar no longer repeats them.
assert.doesNotMatch(
  workspace,
  /model=\{statusModel\}/,
  "the status bar shows no model in Chat",
);
assert.match(
  workspace,
  /projectName=\{mode === "chat" \? null : statusProject\?\.name \?\? null\}/,
  "the status bar shows no project in Chat",
);
assert.match(
  contextPill,
  /<RuntimeLogo runtime=\{context\.config\.runtime\} size=\{13\} neutral=\{props\.neutralRuntimeIcon\} \/>/,
  "the runtime chip receives the actual runtime id for the shared RuntimeLogo",
);
assert.match(
  contextPill,
  /reportedModel \?\? .*"Harness default"/,
  "the model chip uses a compact runtime default label",
);
assert.match(
  contextPill,
  /const context = useComposerContextActions\(props\);[\s\S]*?<ComposerRuntimePopover[\s\S]*?anchorRef=\{modelMenuRequested \? modelMenuFromRef : runtimeRef\}[\s\S]*?<ComposerModelPopover[\s\S]*?anchorRef=\{modelMenuRequested \? modelMenuFromRef : modelRef\}[\s\S]*?onPickModel=\{context\.config\.onPickModel\}/,
  "each chip anchors its own popover from the same context controller",
);
// A runtime pick is not a complete switch until a model is chosen (cave-bfwk):
// the runtime menu closes and the model menu opens on the model chip.
assert.match(
  contextPill,
  /<ComposerRuntimePopover[\s\S]*?onPickRuntime=\{\(runtime\) => \{\s*\n\s*context\.config\.onPickRuntime\(runtime\);[\s\S]*?setMenu\("model"\);/,
  "a runtime pick from the chip chains into the Model menu",
);
assert.match(
  contextPill,
  /export function ComposerContextPickers[\s\S]*?<ComposerRuntimePopover[\s\S]*?onPickRuntime=\{\(runtime\) => \{\s*\n\s*context\.config\.onPickRuntime\(runtime\);[\s\S]*?onViewChange\("model"\);/,
  "a runtime pick from the Tools menu chains into the Model menu as well",
);
assert.match(
  actionsMenu,
  /label="Harness…"[\s\S]*?openContextPicker\("runtime"\)[\s\S]*?label="Model & tuning…"[\s\S]*?openContextPicker\("model"\)/,
  "the Tools menu reaches both pickers, each row marked as opening one (#6772)",
);

// ── Thinking and speed (#5896, #7104): one chip, capability-driven ──────────
assert.match(
  chip,
  /export function thinkingControl\([\s\S]*?capability\.family === "reasoning" && capability\.delivery !== "unsupported",\s*\n\s*\) \?\? null;/,
  "thinking comes only from the reported capability list, so a model without it shows none; other families stay under Tools → Response options",
);
assert.match(
  contextPill,
  /const speed = props\.speed \?\? null;[\s\S]*?const tuning = thinking\s*\n[\s\S]*?: speed\s*\n[\s\S]*?: null;/,
  "the chip shows when the model reports thinking, speed or both, and not otherwise",
);
assert.match(
  chip,
  /export function controlDeliveryNote[\s\S]*?case "runtime-cli":\s*\n\s*return "Applied by the runtime";[\s\S]*?case "prompt-only":\s*\n\s*return "Sent as prompt guidance";/,
  "each control chip says how its pick reaches the model, so guidance is never mistaken for a setting",
);
assert.match(
  contextPill,
  /name: `Thinking: \$\{controlValueLabel\(thinking, thinkingValue\)\}[^\n]*— change thinking\$\{speed \? " and speed" : ""\}`,\s*\n\s*title: `Thinking: [^\n]*\$\{controlDeliveryNote\(thinking\)\}/,
  "the chip is labelled with both values and names how thinking is delivered",
);
assert.match(
  contextPill,
  /<ComposerTuningPopover[\s\S]*?onThinkingChange=\{\(value\) => props\.onModelControlChange\?\.\("reasoning", value\)\}/,
  "a thinking pick writes the same typed modelControls the Tools sections and the send body use",
);
assert.match(
  chip,
  /export function ComposerTuningPopover[\s\S]*?<ThinkingLevelControl[\s\S]*?capability=\{thinking\}[\s\S]*?<ChatSpeedSwitch[\s\S]*?speed=\{speed\}/,
  "one panel holds the thinking slider, with the speed switch under it",
);
assert.match(
  chatView,
  /<ComposerContextChips[\s\S]*?modelCapabilities=\{modelCapabilities\}\s*\n\s*modelControls=\{modelControls\}\s*\n\s*onModelControlChange=\{handleModelControlChange\}/,
  "chat threads the live capability report and typed controls into the chips",
);
assert.match(
  chatView,
  /<ComposerContextChips[\s\S]*?speed=\{chatSpeed\.speed\}\s*\n\s*speedValue=\{chatSpeed\.value\}\s*\n\s*onSpeedChange=\{chatSpeed\.choose\}/,
  "chat gives the chip this chat's own speed",
);
assert.match(
  chatView,
  /const handleModelControlChange = useCallback\(\s*\n\s*\(family: ModelControlFamily, value: string \| null\) => \{\s*\n\s*setModelControls\(\(current\) => \{[\s\S]*?else delete next\[family\];/,
  "Auto removes the family from the typed controls instead of sending an empty value",
);
assert.match(
  chatView,
  /const handoffModelControls = cleanModelControlValues\(initialControls\?\.modelControls\);\s*\n\s*if \(Object\.keys\(handoffModelControls\)\.length > 0\) setModelControls\(handoffModelControls\);[\s\S]*?\? \{ modelControls: handoffModelControls \}/,
  "the opened chat seeds its chips from the handoff and sends the same picks on its first turn",
);

// ── Runtime switches refresh the familiar roster immediately (cave-v25g) ────
// The roster's familiar.harness feeds the chat empty-state identity line;
// without this it lags a switch until the next natural reload.
assert.match(
  workspace,
  /window\.addEventListener\("cave:familiars-refresh", onFamiliarsRefresh\)/,
  "workspace reloads the familiar roster on cave:familiars-refresh",
);
assert.match(
  chatView,
  /if \(res\?\.ok\) window\.dispatchEvent\(new Event\("cave:familiars-refresh"\)\);/,
  "a chat runtime switch fires the roster refresh (only on a successful PATCH)",
);

// ── The pickers are always reachable from the composer Tools edge ───────────
assert.match(
  chatView,
  /<ComposerActionsMenu[\s\S]*?context=\{\{[\s\S]*?runtime: modelHarness,[\s\S]*?modelValue: composerModelValue,[\s\S]*?modelOptions: composerModelOptions,[\s\S]*?onPickRuntime: handleSelectRuntime,[\s\S]*?onPickModel: handleSelectModel,[\s\S]*?\}\}/,
  "the chat composer threads live runtime/model state into ComposerActionsMenu's shared context props",
);
assert.match(
  chatView,
  /const composerActionsMenu = \(\s*<ComposerActionsMenu[\s\S]*?triggerVariant="tools"[\s\S]*?className="cave-composer-edge-actions">\s*\{composerOnEdge \? composerActionsMenu : null\}[\s\S]*?\) : composerActionsMenu\}/,
  "the chat options trigger is always visible, session or not — on the edge for narrow layouts, in the action cluster on desktop (#5954)",
);
assert.match(
  chatView,
  /const chatContextControls = \([\s\S]*?<ComposerContextChips[\s\S]*?runtime=\{modelHarness\}[\s\S]*?onPickRuntime=\{handleSelectRuntime\}[\s\S]*?onPickModel=\{handleSelectModel\}/,
  "chatContextControls is constructed once with live runtime/model state; new chat (inlineComposer) mounts it in the footer cluster, active chat inline on the title row (plus a mobile-only strip)",
);

// ── Runtime switching is real: familiar-level config, optimistic + refetch ──
assert.match(
  chatView,
  /const handleSelectRuntime = useCallback\(\s*\n\s*\(runtime: string(?:, options\?: \{ keepFamiliar\?: boolean \})?\) => \{[\s\S]*?const nextModel = modelForRuntimeSwitch\(runtime\);/,
  "a runtime pick uses the runtime-switch policy instead of carrying a foreign model id",
);
assert.match(
  chatView,
  /fetch\("\/api\/config", \{\s*\n\s*method: "PATCH",[\s\S]{0,300}?familiars: \{[\s\S]*?\[familiar\.id\]: \{[\s\S]*?harness: runtime,[\s\S]*?model: nextModel,/,
  "runtime switches persist through /api/config with explicit default intent",
);
const selectRuntimeBlock = chatView.match(/const handleSelectRuntime = useCallback\([\s\S]*?\n  \);/)?.[0] ?? "";
assert.match(
  selectRuntimeBlock,
  /sessionId[\s\S]*?fetch\("\/api\/chat\/model-state", \{[\s\S]*?scope: "runtime-handoff",[\s\S]*?runtime,/,
  "an active conversation persists a fresh-session runtime handoff after the familiar binding changes",
);
assert.match(
  selectRuntimeBlock,
  /const optimistic: ChatModelState = \{[\s\S]*?harness: runtime,[\s\S]*?effectiveModel: nextModel,[\s\S]*?modelStateRef\.current = optimistic;\s*\n\s*setModelState\(optimistic\)/,
  "the chip flips optimistically before the network round-trip",
);
assert.match(
  selectRuntimeBlock,
  /finally\(async \(\) => \{[\s\S]{0,220}?await refreshModelState\(/,
  "the model-state refetch reconciles the optimistic flip (even when the PATCH fails)",
);

const selectModelBlock = chatView.match(/const handleSelectModel = useCallback\([\s\S]*?\n  \);/)?.[0] ?? "";
assert.match(
  selectModelBlock,
  /effectiveModel: stagedModel,[\s\S]*?source: modelId \? \(sessionId \? "session" : "familiar-default"\) : "runtime-default"[\s\S]*?modelStateRef\.current = optimistic;\s*\n\s*setModelState\(optimistic\)/,
  "clearing a model synchronously stages the runtime default before its PATCH",
);
assert.match(
  selectModelBlock,
  /if \(json\.ok && json\.state\) \{[\s\S]*?setModelState\(json\.state\);[\s\S]{0,260}?await refreshModelState\(/,
  "a successful model selection refreshes capability controls from the authoritative state response",
);
assert.match(
  chatView,
  /const currentModelState = modelStateRef\.current;[\s\S]{0,500}?const modelOverrideForRequest =[\s\S]{0,300}?currentModelState\?\.source === "session"/,
  "send snapshots the synchronously staged model state rather than the prior render",
);
assert.match(
  chatView,
  /const stagedInitialModelOverride = initialModelOverride !== undefined[\s\S]{0,420}?initialControls\?\.modelOverride[\s\S]{0,260}?modelOverrideScope: stagedInitialModelScope/,
  "a Home handoff carries its staged model intent into the first Chat send",
);

// ── Popover semantics ───────────────────────────────────────────────────────
assert.match(
  chip,
  /ariaLabel="Harness"[\s\S]*?checked=\{catalog\.runtime === runtime\}/,
  "runtime rows are menuitemradio options with the active runtime checked",
);
// #6772: one harness is chosen, so the single-select menu is named in the singular.
assert.doesNotMatch(chip, /Harnesses/, "the harness menu, its name and heading are singular");
assert.match(
  chip,
  /ariaLabel="Harness"\s*>\s*<PopoverBody role="menu" ariaLabel="Harness">\s*<PopoverLabel>Harness<\/PopoverLabel>/,
  "the popover, its menu and its heading all say Harness",
);
assert.doesNotMatch(actionsMenu, /label="Harnesses"/, "the Tools row is singular too");
assert.match(
  chip,
  /ariaLabel="Model"[\s\S]*?Harness default[\s\S]*?ModelInventoryFeedback/,
  "the model menu exposes runtime-owned defaults even when no inventory is available",
);
assert.match(
  chip,
  /modelIsOutsideInventory[\s\S]*?Current selection · \{modelValue\} \(not in current inventory\)/,
  "a persisted custom or stale model remains visible and explicitly marked when scoped inventory omits it",
);
// A runtime pick closes its own menu BEFORE the pick, so the caller's chained
// Model menu wins the state batch.
const runtimeSelection = chip.match(/onSelect=\{\(\) => \{[\s\S]*?onPickRuntime\(catalog\.runtime\);[\s\S]*?\}\}/)?.[0] ?? "";
assert.ok(runtimeSelection, "runtime selection is wired");
assert.match(
  runtimeSelection,
  /onOpenChange\(false\);\s*\n\s*if \(catalog\.runtime !== runtime\) onPickRuntime\(catalog\.runtime\);/,
  "runtime selection closes its menu first, then picks",
);
const modelRowBlock = chip.match(/\{modelOptions\.map\(\(m\) =>[\s\S]*?\)\)\}/)?.[0] ?? "";
assert.match(
  modelRowBlock,
  /onSelect=\{\(\) => \{\s*\n\s*if \(m\.id !== modelValue\) onPickModel\(m\.id\);\s*\n\s*onOpenChange\(false\);/,
  "a model pick completes the runtime→model switch and closes the menu",
);

// ── Brand marks: real logos for provider runtimes, glyphs for the rest ──────
assert.match(logo, /codex: OPENAI_PATH,\s*\n\s*claude: ANTHROPIC_PATH,/, "codex and claude carry their providers' brand marks");
assert.match(logo, /hermes: "ph:plug-bold",\s*\n\s*openclaw: "ph:paw-print-bold",/, "brand-less runtimes reuse the glyph language skill-card established");
assert.match(logo, /opencode: "ph:code-bold",/, "opencode carries a deliberate glyph (skill-card's /code/ rule) instead of the generic robot fallback");
assert.match(logo, /fill="currentColor"[\s\S]{0,80}?aria-hidden/, "brand SVGs inherit currentColor and stay decorative (the trigger carries the name)");

// ── Tokens only; the mark reads as presence ──────────────────────────────────
assert.match(css, /\.cave-runtime-chip__logo \{[\s\S]*?color: var\(--accent-presence\);/, "the runtime mark uses the presence accent token");
assert.match(css, /\.cave-context-chip--control \.cave-context-chip__lead \{[\s\S]*?color: var\(--accent-presence\);/, "control chip marks share the presence accent");
assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, "chip styles stay on semantic tokens — no hardcoded hex");

assert.match(
  chatView,
  /const composerModelValue =\s*\n\s*pendingModelOverride(?:Ref\.current|State) !== undefined\s*\n\s*\? pendingModelOverride(?:Ref\.current|State)[\s\S]*?modelState\?\.effectiveModel && modelState\.effectiveModel !== "unknown"[\s\S]*?: "";/,
  "the composer preserves a pending explicit model intent and otherwise carries an explicit empty runtime-default value",
);
assert.match(
  chatView,
  /\{\s*value: "",\s*label: "Harness default"/,
  "the empty model entry is labeled as the durable runtime-default clear action",
);
assert.match(contextPill, /<span className="cave-context-chip__text">\{context\.runtimeName\}<\/span>/, "the visible runtime chip includes the runtime name");
assert.match(contextPill, /<span className="cave-context-chip__text">\{modelLabel\}<\/span>/, "the visible model chip includes the model");
assert.match(chip, /return modelValue \|\| null/, "exact model IDs are never shortened to a path segment or alias");

console.log("composer-runtime-chip.test.ts: ok");

assert.match(contextPill, /Selected model: \$\{modelLabel\} \(not reported yet\)/, "an unreported default stays explicit for assistive technology");
