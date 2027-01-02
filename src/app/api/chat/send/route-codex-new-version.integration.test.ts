// @ts-nocheck
// A Codex release Cave has never heard of, through the real send route (#7388):
// Cave checks it, uses it directly, and goes back to Coven if a real reply turns
// out to be unreadable.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fakeCodexCliSource } from "@/lib/testing/fake-codex-cli";

const home = await mkdtemp(path.join(tmpdir(), "cave-codex-new-"));
const bin = path.join(home, "bin");
const projectRoot = path.join(home, "project");
const codexLog = path.join(home, "codex.jsonl");
const covenLog = path.join(home, "coven.jsonl");
const modeFile = path.join(home, "mode");
for (const dir of [bin, projectRoot]) await mkdir(dir, { recursive: true });
Object.assign(process.env, {
  HOME: home,
  COVEN_HOME: path.join(home, "coven"),
  COVEN_CAVE_HOME: path.join(home, "cave"),
  PATH: `${bin}${path.delimiter}${path.dirname(process.execPath)}`,
  SHELL: path.join(home, "no-shell"),
  // This test is about the decision, not about how fast a busy computer starts
  // the stand-in.
  COVEN_CODEX_PROBE_TIMEOUT_MS: "120000",
});
if (process.platform === "win32") {
  process.env.USERPROFILE = home;
  delete process.env.Path;
}
for (const name of ["COVEN_SOCKET", "COVEN_CAVE_WARM_WORKERS", "COVEN_CAVE_CODEX_APP_SERVER", "COVEN_CAVE_CODEX_SELF_CHECK"]) delete process.env[name];

const programs = {
  codex: fakeCodexCliSource({ version: "0.999.0", modeFile, logFile: codexLog }),
  coven: `const args = process.argv.slice(2);
if (args.includes("--help")) { console.log("--model --permission --add-dir --stream-json"); process.exit(0); }
if (args[0] === "adapter") { console.log(JSON.stringify([{ id: "codex", executable: "codex", available: true }])); process.exit(0); }
if (args[0] === "run") {
  require("node:fs").appendFileSync(${JSON.stringify(covenLog)}, "run\\n");
  const session_id = "coven-session";
  console.log(JSON.stringify({ type: "system", subtype: "init", session_id }));
  console.log(JSON.stringify({ type: "assistant", session_id, message: { content: [{ type: "text", text: "coven reply" }] } }));
  console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, session_id }));
}
process.exit(0);
`,
};
// Cave doesn't judge a program written in the last two seconds.
const earlier = new Date(Date.now() - 60_000);
for (const [name, source] of Object.entries(programs)) {
  const js = path.join(bin, `${name}-fixture.cjs`);
  const file = path.join(bin, process.platform === "win32" ? `${name}.cmd` : name);
  await writeFile(js, source);
  await writeFile(
    file,
    process.platform === "win32" ? `@"${process.execPath}" "${js}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${js}" "$@"\n`,
    { mode: 0o755 },
  );
  await utimes(js, earlier, earlier);
  await utimes(file, earlier, earlier);
  process.env[`${name.toUpperCase()}_BIN`] = file;
}

const { saveConfig } = await import("@/lib/cave-config");
const { createProject } = await import("@/lib/cave-projects");
const { grantProjectToFamiliar } = await import("@/lib/project-permissions");
const { drainWarmCodexWorkers } = await import("@/lib/server/codex-app-server-pool");
const { directTransportReasoningGates } = await import("@/lib/server/direct-transport-reasoning-gates");
const { readChatSse } = await import("@/lib/testing/chat-sse-response");
const { POST } = await import("./route.ts");

const lines = async (file) => (await readFile(file, "utf8").catch(() => "")).split("\n").filter(Boolean);
const launches = async () => (await lines(codexLog)).map((line) => JSON.parse(line));
const gates = (resumeSessionId = null) => directTransportReasoningGates({ familiarId: "cody", harness: "codex", resumeSessionId });

try {
  await saveConfig({ familiars: { cody: { harness: "codex" } } });
  const project = await createProject({ name: "New Codex", root: projectRoot });
  await grantProjectToFamiliar({ familiarId: "cody", projectId: project.id, source: "human", access: "write" });
  const send = async () => {
    const response = await POST(new Request("http://localhost/api/chat/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ familiarId: "cody", prompt: "hello", projectRoot }),
    }));
    assert.equal(response.status, 200);
    const { events } = await readChatSse(response);
    return {
      text: events.filter((event) => event.kind === "assistant_chunk").map((event) => event.text).join(""),
      notice: events.find((event) => event.kind === "progress" && event.id === "codex-compatibility"),
    };
  };

  // Opening a chat asks what the menu may offer, which is enough to check it.
  assert.deepEqual(await gates(), { codex: true, codexSpeed: true, copilot: false }, "Thinking and Speed are offered");
  const checks = (await launches()).filter((launch) => launch.checking).length;
  assert.equal(checks, 3, "one new turn, one resumed turn and one warm turn");

  const first = await send();
  assert.match(first.text, /warm reply/, "the reply comes straight from the warm Codex server");
  assert.equal(first.notice, undefined, "nothing to warn about");
  assert.deepEqual(await lines(covenLog), []);
  assert.equal((await launches()).filter((launch) => launch.checking).length, checks, "the version isn't checked again");

  // Real replies change shape in a way the check didn't show.
  await writeFile(modeFile, "renamed-live");
  const unreadable = await send();
  assert.match(unreadable.text, /^Codex finished without sending a reply/);
  assert.match(unreadable.notice?.label ?? "", /unrecognized protocol event/);

  const next = await send();
  assert.match(next.text, /coven reply/, "the next message goes through Coven");
  assert.equal(next.notice?.detail, "unsupported-version");
  assert.deepEqual(await gates(), { codex: false, codexSpeed: false, copilot: false });
} finally {
  await drainWarmCodexWorkers();
  await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}

console.log("route-codex-new-version.integration.test.ts: ok");
