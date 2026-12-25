// @ts-nocheck
import assert from "node:assert/strict";
import { terminalFailureReason, terminalNoticeCopy } from "./terminal-notice.ts";

assert.equal(terminalFailureReason("terminal websocket connect timed out"), "Cave didn't answer in time.");
assert.match(
  terminalFailureReason("the Cave server refused the terminal websocket (close 1006). Restart the app; if this is a remote session, re-open it."),
  /^Cave closed the connection \(code 1006\)\./,
);
assert.equal(terminalFailureReason("Error: no shell found"), "no shell found");

// Every state that needs the person names a button; waiting does not.
assert.equal(terminalNoticeCopy({ kind: "reconnecting" }).action, null);
assert.deepEqual(terminalNoticeCopy({ kind: "exited", code: 0 }), { text: "The shell ended.", action: "Start a new shell" });
assert.equal(terminalNoticeCopy({ kind: "exited", code: 3 }).text, "The shell ended (exit code 3).");
assert.equal(terminalNoticeCopy({ kind: "replaced" }).action, "Use it here");
const lost = terminalNoticeCopy({ kind: "lost", detail: "terminal websocket connect timed out" });
assert.equal(lost.action, "Reconnect");
assert.equal(lost.text, "Cave couldn't reconnect the terminal. Cave didn't answer in time.");
console.log("terminal-notice.test.ts: ok");
