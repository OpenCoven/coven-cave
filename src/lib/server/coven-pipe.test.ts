import assert from "node:assert/strict";
import { test } from "node:test";
import { CovenPipeError, loadPipeModule, pipeRefusal, type PipeModule } from "./coven-pipe.ts";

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

const fakeModule: PipeModule = { openOwnedPipe: () => 7 };

test("the installed app loads only the module it ships", () => {
  const tried: string[] = [];
  const load = (file: string) => { tried.push(file); return fakeModule; };
  assert.equal(loadPipeModule({ packaged: true, root: "/app", load }), fakeModule);
  assert.deepEqual(tried, ["/app/native/coven-pipe.node"]);
});

test("a development copy loads the one Cargo built", () => {
  const tried: string[] = [];
  const load = (file: string) => { tried.push(file); return fakeModule; };
  loadPipeModule({ packaged: false, root: "/repo", load });
  assert.deepEqual(tried, ["/repo/src-tauri/coven-pipe/target/release/coven_pipe.dll"]);
});

test("a module that is missing or has no check counts as none", () => {
  const missing = () => { throw new Error("no such file"); };
  assert.equal(loadPipeModule({ packaged: true, root: "/app", load: missing }), null);
  assert.equal(loadPipeModule({ packaged: true, root: "/app", load: () => ({}) }), null);
});
