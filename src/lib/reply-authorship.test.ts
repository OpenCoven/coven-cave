import assert from "node:assert/strict";
import test from "node:test";
import { agyRefusalEndedTurnText } from "./agy-chat.ts";
import { AUTHOR_CHECK_FAILED, AUTHOR_OLDER_THAN_RECORDS, AUTHOR_TEXT_DIFFERS, AUTHOR_UNCONFIRMED, authorConfirmed, hasCheckableAuthor } from "./reply-authorship.ts";

test("only a reply someone wrote offers an authorship check (#7104)", () => {
  const reply = { role: "assistant", text: "The notes are updated.", lifecycle: "complete" };
  assert.equal(hasCheckableAuthor(reply), true);
  for (const [why, turn] of Object.entries({
    stopped: { ...reply, text: "(cancelled)", lifecycle: "cancelled" },
    "stopped part way": { ...reply, lifecycle: "cancelled" },
    failed: { ...reply, lifecycle: "failed" },
    errored: { ...reply, error: true },
    streaming: { ...reply, pending: true },
    empty: { ...reply, text: "  " },
    refused: { ...reply, text: agyRefusalEndedTurnText("Antigravity CLI couldn’t change a file in Ledger") },
    "the person's own message": { ...reply, role: "user" },
  })) assert.equal(hasCheckableAuthor(turn), false, why);
});

test("nothing unconfirmed is ever read as confirmed", () => {
  for (const text of [AUTHOR_UNCONFIRMED, AUTHOR_TEXT_DIFFERS, AUTHOR_OLDER_THAN_RECORDS, AUTHOR_CHECK_FAILED, ""]) assert.equal(authorConfirmed(text), false, text);
  assert.equal(authorConfirmed("Verified quotation from nova"), true);
});
