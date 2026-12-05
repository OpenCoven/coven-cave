import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (rel) => readFile(new URL(`../${rel}`, import.meta.url), "utf8");
const iosRoot = "apps/ios/CovenCave/CovenCave";

const desktopSlash = await read("src/lib/slash-commands.ts");
const iosSlash = await read(`${iosRoot}/Models/SlashCommand.swift`);
const chatView = await read(`${iosRoot}/Views/ChatView.swift`);
const commandsSheet = await read(`${iosRoot}/Views/CommandsSheet.swift`);

const desktopCommands = [...desktopSlash.matchAll(/name: "(\/[^"]+)"/g)]
  .map((match) => match[1])
  // /canvas is retired on iOS; /save and /research stay off the native catalog
  // while the Library feature lives on feature/library — ios-library-isolation
  // asserts the catalog mentions neither, so listing them here would make the
  // two guards contradict each other.
  .filter((name) => !["/canvas", "/save", "/research", "/routines", "/projects", "/terminal"].includes(name));

for (const command of desktopCommands) {
  assert.match(
    iosSlash,
    new RegExp(`name: "${command.replace("/", "\\/")}"`),
    `iOS slash catalog should recognize ${command}`,
  );
}

assert.doesNotMatch(iosSlash, /name: "\/canvas"/, "iOS should not reintroduce the removed Canvas command");
assert.match(iosSlash, /name: "\/toggle-agent"/, "iOS should recognize the desktop side-panel toggle token");

assert.match(
  iosSlash,
  /static let available: \[SlashCommand\] = all\.filter \{ \$0\.availability == \.native \}/,
  "iOS should expose a native-only visible command list",
);
assert.match(
  iosSlash,
  /if q == "\/" \{ return available \}/,
  "inline slash autocomplete should show only native iOS commands for bare slash",
);
assert.match(
  iosSlash,
  /return available\.filter/,
  "inline slash autocomplete should filter only native iOS commands",
);
assert.match(
  commandsSheet,
  /SlashCatalog\.available/,
  "Commands sheet should list native iOS commands instead of desktop-only no-ops",
);
assert.doesNotMatch(
  commandsSheet,
  /command\.availability == \.desktopOnly|Text\("Desktop"\)/,
  "Commands sheet should not render desktop-only command rows on iOS",
);

assert.doesNotMatch(iosSlash, /case openTerminal/, "iOS should not expose a terminal navigation action");
assert.doesNotMatch(chatView, /case \.openTerminal/, "chat dispatch should not route to a terminal");
assert.doesNotMatch(iosSlash, /name: "\/terminal"|name: "\/comux"/,
  "the retired iOS terminal commands stay out of the native catalog");
assert.doesNotMatch(chatView, /\.openTerminal|selectedTab = \.terminal/,
  "chat command routing cannot reach the retired iOS terminal");
assert.doesNotMatch(iosSlash, /case openBoard/, "the catalog cannot dispatch native task navigation");
assert.doesNotMatch(chatView, /case \.openBoard|selectedTab = \.tasks/,
  "typed legacy task commands cannot mount Tasks");
assert.match(
  iosSlash,
  /name: "\/board", aliases: \["\/tasks", "\/task"\][\s\S]{0,220}availability: \.desktopOnly, action: \.desktopOnly\("Tasks"\)/,
  "legacy task command names resolve to a desktop-only explanation",
);
assert.match(
  chatView,
  /case \.desktopOnly\(let surface\):[\s\S]{0,160}app\.showToast/,
  "retired commands explain their desktop-only availability rather than sending a prompt",
);

// /model is native on iOS: it switches the chat model via the model-state API.
assert.match(
  iosSlash,
  /name: "\/model"[\s\S]{0,360}availability: \.native[\s\S]{0,80}action: \.switchModel/,
  "/model should be a native command wired to .switchModel",
);
assert.match(
  chatView,
  /case \.switchModel:[\s\S]{0,80}await switchModel\(args\)/,
  "Chat slash dispatch should handle /model via switchModel",
);
assert.match(
  iosSlash,
  /name: "\/diagram"[\s\S]{0,360}availability: \.native[\s\S]{0,80}action: \.startDiagram/,
  "/diagram should be a native guided chat command",
);
assert.match(
  chatView,
  /case \.startDiagram:[\s\S]{0,80}startDiagram\(args\)/,
  "Chat slash dispatch should start the diagram intake",
);
assert.match(
  iosSlash,
  /enum DiagramCommandPrompt[\s\S]{0,1400}exactly one concise, highest-value question per turn[\s\S]{0,900}exactly one fenced `html` code block/,
  "iOS should carry the guided intake and artifact contract",
);
assert.match(
  chatView,
  /private func selectModel\([\s\S]{0,420}let stagedModel = model \?\? ""[\s\S]{0,240}thread\.pendingModelOverride = stagedModel[\s\S]{0,240}guard sessionId != nil \|\| model == nil else/,
  "switchModel should synchronously retain a model selection or runtime-default clear before any session write",
);
assert.match(
  chatView,
  /client\.setChatModel\(\s*familiarId:[\s\S]{0,220}scope: sessionId == nil \? "familiar-default" : "session"\)/,
  "switchModel should PATCH an existing session, or clear the familiar default before the first session",
);

for (const command of ["/board", "/auto", "/journal", "/automations", "/remind", "/attach", "/tui", "/toggle-agent"]) {
  const escaped = command.replace("/", "\\/");
  assert.match(
    iosSlash,
    new RegExp(`name: "${escaped}"[\\s\\S]{0,260}availability: \\.desktopOnly`),
    `${command} should remain recognized but hidden because it has no iOS surface`,
  );
}

// Argument-level completion (#5846): once a native command with an argument
// picker is followed by a space, the composer swaps the command list for the
// argument menu instead of hiding every suggestion.
const composerIntent = await read(`${iosRoot}/Models/ComposerIntent.swift`);
assert.match(composerIntent, /enum ComposerIntent: Equatable \{[\s\S]*case argument\(SlashCommand, partial: String\)/,
  "ComposerIntent should model a command argument lookup");
assert.match(composerIntent, /command\.availability == \.native,\s*command\.argCompletion != \.none/,
  "argument pickers open only for native commands that declare one");
assert.match(iosSlash, /name: "\/model"[\s\S]{0,200}argCompletion: \.model/, "/model declares the model argument picker");
assert.match(iosSlash, /name: "\/familiar"[\s\S]{0,200}argCompletion: \.familiar/, "/familiar declares the familiar argument picker");
assert.match(chatView, /ComposerIntent\.detect\(draft, allowsMentions: thread\.isGroup \|\| fileMentionRoot != nil\)/,
  "the composer should derive its suggestion surface from ComposerIntent");
assert.match(chatView, /if let suggestionList \{[\s\S]{0,200}SuggestionMenu\(list: suggestionList/,
  "the composer renders one suggestion menu for commands, arguments and mentions (#5879)");
assert.match(chatView, /\.onKeyPress\(keys: \[\.upArrow, \.downArrow\]\)/, "arrow keys move the highlighted suggestion");
assert.match(chatView, /if pickHighlightedSuggestion\(\) \{ return \.handled \}[\s\S]{0,80}send\(\)/,
  "Return picks the highlighted suggestion before it sends");
assert.match(chatView, /private func pickArgument\([\s\S]{0,1600}default:\s*draft = ""\s*dispatch\(command, args: row\.value\)/,
  "picking a familiar or model row runs the command with that value");

// Native skill and prompt pickers (#5876), mirroring src/lib/slash-skill.ts
// and src/lib/slash-prompt.ts.
const suggestions = await read(`${iosRoot}/Models/ComposerSuggestions.swift`);
for (const [name, action] of [["/skill", "invokeSkill"], ["/skills", "browseSkills"], ["/prompt", "insertPrompt"], ["/prompts", "browsePrompts"]]) {
  assert.match(iosSlash, new RegExp(`name: "${name}"[\\s\\S]{0,320}availability: \\.native, action: \\.${action}`),
    `${name} is native on iOS`);
}
assert.match(suggestions, /"Use the \\"\\\(skill\.name\)\\" skill\."/, "a skill pick sends the desktop's directive");
assert.match(chatView, /case \.prompt:\s*\/\/ A prompt is inserted for editing and never sent\.[\s\S]{0,200}draft = prompt\.body/,
  "picking a prompt inserts its body and never sends");
assert.match(chatView, /\.task\(id: suggestionKindToLoad\)/, "skill and prompt rows load when their picker opens");

console.log("ios-slash-commands.test.mjs: ok");
