import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import test from "node:test";
import { sshSupervisor } from "./ssh-command-supervisor.ts";

function fixture(program: string) {
  const child = spawn("/usr/bin/python3", ["-I", "-u", "-c", sshSupervisor, "/usr/bin/python3", "-I", "-u", "-c", program]);
  const frames = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  return {
    async frame() { return (await frames.next()).value; },
    send(line: string) { child.stdin.write(line + "\n"); },
    close() { child.stdin.end(); },
  };
}

test("host confirms escalated exit and leaves a sibling terminal interactive", { timeout: 20_000 }, async t => {
  const target = fixture("import os, signal, time\nsignal.signal(signal.SIGINT, signal.SIG_IGN)\nsignal.signal(signal.SIGTERM, signal.SIG_IGN)\nprint(os.getpid())\ntime.sleep(60)");
  const sibling = fixture("input()\nraise SystemExit(17)");
  t.after(() => { target.close(); sibling.close(); });
  for (const terminal of [target, sibling]) {
    assert.equal(await terminal.frame(), "READY");
    terminal.send("START");
  }
  const data = (await target.frame()) ?? "";
  assert.match(data, /^DATA /);
  const pid = Number(Buffer.from(data.slice(5), "base64").toString().trim());
  assert.ok(Number.isInteger(pid) && pid > 1);
  const start = performance.now();
  target.send("STOP");
  target.send("STOP");
  assert.equal(await target.frame(), "EXIT 137");
  assert.ok(performance.now() - start >= 10_000);
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
  sibling.send("INPUT " + Buffer.from("continue\n").toString("base64"));
  let line = await sibling.frame();
  while (line?.startsWith("DATA ")) line = await sibling.frame();
  assert.equal(line, "EXIT 17");
});

test("stop before start is acknowledged without entering the command", async t => {
  const terminal = fixture("raise SystemExit(42)");
  t.after(() => terminal.close());
  assert.equal(await terminal.frame(), "READY");
  terminal.send("STOP");
  assert.equal(await terminal.frame(), "CANCELLED");
});
