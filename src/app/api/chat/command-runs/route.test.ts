import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { ChatCommandRuns, type CommandReview } from "../../../../lib/server/chat-command-runs.ts";
import { MOBILE_ACCESS_HEADER } from "../../../../proxy-helpers.ts";

const dir = await mkdtemp(path.join(tmpdir(), "chat-command-route-"));
after(() => rm(dir, { recursive: true, force: true }));
process.env.CAVE_PERMISSION_CONFIG_PATH_OVERRIDE = path.join(dir, "permission-config.json");

const review: CommandReview = {
  sessionId: "chat", familiarId: "cody", projectId: "p", hostKind: "local", host: "desk",
  cwd: "/tmp/project", interpreter: "/bin/bash", access: "write", script: "sleep 60\n",
};
let launches = 0;
let stops = 0;
const runs = new ChatCommandRuns(async () => review, () => {
  launches++;
  let exited = false;
  return {
    write() {},
    stop() { stops++; exited = true; },
    snapshot: () => ({ output: "", exited, exitCode: exited ? 137 : null }),
  };
});
(globalThis as Record<symbol, unknown>)[Symbol.for("opencoven.cave.chatCommandRuns")] = runs;

const { POST } = await import("./route.ts");
const { updateMobileWriteAccess } = await import("../../../../lib/project-permissions.ts");

const PHONE = "cave-device-v1.phone-one";
const OTHER_PHONE = "cave-device-v1.phone-two";
function call(body: Record<string, unknown>, headers: Record<string, string> = {}, phone = PHONE) {
  return POST(new Request("http://100.101.102.103/api/chat/command-runs", {
    method: "POST",
    headers: {
      host: "100.101.102.103", "content-type": "application/json",
      [MOBILE_ACCESS_HEADER]: "1", authorization: `Bearer ${phone}`, ...headers,
    },
    body: JSON.stringify(body),
  }));
}

test("a phone can run commands only while the desktop switch is on, and can always stop its own", async () => {
  await updateMobileWriteAccess({ allowMobileCommandRuns: true });
  const { ownerForPhone } = await import("../../../../lib/server/chat-command-owner.ts");
  const { id } = runs.prepare(ownerForPhone(PHONE), review);

  await updateMobileWriteAccess({ allowMobileCommandRuns: false });
  for (const action of ["review", "approve", "attach", "input"]) {
    const refused = await call({ action, id, input: "x", sessionId: "chat", familiarId: "cody", projectId: "p", script: review.script });
    assert.equal(refused.status, 403, action);
    assert.equal(refused.headers.get("cache-control"), "no-store");
    const body = await refused.json();
    assert.match(body.error, /Allow commands from phone/);
    assert.equal(body.code, "phone_commands_off");
  }
  assert.equal(launches, 0);

  await updateMobileWriteAccess({ allowMobileCommandRuns: true });
  assert.equal((await (await call({ action: "attach", id })).json()).code, "not_started", "nothing has run yet");
  assert.equal((await call({ action: "approve", id })).status, 200);
  assert.equal(launches, 1);

  const otherPhone = await call({ action: "stop", id }, {}, OTHER_PHONE);
  assert.equal(otherPhone.status, 404, "another phone cannot reach this run");
  assert.equal(stops, 0);

  await updateMobileWriteAccess({ allowMobileCommandRuns: false });
  const stopped = await call({ action: "stop", id });
  assert.equal(stopped.status, 200, "turning the switch off must not strand a running command");
  assert.equal((await stopped.json()).exitCode, 137);
  assert.equal(stops, 1);
});

test("requests that are not from a verified phone are refused", async () => {
  await updateMobileWriteAccess({ allowMobileCommandRuns: true });
  for (const headers of [{ [MOBILE_ACCESS_HEADER]: "0" }, { [MOBILE_ACCESS_HEADER]: "", host: "127.0.0.1:3000" }] as Record<string, string>[]) {
    for (const action of ["approve", "stop"]) {
      assert.equal((await call({ action, id: "any" }, headers)).status, 403);
    }
  }
  assert.equal((await call({ action: "launch", id: "any" })).status, 400);
  const gone = await call({ action: "attach", id: "unknown" });
  assert.equal(gone.status, 404);
  assert.equal((await gone.json()).code, "gone");
});
