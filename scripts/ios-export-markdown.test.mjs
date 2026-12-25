import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { readIosAppModelSource } from "./lib/read-ios-app-model.mjs";
const read = (rel) => readFile(new URL(`../${rel}`, import.meta.url), "utf8");
const iosRoot = "apps/ios/CovenCave/CovenCave";

const model = readIosAppModelSource();
const chat = await read(`${iosRoot}/Views/ChatView.swift`);

// Markdown renderer attributes each turn and titles the doc.
assert.match(model, /func exportMarkdown\(_ thread: ChatThread\) -> String/, "AppModel should render a thread to Markdown");
assert.match(model, /lines: \[String\] = \["# \\\(thread\.title\)", ""\]/, "export should title the document");
assert.match(model, /case \.user: who = "You"/, "user turns attributed to You");
assert.match(model, /case \.assistant: who = message\.familiarId\.flatMap \{ familiar\(\$0\)\?\.displayName \} \?\? "Assistant"/, "assistant turns attributed to the familiar");
assert.match(model, /if text\.isEmpty \{ continue \}/, "empty/streaming turns are skipped");

// The chat header stays lean (sim review feedback): no toolbar ShareLink or
// Commands button — Commands lives in the composer's + menu, and Markdown
// export stays on the thread-list flows.
assert.doesNotMatch(chat, /ShareLink\(/, "the chat header's ShareLink stays removed");
assert.doesNotMatch(chat, /accessibilityLabel\("Commands"\)/, "the toolbar Commands button stays removed");
assert.match(chat, /FloatingAction\(id: "commands", systemImage: "command", label: "Commands"\)/, "Commands stays reachable via the composer + menu");

console.log("ios-export-markdown.test.mjs: ok");
