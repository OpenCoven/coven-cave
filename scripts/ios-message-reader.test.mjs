import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), "utf8");

const messageBubble = read("apps/ios/CovenCave/CovenCave/Views/MessageBubble.swift");
const messageProse = read("apps/ios/CovenCave/CovenCave/Views/MessageProseView.swift");
const chatView = read("apps/ios/CovenCave/CovenCave/Views/ChatView.swift");
const runner = read("scripts/run-tests.mjs");

assert.match(
  messageBubble,
  /var onOpenReader: \(\(String\) -> Void\)\? = nil/,
  "MessageBubble should accept an optional reader action",
);

assert.match(
  messageBubble,
  /private var canOpenReader: Bool \{\s*canOpenReader\(parsed\)\s*\}[\s\S]*private func canOpenReader\(_ projection: AssistantResponseProjection\) -> Bool \{[\s\S]*!isUser[\s\S]*!message\.streaming[\s\S]*!message\.isError[\s\S]*!projection\.visible\.isEmpty[\s\S]*onOpenReader != nil/,
  "reader action should only be available for settled non-error assistant responses",
);

assert.match(
  messageBubble,
  /Label\("Open in reader", systemImage: "text\.page"\)/,
  "reader action should be exposed from the message context menu",
);

// #7362: the reader action sits in the reply's one footer row, so the prose
// keeps the whole width and does not narrow when a reply finishes.
assert.match(
  messageBubble,
  /if canOpenReader\(projection\) \{\s*ReplyActionButton\([^)]*?label: "Open response in reader",\s*identifier: "Message bubble \\\(message\.id\)"\) \{\s*onOpenReader\?\(projection\.visible\)/,
  "the reader button should be directly accessible under every finished reply",
);
assert.doesNotMatch(messageProse, /onOpenReader|canOpenReader/, "the prose does not reserve room for a reader button");

assert.match(
  messageBubble,
  /if timeline == nil && \(!projection\.visible\.isEmpty \|\| \(message\.streaming && message\.attachmentDataUrls\.isEmpty\)\)/,
  "settled control-only responses should not render an empty text bubble",
);

assert.match(messageBubble, /if !isUser, !message\.streaming \{\s*ResponseRunDetailsView\(message: message, sentAt: timestampText\) \{\s*replyActions\(projection\)/,
  "a segmented reply offers one reader action for the full answer, once it settles");
// Repeat steps fold first (#5881); rows still key off stable entry ids.
assert.match(messageBubble, /let display = ChatActivityTimeline\.collapsingRepeats\(timeline\)\s*ForEach\(display\)/,
  "timeline entries keep stable identities and mounted geometry");
assert.match(messageBubble, /deferOffscreenMarkdown: !isTail/, "the tail renderer stays mounted for viewport recovery");
assert.equal((messageBubble.match(/deferOffscreenMessage: !isLast/g) ?? []).length, 2,
  "historical message tails and unsegmented replies must also defer offscreen WebKit");
assert.match(messageProse, /Self\.shouldMountMarkdown\(historical: deferOffscreenMessage/,
  "whole-message and within-message mounting must use the tested rendering policy");
assert.match(messageProse, /@State private var mdHeight/, "each prose span owns its measured WebView height");
assert.doesNotMatch(messageBubble, /@State private var mdHeight/, "segmented prose cannot share one height binding");

assert.match(
  chatView,
  /@State private var responseReader: ResponseReaderItem\?/,
  "ChatView should own the presented response reader state",
);

assert.match(
  chatView,
  /let bubbleFamiliar = message\.familiarId\.flatMap\(app\.familiar\)\s*\n\s*let bubbleOpenReader: \(\(String\) -> Void\)\? = \{\s*\n\s*openReader\(text: \$0, familiar: bubbleFamiliar\)/,
  "ChatView should wire assistant messages into the reader presenter",
);

assert.match(
  chatView,
  /\.caveSheet\(item: \$responseReader\) \{ item in[\s\S]*ResponseReaderView\(item: item\)/,
  "ChatView should present the response reader as an item sheet",
);

assert.match(
  chatView,
  /struct ResponseReaderView: View[\s\S]*MarkdownWebView\(markdown: item\.markdown, height: \$mdHeight,[\s\S]*scrollable: true/,
  "ResponseReaderView should render the full response through the markdown renderer",
);

assert.match(
  chatView,
  /struct ResponseReaderView: View[\s\S]*Button\("Done"\) \{ dismiss\(\) \}/,
  "ResponseReaderView should provide a Done toolbar action",
);

assert.match(
  chatView,
  /struct ResponseReaderView: View[\s\S]*fontScale[\s\S]*Section\("Theme"\)/,
  "ResponseReaderView should offer reader font-size and theme controls",
);

assert.match(
  runner,
  /"scripts\/ios-message-reader\.test\.mjs"/,
  "mobile test suite should run the response reader coverage",
);

console.log("ios-message-reader.test.mjs: ok");
