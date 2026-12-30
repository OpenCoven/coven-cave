import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  CodexAppServerPool,
  buildCodexAppServerPolicyKey,
  warmCodexAppServerEnabled,
  type CodexAppServerPolicyInput,
} from "./codex-app-server-pool.ts";

function basePolicy(overrides: Partial<CodexAppServerPolicyInput> = {}): CodexAppServerPolicyInput {
  return {
    harness: "codex",
    familiarId: "cody",
    cwd: "/tmp/project-a",
    command: "/opt/homebrew/bin/codex",
    fixedArgs: [],
    configArgs: [],
    permissionMode: "full",
    grantDirs: [],
    runtimeAccessFingerprint: "{\"version\":2,\"primaryRoot\":\"/tmp/project-a\",\"permissionMode\":\"full\"}",
    env: { PATH: "/usr/bin", CODEX_API_KEY: "k1" },
    ...overrides,
  };
}

test("warmCodexAppServerEnabled honors both global and codex kill-switches", () => {
  assert.equal(warmCodexAppServerEnabled({}), true);
  assert.equal(warmCodexAppServerEnabled({ COVEN_CAVE_WARM_WORKERS: "0" }), false);
  assert.equal(warmCodexAppServerEnabled({ COVEN_CAVE_CODEX_APP_SERVER: "0" }), false);
  assert.equal(warmCodexAppServerEnabled({ COVEN_CAVE_CODEX_APP_SERVER: "false" }), false);
  assert.equal(warmCodexAppServerEnabled({ COVEN_CAVE_CODEX_APP_SERVER: "1" }), true);
});

test("buildCodexAppServerPolicyKey changes on any boundary, config, grant, or env drift", () => {
  const baseline = buildCodexAppServerPolicyKey(basePolicy());
  assert.equal(baseline, buildCodexAppServerPolicyKey(basePolicy()));
  assert.notEqual(baseline, buildCodexAppServerPolicyKey(basePolicy({ permissionMode: "read" })));
  assert.notEqual(baseline, buildCodexAppServerPolicyKey(basePolicy({ grantDirs: ["/tmp/extra"] })));
  assert.notEqual(baseline, buildCodexAppServerPolicyKey(basePolicy({ configArgs: ["-c", "model_provider=ollama"] })));
  assert.notEqual(baseline, buildCodexAppServerPolicyKey(basePolicy({ familiarId: "nova" })));
  assert.notEqual(baseline, buildCodexAppServerPolicyKey(basePolicy({ env: { PATH: "/usr/bin", CODEX_API_KEY: "k2" } })));
  assert.equal(
    buildCodexAppServerPolicyKey(basePolicy({ grantDirs: ["/a", "/b"], env: { A: "1", B: "2" } })),
    buildCodexAppServerPolicyKey(basePolicy({ grantDirs: ["/b", "/a"], env: { B: "2", A: "1" } })),
  );
});

test("CodexAppServerPool initializes once, streams deltas without duplication, auto-declines server approvals, evicts on policy drift, and drains", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "cave-codex-appserver-pool-"));
  const mockServer = path.join(dir, "mock-codex-app-server.cjs");
  await writeFile(
    mockServer,
    `const readline = require("node:readline");
const rl = readline.createInterface({ input: process.stdin });
let initCount = 0;
let threadStarts = 0;
let turnCount = 0;
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    initCount += 1;
    send({ id: msg.id, result: { userAgent: "mock-codex" } });
    return;
  }
  if (msg.method === "initialized") return;
  if (msg.method === "thread/start") {
    threadStarts += 1;
    send({ id: msg.id, result: { thread: { id: "thr-" + process.pid + "-" + threadStarts } } });
    return;
  }
  if (msg.method === "turn/start") {
    const prompt = msg.params?.input?.[0]?.text ?? "";
    if (prompt === "CRASH_NOW") process.exit(2);
    turnCount += 1;
    const tid = msg.params.threadId;
    const turnId = "turn-" + turnCount;
    send({ id: msg.id, result: { turn: { id: turnId } } });
    send({ method: "turn/started", params: { threadId: tid, turn: { id: turnId } } });
    // Send a server approval request to prove headless client auto-declines instead of deadlocking.
    send({ id: 9000 + turnCount, method: "item/commandExecution/requestApproval", params: {} });
    send({ method: "item/reasoning/summaryTextDelta", params: { itemId: "rsn-" + turnCount, delta: "thinking " } });
    send({ method: "item/completed", params: { item: { id: "rsn-" + turnCount, type: "reasoning", summary: ["thinking done"] } } });
    send({ method: "item/started", params: { item: { id: "cmd-" + turnCount, type: "commandExecution", command: "ls" } } });
    send({ method: "item/completed", params: { item: { id: "cmd-" + turnCount, type: "commandExecution", command: "ls", exitCode: 0, aggregatedOutput: "ok", status: "completed" } } });
    send({ method: "item/started", params: { item: { id: "collab-" + turnCount, type: "collabAgentToolCall", tool: "delegate", prompt: "check" } } });
    send({ method: "item/completed", params: { item: { id: "collab-" + turnCount, type: "collabAgentToolCall", tool: "delegate", prompt: "check", output: "done", status: "completed" } } });
    send({ method: "item/agentMessage/delta", params: { itemId: "msg-" + turnCount, delta: "pid=" + process.pid + ":" } });
    send({ method: "item/agentMessage/delta", params: { itemId: "msg-" + turnCount, delta: "init=" + initCount + ":turn=" + turnCount + ":" + prompt } });
    // Emit item/completed with full text too — pool must NOT duplicate already-streamed text!
    send({ method: "item/completed", params: { item: { id: "msg-" + turnCount, type: "agentMessage", text: "DUPLICATE_SHOULD_NOT_EMIT" } } });
    send({ method: "thread/tokenUsage/updated", params: { threadId: tid, turnId, tokenUsage: { last: { inputTokens: 12, cachedInputTokens: 4, outputTokens: 8 } } } });
    send({ method: "turn/completed", params: { threadId: tid, turn: { id: turnId, status: "completed", durationMs: 3 } } });
  }
});
rl.on("close", () => process.exit(0));
`,
    "utf8",
  );

  const pool = new CodexAppServerPool({ maxWorkers: 2, idleTtlMs: 30_000 });
  try {
    const policy1 = buildCodexAppServerPolicyKey(basePolicy());
    const policy2 = buildCodexAppServerPolicyKey(basePolicy({ permissionMode: "read" }));

    assert.equal(pool.checkout(["conv-1"], policy1), null);
    const workerA = pool.spawnWorker({
      command: process.execPath,
      fixedArgs: [mockServer],
      configArgs: [],
      cwd: dir,
      env: process.env,
      policyKey: policy1,
    });

    const deltas1: string[] = [];
    const tools1: string[] = [];
    const reasonings1: string[] = [];
    let usage1: { input_tokens?: number; output_tokens?: number } | null = null;
    let sess1 = "";
    const out1 = await workerA.runTurn(
      { prompt: "first", resumeThreadId: null, cwd: dir, model: null, effort: null, readOnly: false, grantDirs: [] },
      {
        onSession: (id) => { sess1 = id; },
        onTextDelta: (d) => deltas1.push(d),
        onReasoning: (r) => reasonings1.push(`${r.phase}:${r.text}`),
        onToolStart: (t) => tools1.push(`start:${t.name}`),
        onToolEnd: (t) => tools1.push(`end:${t.name}:${t.output}`),
        onUsage: (u) => { usage1 = u; },
        onFailure: () => {},
        onStderr: () => {},
      },
    );
    assert.equal(out1.completed, true);
    assert.equal(sess1, `thr-${workerA.pid}-1`);
    assert.equal(deltas1.join(""), `pid=${workerA.pid}:init=1:turn=1:first`);
    assert.deepEqual(tools1, ["start:Bash", "end:Bash:ok", "start:delegate", "end:delegate:done"]);
    assert.deepEqual(reasonings1, ["running:thinking ", "complete:thinking done"]);
    assert.deepEqual(usage1, { input_tokens: 12, cache_read_input_tokens: 4, output_tokens: 8 });
    assert.equal(pool.park(workerA, ["conv-1", sess1]), true);

    // Warm Turn 2: same PID, init=1 (NOT re-initialized!), turn=2!
    const checkedOut = pool.checkout(["conv-1"], policy1);
    assert.equal(checkedOut, workerA);
    const deltas2: string[] = [];
    const out2 = await checkedOut!.runTurn(
      { prompt: "second", resumeThreadId: sess1, cwd: dir, model: null, effort: null, readOnly: false, grantDirs: [] },
      {
        onSession: () => {},
        onTextDelta: (d) => deltas2.push(d),
        onReasoning: () => {},
        onToolStart: () => {},
        onToolEnd: () => {},
        onUsage: () => {},
        onFailure: () => {},
        onStderr: () => {},
      },
    );
    assert.equal(out2.completed, true);
    assert.equal(deltas2.join(""), `pid=${workerA.pid}:init=1:turn=2:second`);
    pool.park(workerA, ["conv-1", sess1]);

    // Policy drift immediately evicts workerA.
    assert.equal(pool.checkout(["conv-1"], policy2), null);
    await workerA.waitForClose(2_000);
    assert.equal(workerA.isClosed, true);

    // Crash mid-turn before output resolves cleanly with receivedAnyOutput: false.
    const workerB = pool.spawnWorker({
      command: process.execPath,
      fixedArgs: [mockServer],
      configArgs: [],
      cwd: dir,
      env: process.env,
      policyKey: policy1,
    });
    const crashOut = await workerB.runTurn(
      { prompt: "CRASH_NOW", resumeThreadId: null, cwd: dir, model: null, effort: null, readOnly: false, grantDirs: [] },
      {
        onSession: () => {},
        onTextDelta: () => {},
        onReasoning: () => {},
        onToolStart: () => {},
        onToolEnd: () => {},
        onUsage: () => {},
        onFailure: () => {},
        onStderr: () => {},
      },
    );
    assert.equal(crashOut.completed, false);
    assert.equal(crashOut.receivedAnyOutput, false);
    assert.equal(workerB.isClosed, true);

    // Changed Codex settings end an idle worker now, and a busy one only after
    // its reply (#7172).
    const spawn = () => pool.spawnWorker({ command: process.execPath, fixedArgs: [mockServer], configArgs: [], cwd: dir, env: process.env, policyKey: policy1 });
    const quiet = { onSession: () => {}, onTextDelta: () => {}, onReasoning: () => {}, onToolStart: () => {}, onToolEnd: () => {}, onUsage: () => {}, onFailure: () => {}, onStderr: () => {} };
    const idle = spawn();
    pool.park(idle, ["conv-idle"]);
    const busy = spawn();
    pool.retireAll();
    await idle.waitForClose(2_000);
    assert.equal(idle.isClosed, true);
    assert.equal(busy.isClosed, false);
    const finished = await busy.runTurn({ prompt: "still going", resumeThreadId: null, cwd: dir, model: null, effort: null, readOnly: false, grantDirs: [] }, quiet);
    assert.equal(finished.completed, true, "the reply in progress is not cut off");
    assert.equal(pool.park(busy, ["conv-busy"]), false, "it is not kept for the next message");
    await busy.waitForClose(2_000);

    await pool.drainAll(2_000);
    assert.equal(pool.stats().total, 0);
  } finally {
    await pool.drainAll(2_000);
    await rm(dir, { recursive: true, force: true });
  }
});
