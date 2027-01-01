import assert from "node:assert/strict";
import { ChildProcess, type spawn } from "node:child_process";
import { PassThrough } from "node:stream";
import { listGrokModels } from "./grok-models.ts";

function fakeChild() {
  const child = new ChildProcess();
  child.kill = () => true;
  return Object.assign(child, { stdin: null, stdout: new PassThrough(), stderr: new PassThrough() });
}

// The cast is only for spawn's overloads: no single function can return them all.
const spawns = (child: ChildProcess) => (() => child) as typeof spawn;

const failedChild = fakeChild();
const failed = listGrokModels("sage", {
  binary: () => "grok",
  env: () => ({ NODE_ENV: "test" }),
  spawnImpl: spawns(failedChild),
});
failedChild.stdout.emit(
  "data",
  "Default model: grok-4.5\n\nAvailable models:\n  * grok-4.5 (default)\n",
);
failedChild.emit("close", 1);
assert.deepEqual(
  await failed,
  [],
  "parseable output from a failed Grok command must not claim live inventory",
);

const successfulChild = fakeChild();
const successful = listGrokModels("sage", {
  binary: () => "grok",
  env: () => ({ NODE_ENV: "test" }),
  spawnImpl: spawns(successfulChild),
});
successfulChild.stdout.emit(
  "data",
  "Default model: grok-4.5\n\nAvailable models:\n  * grok-4.5 (default)\n",
);
successfulChild.emit("close", 0);
assert.deepEqual(await successful, [{ id: "grok-4.5", label: "grok-4.5 (default)" }]);

console.log("server/grok-models.test.ts: ok");
