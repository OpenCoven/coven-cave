// @ts-nocheck
// Source pins for the chat composer's send-state grammar (cave-9v9jr handoff,
// Composer.dc.html): one submit control that renders in four distinct
// states — idle (empty draft), ready (draft present), queue (draft staged while
// a turn streams), and stop (cancel the streaming turn). The queue itself
// renders as steerable/removable chips above the control row. These pins keep
// the state grammar honest: a regression that collapses the states into one
// button, or that drops the queue affordances, fails here.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (relativePath: string) =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");

const source = [
  read("./chat-view.tsx"),
  read("./chat-view/chat-composer-dock.tsx"),
].join("\n");
const css = [
  "../styles/cave-composer.css",
  "../styles/cave-chat.css",
  "../styles/cave-chat/transcript.css",
]
  .map((sheet) => read(sheet))
  .join("\n");

const submitRowMatch = source.match(
  /<div className="cave-composer-submit-row">[\s\S]*?<\/div>\s*<\/div>\s*<\/div>/,
);
assert.ok(submitRowMatch, "expected the composer submit row in ChatView");
const submitRow = submitRowMatch[0];

// ── Four distinct send states ────────────────────────────────────────────────

const submit = read("./composer-submit-button.tsx");
assert.match(submit, /import \{ Button \} from "@opencoven\/ui\/components\/ui\/button"/);
assert.match(submit, /variant="primary"/);
assert.match(submit, /aria-busy=\{loading \|\| undefined\}/);
assert.match(submitRow, /<ComposerSubmitButton\s+onClick=\{\(\) => void send\(\)\}\s+disabled=\{attachmentsReading \|\| mentionsPending \|\| !projectLaunchReady \|\| \(!input\.trim\(\) && attachments\.length === 0\)\}/, "Send waits for file reads, file reference checks and a usable project and accepts attachment-only drafts");
assert.match(submitRow, /busy && \(input\.trim\(\) \|\| attachments\.length > 0\)[\s\S]*?<ComposerSubmitButton[\s\S]*?disabled=\{attachmentsReading \|\| mentionsPending\}\s+title="Queue message"/, "Queue accepts staged follow-ups during a response once attachments are ready");
assert.match(
  submitRow,
  /onClick=\{cancelSend\}\s+disabled=\{!canStop\}\s+title="Stop response \(esc\)"\s+aria-label="Cancel response"\s+aria-keyshortcuts="Escape"/,
  "Stop keeps its keyboard shortcut and stays disabled when the active run cannot be addressed",
);
assert.match(submitRow, /aria-label=\{planSelected \? "Draft plan" : "Send message"\}\s+showLabel=\{firstUse\.payload\?\.state\.version === 2 && !sessionId && turns\.length === 0\}/, "the first-use text uses the currently available action");
assert.match(submit, /className="first-chat-send-label">\{label\}/);

// ── Queue chips: staged follow-ups stay outside the transcript ───────────────
const queueMatch = source.match(
  /<div className="cave-composer-queue" role="group" aria-label="Queued messages">[\s\S]*?<\/div>\s*\) : null\}/,
);
assert.ok(queueMatch, "expected the composer queue group in ChatView");
const queue = queueMatch[0];

assert.match(
  queue,
  /className="cave-composer-queue__chip"/,
  "each queued message renders as a chip",
);
assert.match(
  queue,
  /className="cave-composer-queue__steer focus-ring"[\s\S]*?aria-label=\{busy \? "Send queued message next" : "Send queued message"\}/,
  "a queued chip can be steered to send next (truthful about the busy state)",
);
assert.match(
  queue,
  /className="cave-composer-queue__remove focus-ring"[\s\S]*?aria-label="Remove queued message"/,
  "a queued chip can be removed",
);
assert.match(
  queue,
  /message\.attachments\.length > 0 && message\.text\.trim\(\)[\s\S]*?cave-composer-queue__count/,
  "chips with both text and attachments show the attachment count",
);

assert.match(
  css,
  /\.cave-composer-queue__chip\s*\{[\s\S]*?border:\s*1px solid color-mix\(in oklch, var\(--accent-presence\) 34%, var\(--border-hairline\)\);[\s\S]*?border-radius:\s*var\(--radius-pill\);/,
  "queue chips use token borders and the pill radius",
);

// Mobile: the send button grows to the touch target.
assert.match(
  css,
  /@media \(max-width: 767px\)[\s\S]*?\.cave-composer-send\s*\{[\s\S]*?width:\s*var\(--touch-target\);/,
  "the send button grows to the touch target on mobile",
);

console.log("chat-composer-send-states.test.ts: ok");
