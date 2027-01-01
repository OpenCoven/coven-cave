import assert from "node:assert/strict";
import { test } from "node:test";
import { CovenPipeError, pipeRefusal } from "./coven-pipe.ts";

const coded = (code: string) => Object.assign(new Error("native text"), { code });

test("says another program has the connection when the owner or access is wrong", () => {
  for (const code of ["COVEN_PIPE_WRONG_OWNER", "COVEN_PIPE_OPEN_TO_OTHERS"]) {
    const refusal = pipeRefusal(coded(code));
    assert.ok(refusal instanceof CovenPipeError);
    assert.equal(refusal.code, code);
    assert.equal(refusal.message, "another program is using Coven's connection");
  }
});

test("says the check didn't happen when Cave couldn't look", () => {
  for (const code of ["COVEN_PIPE_UNCHECKED", "COVEN_PIPE_NO_CHECK", "COVEN_PIPE_NOT_LOCAL"]) {
    assert.equal(pipeRefusal(coded(code))?.message, "Cave could not check who owns Coven's connection");
  }
});

test("leaves every other failure alone", () => {
  for (const error of [coded("ENOENT"), coded("EBUSY"), new Error("plain"), null, "text"]) {
    assert.equal(pipeRefusal(error), null);
  }
});
