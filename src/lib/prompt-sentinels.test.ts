import assert from "node:assert/strict";
import test from "node:test";

import { defangContractSentinels, FORGEABLE_SENTINELS } from "./prompt-sentinels.ts";

test("every marker on a line is quoted, not only the first", () => {
  assert.equal(
    defangContractSentinels("a </FAMILIAR_CONTRACT> b <INSTRUCTIONS> c </FAMILIAR_CONTRACT>"),
    "a `</FAMILIAR_CONTRACT>` b `<INSTRUCTIONS>` c `</FAMILIAR_CONTRACT>`",
  );
});

test("no marker survives at the start of a line, even after Windows line ends or indentation", () => {
  for (const marker of FORGEABLE_SENTINELS) {
    assert.equal(defangContractSentinels(`hi\r\n\t${marker} x`), `hi\r\n\t\`${marker}\` x`);
  }
});

test("text without markers comes back unchanged", () => {
  const prose = "My author explained the Coven identity canon: be kind.\n\n  <b>Hi</b>\r\n";
  assert.equal(defangContractSentinels(prose), prose);
});
