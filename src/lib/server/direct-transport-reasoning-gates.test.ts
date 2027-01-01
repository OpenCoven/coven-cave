import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const home = await mkdtemp(path.join(tmpdir(), "reasoning-gates-"));
const settings: Record<string, string> = {
  HOME: home,
  USERPROFILE: home,
  COVEN_HOME: path.join(home, "coven"),
  COVEN_CAVE_HOME: path.join(home, "cave"),
};
const before = Object.fromEntries([...Object.keys(settings), "CODEX_BIN"].map((key) => [key, process.env[key]]));
Object.assign(process.env, settings);
after(async () => {
  for (const [key, value] of Object.entries(before)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await rm(home, { recursive: true, force: true });
});
const { codexReasoningForwardable, directTransportReasoningGates } = await import("./direct-transport-reasoning-gates.ts");

async function installCodex(name: string, execHelp: string, resumeHelp: string) {
  const file = path.join(home, name);
  await writeFile(file, [
    `#!${process.execPath}`,
    "const args = process.argv.slice(2).join(' ');",
    "if (args.includes('--version')) console.log('codex-cli 0.145.0');",
    `else if (args === 'exec --help') console.log(${JSON.stringify(execHelp)});`,
    `else if (args === 'exec resume --help') console.log(${JSON.stringify(resumeHelp)});`,
  ].join("\n"), { mode: 0o755 });
  process.env.CODEX_BIN = file;
}
const gates = (harness: string, resumeSessionId: string | null = null) =>
  directTransportReasoningGates({ familiarId: "nova", harness, resumeSessionId });
const none = { codex: false, copilot: false };
const posix = { skip: process.platform === "win32" && "needs an executable script" };

test("a new chat and a resumed one are judged by their own Codex options", () => {
  const capabilities = { jsonEvents: true, resume: true, config: true, resumeConfig: false };
  assert.equal(codexReasoningForwardable(capabilities, false), true);
  assert.equal(codexReasoningForwardable(capabilities, true), false);
  assert.equal(codexReasoningForwardable(null, false), false);
});

test("Thinking is offered for a new Codex chat but not for a resume that cannot take it", posix, async () => {
  await installCodex("codex-fresh-only", "--json resume --model --config --sandbox", "--json --model");
  assert.deepEqual(await gates("codex"), { codex: true, copilot: false });
  assert.deepEqual(await gates("codex", "thread-1"), none);
});

test("Thinking is offered for a resume when Codex can take it", posix, async () => {
  await installCodex("codex-both", "--json resume --model --config --sandbox", "--json --model --config");
  assert.deepEqual(await gates("codex", "thread-1"), { codex: true, copilot: false });
});

test("Thinking is not offered when Codex lacks the option, and other runtimes never claim it", posix, async () => {
  await installCodex("codex-old", "--json resume --model", "--json --model");
  assert.deepEqual(await gates("codex"), none);
  assert.deepEqual(await gates("claude"), none);
});
