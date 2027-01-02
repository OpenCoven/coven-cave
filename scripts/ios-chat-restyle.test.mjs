import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// Chat restyle (cave-5y5q): the premium dark-first chat chrome — circular
// glass icon buttons, the header agent pill, the composer's floating "+"
// menu, the empty-state starter rows, and the Chats side drawer. These pins
// hold the STRUCTURE of the restyle (a11y labels, dismissal paths, sparse
// accent usage, reduced-motion guards); behavior pins (send/enqueue/reply)
// live in their own ios-*.test.mjs files and are deliberately untouched.

const read = (p) => readFile(new URL(`../${p}`, import.meta.url), "utf8");
const chrome = await read("apps/ios/CovenCave/CovenCave/Theme/ChatChrome.swift");
const chatView = await read("apps/ios/CovenCave/CovenCave/Views/ChatView.swift");
const home = await read("apps/ios/CovenCave/CovenCave/Views/ChatsHomeView.swift");
const modelControl = await read("apps/ios/CovenCave/CovenCave/Views/ChatModelControl.swift");
const camera = await read("apps/ios/CovenCave/CovenCave/Views/CameraPicker.swift");
const newChat = await read("apps/ios/CovenCave/CovenCave/Views/NewChatView.swift");
const bubble = await read("apps/ios/CovenCave/CovenCave/Views/MessageBubble.swift");

// Copy uses the live design-language contract, not the prototype's terminology.
assert.match(chatView, /Text\(canWriteHere \? "Start a chat" : "No messages yet"\)/);
assert.match(chatView, /Write a message or choose a suggestion below\./);
assert.match(chatView, /"Help me explore an idea"/);
assert.match(chatView, /"Explain something to me"/);
assert.doesNotMatch(chatView, /"What tasks need attention\?"|"Work on the next priority"|app\.tasks/,
  "conversation starters do not depend on task dashboards");
assert.doesNotMatch(chatView, /"Board unavailable"|"Load the live board"|"New Messages"/);
// The placeholder names who hears the message and falls back to one word
// when a long name or large text would cut it (#7362). What `/` and `@` open is the field's hint (#5879), and `@` is
// named only where it opens something: familiars in a group, files in a project
// chat (#6104).
assert.match(
  chatView,
  /if dynamicTypeSize\.isAccessibilitySize \{ return "Message…" \}\s*if thread\.isGroup \{ return "Message the group…" \}[\s\S]{0,120}return headerIdentity\.count > 20 \? "Message…" : "Message \\\(headerIdentity\)…"/,
);
assert.match(
  chatView,
  /if thread\.isGroup \{ return "Type \/ for commands or @ to mention someone" \}\s*return fileMentionRoot == nil \? "Type \/ for commands" : "Type \/ for commands or @ for files"/,
);
assert.match(chatView, /TextField\(composerPlaceholder, text: \$draft, axis: \.vertical\)[\s\S]{0,60}\.accessibilityLabel\("Message"\)/);
assert.match(newChat, /Button\(isGroup \? "Create group" : "Start chat"\)/);
assert.match(newChat, /Button\("Refresh access"\)/);
assert.match(newChat, /Section\("Group name \(Optional\)"\)/);
assert.match(newChat, /TextField\("e\.g\., Research crew"[\s\S]{0,120}\.accessibilityLabel\("Group name"\)/);
assert.match(bubble, /Label\("Open in reader",/);
assert.match(bubble, /Label\("Forward to familiar",/);
assert.match(chatView, /FamiliarPickerSheet\(title: "Forward to familiar"\)/);
assert.match(chatView, /Label\("Copy response", systemImage: "doc\.on\.doc"\)/);
assert.match(bubble, /Label\("Delete message",/);
assert.match(bubble, /Label\(message\.isError \? "Retry reply" : "Regenerate reply",/);

// ── Reusable chrome: every icon-only control is labelled; accent is scarce ──
assert.match(chrome, /struct CircularIconButton: View/, "circular icon button is a shared component");
assert.match(chrome, /\.accessibilityLabel\(label\)/, "circular icon buttons always carry an accessibility label");
assert.match(chrome, /strokeBorder\(active \? chrome\.borderStrong : chrome\.borderHairline/,
  "active chat chrome uses the palette's stronger neutral outline");
assert.doesNotMatch(chrome, /\.accentGlow\(/, "chat controls do not paint an ambient accent halo");
assert.match(chrome, /struct PillSelector<Leading: View>: View/, "pill selector is a shared component");
assert.match(chrome, /struct FloatingActionMenu: View/, "the composer + menu is a shared component");
assert.match(
  chrome,
  /onDismiss\(\)\s*\n\s*item\.action\(\)/,
  "floating-menu rows dismiss the menu on selection before acting",
);
assert.match(chatView, /private var sessionDetailsCard: some View/, "session details render in a dedicated dropdown card");
assert.match(
  chatView,
  /showSessionDetails = false\s*\n\s*Task \{ await switchModel\(""\) \}/,
  "the dropdown model row preserves the existing /model path",
);
assert.match(chatView, /ForEach\(presentedModelControlCapabilities\)/, "session details render only current-scope selected-model capabilities");
assert.match(chatView, /capability\.delivery == "prompt-only"/, "prompt-only controls are visibly labelled as guidance");
assert.doesNotMatch(chatView, /Picker\("Thinking"|Picker\("Speed"/, "session details do not claim global Thinking or Speed settings");
assert.doesNotMatch(chatView, /TODO\(no backend\)/, "session details do not ship known-fake controls");
assert.doesNotMatch(chatView, /ChatModelBar\(thread:/, "the between-list model bar is retired — model access lives in the header pill");

// ── Composer "+" menu: fan-out + all three dismissal paths ───────────────────
assert.match(
  chatView,
  /FloatingAction\(id: "camera"[\s\S]{0,80}?showCamera = true/,
  "+ menu offers Camera",
);
assert.match(chatView, /FloatingAction\(id: "photos"[\s\S]{0,100}?showPhotosPicker = true/, "+ menu offers Photos");
assert.match(chatView, /FloatingAction\(id: "files"[\s\S]{0,80}?showFileImporter = true/, "+ menu offers Files");
assert.match(chatView, /FloatingAction\(id: "commands"[\s\S]{0,90}?showCommands = true/, "+ menu offers the Commands tool entry");
assert.match(
  chatView,
  /if showActionMenu \{\s*\n\s*Color\.black\.opacity\(0\.15\)[\s\S]{0,200}?onTapGesture \{ showActionMenu = false \}/,
  "outside tap on the dimmed transcript dismisses the + menu",
);
assert.match(
  chatView,
  /onKeyPress\(keys: \[\.escape\]\) \{ _ in[\s\S]{0,200}suggestionsDismissedFor = draft[\s\S]{0,120}guard showActionMenu else \{ return \.ignored \}\s*\n\s*showActionMenu = false/,
  "hardware Escape closes the suggestion menu first, then dismisses the + menu",
);
assert.match(chatView, /\.photosPicker\(isPresented: \$showPhotosPicker/, "Photos presents via the programmatic photosPicker modifier");
assert.match(chatView, /\.fileImporter\(isPresented: \$showFileImporter/, "Files presents via fileImporter");
assert.match(chatView, /func stage\(_ image: UIImage\)/, "camera/photos/files share one staging path");
assert.match(camera, /UIImagePickerController/, "camera capture wraps the system picker (no custom pipeline)");

// ── Empty state: starter rows FILL the composer (not auto-send) ─────────────
assert.match(
  chatView.replace(/\s+/g, " "),
  /EmptyChatSuggestionRow\(systemImage: suggestion\.icon, label: suggestion\.label, hint: suggestion\.hint\) \{ guard draft\.isEmpty else \{ return \} draft = suggestion\.label composerFocused = true \} \.disabled\(!draft\.isEmpty\)/,
  "starters are disabled for any draft and recheck emptiness before filling",
);

// ── Model picker: current leads, deeper config is a chevron hop ──────────────
assert.match(modelControl, /Section\("Current"\)/, "the picker names the current model at the top");
assert.match(
  modelControl,
  /let onSwitchFamiliar: \(\(\) -> Void\)\?/,
  "the agent hop is optional so other call sites are unaffected",
);
assert.match(
  modelControl,
  /onSwitchFamiliar: \(\(\) -> Void\)\? = nil/,
  "the agent hop defaults to nil at the explicit initializer boundary",
);
assert.match(modelControl, /Chat with another familiar/, "deeper agent configuration is reachable from the picker");
assert.match(chatView, /onSwitchFamiliar: \{ showFamiliarPicker = true \}/, "the picker's agent hop opens the familiar picker");

// ── Chats home: compose is one accent action in the thumb-reachable dock ─────
assert.match(
  home,
  /private var homeSearchBar[\s\S]*?square\.and\.pencil[\s\S]*?chrome\.accentGradient[\s\S]*?accessibilityLabel\("New chat"\)/,
  "the footer compose action is prominent, labelled, and thumb-reachable",
);
const homeHeader = home.match(/private var header:[\s\S]*?(?=\n    private var homeSearchBar:)/)?.[0] ?? "";
assert.doesNotMatch(
  homeHeader,
  /square\.and\.pencil/,
  "the header does not duplicate the footer compose action",
);

// ── Session details menu: owns its region and stays reachable at XXXL ────────
assert.match(
  // Comment lines may sit between the view and its modifier.
  chatView.split("\n").filter((line) => !line.trim().startsWith("//")).join("\n"),
  /messageScroll\s*\.accessibilityHidden\(showSessionDetails\)/,
  "the transcript the session menu covers leaves VoiceOver and the audit while the menu is open",
);
assert.match(
  chatView,
  /sessionDetailRow\(\s*"Conversation",[\s\S]*?stackedValueLineLimit: 2\s*\)/,
  "a long conversation title cannot grow its menu row past the scroll viewport",
);
assert.match(
  chatView,
  /\.lineLimit\(stackedValueLineLimit\)/,
  "the stacked session row honours its value line cap",
);

console.log("ios-chat-restyle.test.mjs: ok");
