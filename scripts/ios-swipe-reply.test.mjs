import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (p) => readFile(new URL(`../apps/ios/CovenCave/CovenCave/Views/${p}`, import.meta.url), "utf8");

const bubble = await read("MessageBubble.swift");
// MessageBubble exposes a reply closure, a right-swipe gesture, and a menu item.
assert.match(bubble, /var onReply: \(\(DisplayMessage\) -> Void\)\? = nil/, "MessageBubble should expose onReply");
assert.match(bubble, /ReplyPanGesture\(enabled: canReply\)/, "only reply-capable messages should recognize the gesture");
assert.match(bubble, /pan\.delegate = context\.coordinator/, "install the direction gate on the native pan recognizer");
assert.match(bubble, /gestureRecognizerShouldBegin[^{]*\{[^}]*\}\s*let velocity = pan\.velocity\(in: pan\.view\)\s*return velocity\.x > abs\(velocity\.y\)/, "reject leftward and vertical drags before the reply pan begins");
assert.match(bubble, /guard let pan = gestureRecognizer as\? ReplyPan, !pan\.heldStill else \{ return false \}/,
  "a drag that follows a real press and hold belongs to the long press");
assert.match(bubble, /func makeUIGestureRecognizer\(context: Context\) -> ReplyPan \{\s*let pan = ReplyPan\(\)/,
  "use the pan that text selection cannot cancel when the app is busy");
assert.match(bubble, /\.gesture\(replySwipe\)/, "attach the reply recognizer to the bubble");
assert.match(bubble, /if let distance, distance > 48/, "only a completed drag past the reply threshold should quote");
assert.match(bubble, /case \.ended: onEnd\(pan\.translation\(in: pan\.view\)\.x\)\s*case \.cancelled, \.failed: onEnd\(nil\)/,
  "a drag is judged by where the finger lifted, not by the last movement a busy phone delivered");
assert.match(bubble, /Label\("Reply", systemImage: "arrowshape\.turn\.up\.left"\)/, "Reply should also be in the context menu");

const chat = await read("ChatView.swift");
// ChatView holds the reply state, shows a banner, and prepends the quote.
assert.match(chat, /@State private var replyingTo: DisplayMessage\?/, "ChatView should track the message being replied to");
assert.match(chat, /let bubbleReply: \(\(DisplayMessage\) -> Void\)\? = thread\.isFlowRun \? nil : \{ beginReply\(\$0\) \}/,
  "ChatView should enable reply for chats and disable it for read-only Flow executions");
assert.match(chat, /onReply: bubbleReply/, "ChatView should wire the guarded reply handler");
assert.match(chat, /func replyBanner\(_ message: DisplayMessage\)/, "ChatView should render a reply banner");
assert.match(
  chat,
  /let outgoing = replyingTo\.map \{ replyQuote\(\$0\) \+ text \} \?\? text/,
  "send() should prepend the quote when replying",
);
assert.match(chat, /"Replying to \\\(replyAuthor\(message\)\):\\n\\\(quoted\)\\n\\n"/, "replyQuote should build a Markdown quote");


const details = chat.slice(chat.indexOf("private var sessionDetailsCard"), chat.indexOf("private var flowReadOnlyComposer"));
assert.match(details, /\.disabled\(thread\.isFlowRun\)/, "Flow session detail controls must remain read-only");

console.log("ios-swipe-reply: ok");
