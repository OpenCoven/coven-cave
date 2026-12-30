import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { ChatCommandRuns, type CommandReview } from "./chat-command-runs.ts";
import { launchLocalCommand } from "./chat-command-terminal.ts";

// The packaged server carries node-pty under its own name. A bundled import asks
// for a generated one that packaging doesn't provide, and then the whole route
// answers 500, even for a review that starts nothing.
test("the terminal module is loaded by its own name, and only to start a command", async () => {
  const source = await readFile(new URL("./chat-command-terminal.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /^import (?!type)[^;]*from "node-pty"/m);
  const launch = source.slice(source.indexOf("export function launchLocalCommand"));
  assert.match(launch, /loadTerminal\(\)\.spawn\("\/usr\/bin\/sandbox-exec"/);
});

test("review, retry and attach share one confined interactive Bash process", { skip: process.platform !== "darwin" }, async () => {
  const fixture = await realpath(await mkdtemp(path.join(tmpdir(), "chat-command-test-")));
  const project = await mkdtemp(path.join(fixture, "project-"));
  try {
    await writeFile(path.join(fixture, "outside"), "unchanged");
    const review: CommandReview = {
      sessionId: "fixture", familiarId: "cody", projectId: "project", hostKind: "local",
      host: "fixture", cwd: project, interpreter: "/bin/bash", access: "write",
      script: "printf x >> launches\nIFS= read -r answer\nprintf '%s' \"$answer\" > answer\n" +
        "if (echo changed > ../outside) 2>/dev/null; then exit 88; fi\nexit 23\n",
    };
    const runs = new ChatCommandRuns(async () => review, launchLocalCommand);
    const { id } = runs.prepare("operator", review);
    await assert.rejects(readFile(path.join(project, "launches")), { code: "ENOENT" });
    await Promise.all([runs.approve("operator", id), runs.approve("operator", id)]);
    await runs.operate("operator", id, "input", "interactive bytes  \r");
    const deadline = Date.now() + 5000;
    let state = await runs.operate("operator", id, "attach");
    while (!state.exited && Date.now() < deadline) {
      await delay(20);
      state = await runs.operate("operator", id, "attach");
    }
    if (!state.exited) await runs.operate("operator", id, "stop");
    assert.equal(state.exitCode, 23, state.output);
    assert.equal(await readFile(path.join(project, "launches"), "utf8"), "x");
    assert.equal(await readFile(path.join(project, "answer"), "utf8"), "interactive bytes  ");
    assert.equal(await readFile(path.join(fixture, "outside"), "utf8"), "unchanged");
    await assert.rejects(runs.operate("operator", id, "input", "again"), /exited/);
  } finally {
    await rm(fixture, { recursive: true, force: true });
  }
});
