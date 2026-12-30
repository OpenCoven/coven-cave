import assert from "node:assert/strict";
import test from "node:test";
import { ChatCommandRuns, CommandReviewError, type CommandReview } from "./chat-command-runs.ts";

test("approval and retry own one invocation, with authorization on all operations", async () => {
  const review: CommandReview = {
    sessionId: "chat", familiarId: "cody", projectId: "p", hostKind: "ssh", host: "fixture",
    cwd: "/tmp/project", interpreter: "/bin/bash", access: "write", script: "printf 'marker\\n'\n",
  };
  let current = { ...review };
  let launches = 0;
  let stopped = false;
  let input = "";
  const runs = new ChatCommandRuns(async () => current, () => {
    launches++;
    return {
      write(value) { input += value; },
      stop() { stopped = true; },
      snapshot: () => ({ output: input, exitCode: stopped ? 0 : null, exited: stopped }),
    };
  });
  let { id } = runs.prepare("device", review);
  assert.equal(launches, 0);
  await assert.rejects(runs.approve("other device", id), /unavailable/);
  current = { ...review, cwd: "/elsewhere" };
  await assert.rejects(runs.approve("device", id), /changed/);
  assert.equal(launches, 0);
  current = review;
  await assert.rejects(runs.approve("device", id), /unavailable/);
  id = runs.prepare("device", review).id;
  await Promise.all([runs.approve("device", id), runs.approve("device", id)]);
  assert.equal(launches, 1);
  current = { ...review, host: "another" };
  for (const action of ["attach", "input", "stop"] as const) {
    await assert.rejects(runs.operate("device", id, action, "private"), /changed/);
  }
  assert.equal(input, "");
  assert.equal(stopped, false);
  current = review;
  await runs.operate("device", id, "input", "same bytes\r\n");
  assert.equal((await runs.operate("device", id, "attach")).output, "same bytes\r\n");
  assert.equal((await runs.operate("device", id, "stop")).exitCode, 0);
  await assert.rejects(runs.operate("device", id, "input", "late"), /exited/);
  assert.equal((await runs.approve("device", id)).exited, true);
  assert.equal(launches, 1);
});

test("a refusal says whether anything can have run", async () => {
  const review: CommandReview = {
    sessionId: "chat", familiarId: "cody", projectId: "p", hostKind: "local", host: "desk",
    cwd: "/tmp/project", interpreter: "/bin/bash", access: "write", script: "true\n",
  };
  let now = 0;
  const runs = new ChatCommandRuns(async () => review, () => { throw new Error("spawn failed"); }, () => now);
  const waiting = runs.prepare("device", review).id;
  await assert.rejects(runs.operate("device", waiting, "attach"), { code: "not_started" });
  now = 6 * 60_000;
  await assert.rejects(runs.approve("device", waiting), { code: "expired" });
  const broken = runs.prepare("device", review).id;
  await assert.rejects(runs.approve("device", broken), { code: "launch_failed" });
  await assert.rejects(runs.approve("device", broken), { code: "launch_failed" }, "a failed launch is never tried twice");
  await assert.rejects(runs.approve("device", "unknown"), { code: "gone" });
});

test("a run whose host dropped off never blocks later reviews", async () => {
  const review: CommandReview = {
    sessionId: "chat", familiarId: "cody", projectId: "p", hostKind: "ssh", host: "remote",
    cwd: "/tmp/project", interpreter: "/bin/bash", access: "write", script: "true\n",
  };
  let now = 0;
  let connected = true;
  const runs = new ChatCommandRuns(async () => review, () => ({
    write() {}, stop() {},
    snapshot() {
      if (!connected) throw new CommandReviewError(503, "The connection dropped.");
      return { output: "", exited: false, exitCode: null };
    },
  }), () => now);
  const { id } = runs.prepare("device", review);
  await runs.approve("device", id);
  connected = false;
  await assert.rejects(runs.operate("device", id, "attach"), { status: 503 });
  now = 25 * 60 * 60_000;
  assert.ok(runs.prepare("device", review).id);
  await assert.rejects(runs.operate("device", id, "attach"), { code: "gone" });
});
