// @ts-nocheck
// A shell left behind (chat switched, page closed) is only ended once nothing
// runs in it (#7104 part 4). Real /bin shells in a scratch home; no CLI.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

if (process.platform === "win32") {
  console.log("server-pty-detach.test.ts: skipped on Windows");
  process.exit(0);
}
const home = mkdtempSync(path.join(tmpdir(), "cave-pty-detach-"));
process.env.HOME = home;
process.env.ZDOTDIR = home;
process.env.COVEN_CAVE_PTY_DETACH_GRACE_MS = "400";
const { activePtySessionCount, handlePtyConnection, shellActivity, terminatePtySessions } = await import("./server-pty-manager.ts");

class Socket extends EventEmitter {
  readyState = 1;
  bufferedAmount = 0;
  text = "";
  send(frame: Buffer) { if (frame[0] === 1) this.text += frame.subarray(1).toString("utf8"); }
  close() { this.readyState = 3; }
  type(input: string) { this.emit("message", Buffer.concat([Buffer.from([3]), Buffer.from(input)])); }
  drop() { this.readyState = 3; this.emit("close"); }
}
const until = async (what: string, check: () => boolean, ms = 10_000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
};
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

try {
  const busy = new Socket();
  handlePtyConnection(busy as never, "cave.rail.busy", 80, 24, home, -1);
  busy.type("sleep 4; echo fin''ished\r");
  await wait(1200);
  busy.drop();
  await wait(1500);
  assert.equal(activePtySessionCount(), 1, "a running command outlives the grace window");

  const back = new Socket();
  handlePtyConnection(back as never, "cave.rail.busy", 80, 24, home, -1);
  await until("the command finished", () => back.text.includes("finished"));
  back.drop();
  await until("the idle shell is ended", () => activePtySessionCount() === 0);

  // A sign-in shell is temporary: its old bound stays.
  const auth = new Socket();
  handlePtyConnection(auth as never, "cave.auth.x", 80, 24, home, -1);
  auth.type("sleep 30\r");
  await wait(600);
  auth.drop();
  await until("the sign-in shell is ended", () => activePtySessionCount() === 0, 5000);

  assert.equal(await shellActivity(process.pid, async () => `${process.pid}\n1\n`), "running");
  assert.equal(await shellActivity(process.pid, async () => "1\n2\n"), "idle");
  assert.equal(await shellActivity(process.pid, async () => { throw new Error("no ps"); }), "unknown");
} finally {
  terminatePtySessions();
  rmSync(home, { recursive: true, force: true });
}
console.log("server-pty-detach.test.ts: ok");
process.exit(0);
