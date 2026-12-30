import assert from "node:assert/strict";
import { admitUnrestricted, harnessHasUnrestricted } from "./chat-unrestricted.ts";

const chat = { local: true, group: false, remote: false, harness: "agy", confirmation: "agy" };
assert.ok(admitUnrestricted(chat));
assert.ok(admitUnrestricted({ ...chat, origin: "chat" }));
for (const change of [
  { group: true }, { local: false }, { remote: true }, { confirmation: null },
  { confirmation: "codex" }, { harness: "", confirmation: "" },
  ...["flow", "board", "cron", "enhance", "heartbeat", "call", "mention", "journal", "canvas"].map(origin => ({ origin })),
]) assert.equal(admitUnrestricted({ ...chat, ...change }), false);

for (const harness of ["claude", "codex", "agy", "copilot", "hermes", "opencode", "grok"]) assert.ok(harnessHasUnrestricted(harness), harness);
for (const harness of [null, undefined, "", "openclaw", "omnigent"]) assert.equal(harnessHasUnrestricted(harness), false, String(harness));
