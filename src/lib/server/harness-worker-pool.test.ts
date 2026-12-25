import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  HarnessWorkerPool,
  buildWarmWorkerPolicyKey,
  formatStreamJsonUserMessage,
  isStreamJsonResultLine,
  isWarmStreamInputHarness,
  warmHarnessWorkersEnabled,
  type WarmWorkerPolicyInput,
} from "./harness-worker-pool.ts";

function basePolicy(overrides: Partial<WarmWorkerPolicyInput> = {}): WarmWorkerPolicyInput {
  return {
    harness: "claude",
    familiarId: "sage",
    cwd: "/tmp/project-a",
    command: "/usr/local/bin/coven",
    fixedArgs: [],
    model: "claude-sonnet-4-5",
    speed: "balanced",
    permission: null,
    runtimeAccessFingerprint: "{\"version\":2,\"primaryRoot\":\"/tmp/project-a\",\"permissionMode\":\"full\"}",
    addDirs: [],
    writeScopeDigest: "scope-digest-1",
    env: { PATH: "/usr/bin", ANTHROPIC_API_KEY: "k1" },
    ...overrides,
  };
}

test("warmHarnessWorkersEnabled honors kill-switch flags and defaults on", () => {
  assert.equal(warmHarnessWorkersEnabled({}), true);
  assert.equal(warmHarnessWorkersEnabled({ COVEN_CAVE_WARM_WORKERS: "1" }), true);
  assert.equal(warmHarnessWorkersEnabled({ COVEN_CAVE_WARM_WORKERS: "0" }), false);
  assert.equal(warmHarnessWorkersEnabled({ COVEN_CAVE_WARM_WORKERS: "false" }), false);
  assert.equal(warmHarnessWorkersEnabled({ COVEN_CAVE_WARM_WORKERS: "OFF" }), false);
  assert.equal(isWarmStreamInputHarness("claude"), true);
  assert.equal(isWarmStreamInputHarness("codex"), false);
  assert.equal(isWarmStreamInputHarness("opencode"), false);
});

test("formatStreamJsonUserMessage and isStreamJsonResultLine match coven stream-json contract", () => {
  const frame = formatStreamJsonUserMessage("hello world");
  assert.ok(frame.endsWith("\n"));
  assert.deepEqual(JSON.parse(frame.trim()), {
    type: "user",
    message: { role: "user", content: "hello world" },
  });
  assert.equal(isStreamJsonResultLine('{"type":"result","is_error":false}'), true);
  assert.equal(isStreamJsonResultLine('{"type":"result","is_error":false}\r'), true);
  assert.equal(isStreamJsonResultLine('{"type":"assistant","message":{"content":[{"type":"text","text":"result"}]}}'), false);
  assert.equal(isStreamJsonResultLine("not json"), false);
});

test("buildWarmWorkerPolicyKey changes whenever any security, model, grant, or env boundary changes", () => {
  const baseline = buildWarmWorkerPolicyKey(basePolicy());
  assert.equal(baseline, buildWarmWorkerPolicyKey(basePolicy()));
  assert.notEqual(baseline, buildWarmWorkerPolicyKey(basePolicy({ model: "claude-opus-4-5" })));
  assert.notEqual(baseline, buildWarmWorkerPolicyKey(basePolicy({ speed: "fast" })));
  assert.notEqual(baseline, buildWarmWorkerPolicyKey(basePolicy({ fastMode: true })), "a worker started without fast mode never serves a turn that asked for it, or the other way round");
  assert.notEqual(baseline, buildWarmWorkerPolicyKey(basePolicy({ permission: "read-only" })));
  assert.notEqual(baseline, buildWarmWorkerPolicyKey(basePolicy({ writeScopeDigest: "scope-digest-2" })));
  assert.notEqual(baseline, buildWarmWorkerPolicyKey(basePolicy({ addDirs: ["/tmp/extra"] })));
  assert.notEqual(baseline, buildWarmWorkerPolicyKey(basePolicy({ familiarId: "nova" })));
  assert.notEqual(baseline, buildWarmWorkerPolicyKey(basePolicy({ env: { PATH: "/usr/bin", ANTHROPIC_API_KEY: "k2" } })));
  // Order of env keys and addDirs must not spuriously bust cache.
  assert.equal(
    buildWarmWorkerPolicyKey(basePolicy({ addDirs: ["/a", "/b"], env: { A: "1", B: "2" } })),
    buildWarmWorkerPolicyKey(basePolicy({ addDirs: ["/b", "/a"], env: { B: "2", A: "1" } })),
  );
});

test("HarnessWorkerPool reuses parked workers across turns, evicts on policy drift, enforces LRU, and handles crash", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "cave-warm-pool-test-"));
  const workerScript = path.join(dir, "mock-worker.cjs");
  await writeFile(
    workerScript,
    `const readline = require("node:readline");
const rl = readline.createInterface({ input: process.stdin });
let turn = 0;
console.log(JSON.stringify({ type: "system", subtype: "init", session_id: "sess-" + process.pid }));
rl.on("line", (line) => {
  const msg = JSON.parse(line);
  const content = msg?.message?.content ?? "";
  if (content === "CRASH_NOW") {
    process.exit(2);
  }
  turn += 1;
  console.log(JSON.stringify({ type: "assistant", session_id: "sess-" + process.pid, message: { content: [{ type: "text", text: "pid=" + process.pid + ":turn=" + turn + ":" + content }] } }));
  console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, duration_ms: 1 }));
});
rl.on("close", () => process.exit(0));
`,
    "utf8",
  );

  const pool = new HarnessWorkerPool({ maxWorkers: 2, idleTtlMs: 30_000 });
  try {
    const policy1 = buildWarmWorkerPolicyKey(basePolicy());
    const policy2 = buildWarmWorkerPolicyKey(basePolicy({ permission: "read-only" }));

    // Cold miss for conv-1 -> spawn worker A and run turn 1.
    assert.equal(pool.checkout(["conv-1"], policy1), null);
    const workerA = pool.spawnWorker({
      command: process.execPath,
      args: [workerScript],
      cwd: dir,
      env: process.env,
      policyKey: policy1,
    });
    const lines1: string[] = [];
    const out1 = await workerA.runTurn("first", {
      onLine: (line) => lines1.push(line),
      onStderr: () => {},
    });
    assert.equal(out1.completed, true);
    assert.ok(lines1.some((l) => l.includes(`pid=${workerA.pid}:turn=1:first`)));
    assert.equal(pool.park(workerA, ["conv-1", `sess-${workerA.pid}`]), true);
    assert.equal(pool.stats().idle, 1);

    // Warm hit for conv-1 with identical policy -> exact same PID!
    const checkedOut = pool.checkout(["conv-1"], policy1);
    assert.equal(checkedOut, workerA);
    assert.equal(pool.stats().hits, 1);
    const lines2: string[] = [];
    const out2 = await checkedOut!.runTurn("second", {
      onLine: (line) => lines2.push(line),
      onStderr: () => {},
    });
    assert.equal(out2.completed, true);
    assert.ok(lines2.some((l) => l.includes(`pid=${workerA.pid}:turn=2:second`)));
    pool.park(workerA, ["conv-1"]);

    // Policy drift on conv-1 immediately evicts workerA and returns null.
    assert.equal(pool.checkout(["conv-1"], policy2), null);
    await workerA.waitForClose(2_000);
    assert.equal(workerA.isClosed, true);

    // LRU capacity = 2: parking conv-a, conv-b, conv-c evicts oldest (conv-a).
    const spawnAndPark = async (convId: string) => {
      const w = pool.spawnWorker({
        command: process.execPath,
        args: [workerScript],
        cwd: dir,
        env: process.env,
        policyKey: policy1,
      });
      const r = await w.runTurn(`hello-${convId}`, { onLine: () => {}, onStderr: () => {} });
      assert.equal(r.completed, true);
      pool.park(w, [convId]);
      return w;
    };
    const wA = await spawnAndPark("conv-a");
    await new Promise((r) => setTimeout(r, 15));
    const wB = await spawnAndPark("conv-b");
    await new Promise((r) => setTimeout(r, 15));
    const wC = await spawnAndPark("conv-c");
    await wA.waitForClose(2_000);
    assert.equal(wA.isClosed, true, "oldest idle worker evicted on capacity overflow");
    assert.equal(wB.isClosed, false);
    assert.equal(wC.isClosed, false);
    assert.equal(pool.stats().idle, 2);

    // Unexpected worker crash before result resolves cleanly with completed: false.
    const crashWorker = pool.checkout(["conv-b"], policy1);
    assert.equal(crashWorker, wB);
    const crashOut = await crashWorker!.runTurn("CRASH_NOW", { onLine: () => {}, onStderr: () => {} });
    assert.equal(crashOut.completed, false);
    assert.equal(crashOut.receivedAnyOutput, false);
    assert.equal(crashOut.exitCode, 2);
    assert.equal(wB.isClosed, true);

    // Drain cleans up remaining worker.
    await pool.drainAll(2_000);
    assert.equal(wC.isClosed, true);
    assert.equal(pool.stats().total, 0);
  } finally {
    await pool.drainAll(2_000);
    await rm(dir, { recursive: true, force: true });
  }
});
