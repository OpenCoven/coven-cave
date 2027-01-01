import assert from "node:assert/strict";
import { readChatSse as readSse } from "../../../../lib/testing/chat-sse-response.ts";
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Project grants on an Antigravity CLI turn (#6853), through the real chat
// route and a fake `agy` that records its argv:
// - a direct or group Write grant becomes `--add-dir`; a Read grant never does;
// - Read only adds AGY's deny settings;
// - a Full access turn in a folder granted Read is refused before AGY starts;
// - a Write grant over Cave's private state (here through a group) is refused
//   before AGY starts, naming the grant, as Claude's scoped write refuses it.
if (process.platform === "win32") {
  console.log("route-agy grants integration skipped on Windows (POSIX fake launcher)");
  process.exit(0);
}

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../../lib/fixtures/agy");
const home = await mkdtemp(path.join(homedir(), "cave-agy-grants-"));
const bin = path.join(home, "bin");
const primary = path.join(home, "primary");
const direct = path.join(home, "direct-write");
const groupWrite = path.join(home, "group-write");
const groupRead = path.join(home, "group-read");
const argvLog = path.join(home, "argv.jsonl");
for (const dir of [bin, primary, direct, groupWrite, groupRead]) await mkdir(dir, { recursive: true });

const previous = {
  COVEN_HOME: process.env.COVEN_HOME,
  COVEN_CAVE_HOME: process.env.COVEN_CAVE_HOME,
  AGY_BIN: process.env.AGY_BIN,
  AGY_ARGV_LOG: process.env.AGY_ARGV_LOG,
};
process.env.COVEN_HOME = home;
process.env.COVEN_CAVE_HOME = path.join(home, "cave");
process.env.AGY_ARGV_LOG = argvLog;
await mkdir(process.env.COVEN_CAVE_HOME, { recursive: true });

const launcher = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
const read = (name) => fs.readFileSync(path.join(${JSON.stringify(fixtures)}, "1.5.27-" + name), "utf8");
if (args[0] === "--version") { process.stdout.write("1.5.27\\n"); process.exit(0); }
if (args[0] === "usage") { process.stdout.write(read("usage.json")); process.exit(0); }
if (args[0] === "models") { process.stdout.write(read("models.stdout.txt")); process.exit(0); }
fs.appendFileSync(process.env.AGY_ARGV_LOG, JSON.stringify(args) + "\\n");
process.stdout.write(read("turn-tools.stream.jsonl"));
`;
await writeFile(path.join(bin, "agy"), launcher, { mode: 0o755 });
process.env.AGY_BIN = path.join(bin, "agy");

async function argvCalls(): Promise<string[][]> {
  try {
    return (await readFile(argvLog, "utf8")).split("\n").filter(Boolean).map((line) => JSON.parse(line));
  } catch {
    return [];
  }
}

const addDirs = (argv: string[]) => argv.flatMap((arg, index) => (argv[index - 1] === "--add-dir" ? [arg] : []));

try {
  const { saveConfig } = await import("@/lib/cave-config");
  const { createProject } = await import("@/lib/cave-projects");
  const { grantProjectToFamiliar } = await import("@/lib/project-permissions");
  const { resetAgyPreflightCache } = await import("@/lib/agy-bin");
  const { POST } = await import("./route.ts");
  await saveConfig({ familiars: { lyra: { harness: "agy", display_name: "Lyra" } } });
  resetAgyPreflightCache();

  const primaryProject = await createProject({ name: "Primary", root: primary });
  const directProject = await createProject({ name: "Direct write", root: direct });
  const groupWriteProject = await createProject({ name: "Group write", root: groupWrite });
  const groupReadProject = await createProject({ name: "Group read", root: groupRead });
  await grantProjectToFamiliar({ familiarId: "lyra", projectId: primaryProject.id, source: "human", access: "write" });
  await grantProjectToFamiliar({ familiarId: "lyra", projectId: directProject.id, source: "human", access: "write" });

  const permissionsFile = path.join(process.env.COVEN_CAVE_HOME, "project-permissions.json");
  const at = "2026-12-10T00:00:00.000Z";
  const setGroupGrants = async (projectGrants: Array<{ projectId: string; access: "read" | "write" }>) => {
    const file = JSON.parse(await readFile(permissionsFile, "utf8"));
    file.accessGroups = [{ id: "researchers", name: "Researchers", memberFamiliarIds: ["lyra"],
      projectGrants: projectGrants.map((grant) => ({ ...grant, grantedAt: at })), createdAt: at, updatedAt: at }];
    await writeFile(permissionsFile, JSON.stringify(file));
  };
  await setGroupGrants([
    { projectId: groupWriteProject.id, access: "write" },
    { projectId: groupReadProject.id, access: "read" },
  ]);

  const send = (body: Record<string, unknown>) => POST(new Request("http://localhost/api/chat/send", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ familiarId: "lyra", projectRoot: primary, prompt: "list the files", ...body }),
  }));
  const same = async (a: string, b: string) => (await realpath(a)) === (await realpath(b));
  const includesDir = async (dirs: string[], target: string) => {
    for (const dir of dirs) if (await same(dir, target)) return true;
    return false;
  };

  // Full access: direct and group Write grants become --add-dir; a Read grant does not.
  const full = await readSse(await send({}));
  assert.ok(full.events.some((event) => event.kind === "done"), full.body);
  const fullArgs = (await argvCalls()).at(-1);
  assert.ok(fullArgs, "AGY started");
  const fullDirs = addDirs(fullArgs);
  assert.ok(await includesDir(fullDirs, direct), "a direct Write grant becomes --add-dir");
  assert.ok(await includesDir(fullDirs, groupWrite), "a group Write grant becomes --add-dir");
  assert.ok(!(await includesDir(fullDirs, groupRead)), "a group Read grant never becomes --add-dir");
  assert.ok(!(await includesDir(fullDirs, primary)), "the working directory is not repeated as --add-dir");
  assert.ok(!fullArgs.includes("--settings"), "Full access has no deny rules");
  assert.deepEqual(fullArgs.slice(fullArgs.indexOf("--mode"), fullArgs.indexOf("--mode") + 2), ["--mode", "accept-edits"]);

  // Read only: AGY's deny rules for every write and command.
  await readSse(await send({ permissionMode: "read" }));
  const readArgs = (await argvCalls()).at(-1);
  assert.ok(readArgs, "AGY started");
  const settings = JSON.parse(readArgs[readArgs.indexOf("--settings") + 1]);
  assert.ok(JSON.stringify(settings).includes("write_file(*)") && JSON.stringify(settings).includes("command(*)"),
    "Read only denies every write and command");
  assert.ok(!(await includesDir(addDirs(readArgs), groupRead)));

  // A folder granted Read through the group: Full access is refused before AGY starts.
  const beforeReadOnly = (await argvCalls()).length;
  const readOnlyFull = await send({ projectRoot: groupRead });
  assert.equal(readOnlyFull.status, 403);
  assert.equal((await readOnlyFull.json()).code, "project_write_access_required");
  assert.equal((await argvCalls()).length, beforeReadOnly, "AGY never started");
  // ...and Read only in it starts.
  const readOnlyRead = await readSse(await send({ projectRoot: groupRead, permissionMode: "read" }));
  assert.ok(readOnlyRead.events.some((event) => event.kind === "done"), readOnlyRead.body);
  assert.equal((await argvCalls()).length, beforeReadOnly + 1);

  // A group Write grant over Cave's private state: refused, naming the group.
  const stateProject = await createProject({ name: "Cave state", root: process.env.COVEN_CAVE_HOME });
  await setGroupGrants([
    { projectId: groupWriteProject.id, access: "write" },
    { projectId: stateProject.id, access: "write" },
  ]);
  const beforeState = (await argvCalls()).length;
  const overlapped = await send({});
  assert.equal(overlapped.status, 409);
  const refusal = await overlapped.json();
  assert.equal(refusal.code, "scoped_write_unavailable");
  assert.equal(refusal.reason, "cave_private_state_overlap");
  assert.equal(refusal.overlap.projectId, stateProject.id);
  assert.deepEqual(refusal.overlap.groups, [{ id: "researchers", name: "Researchers" }]);
  assert.match(refusal.error, /through the Researchers access group/);
  assert.equal((await argvCalls()).length, beforeState, "AGY never started");
  // Read only cannot write, so it still starts.
  const stateRead = await readSse(await send({ permissionMode: "read" }));
  assert.ok(stateRead.events.some((event) => event.kind === "done"), stateRead.body);
  assert.equal((await argvCalls()).length, beforeState + 1);
  // Narrowing the group's grant to Read restores Full access.
  await setGroupGrants([
    { projectId: groupWriteProject.id, access: "write" },
    { projectId: stateProject.id, access: "read" },
  ]);
  const narrowed = await readSse(await send({}));
  assert.ok(narrowed.events.some((event) => event.kind === "done"), narrowed.body);
  const narrowedArgs = (await argvCalls()).at(-1);
  assert.ok(narrowedArgs, "AGY started");
  assert.ok(!(await includesDir(addDirs(narrowedArgs), process.env.COVEN_CAVE_HOME)));

  console.log("route-agy grants integration tests passed");
} finally {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  await rm(home, { recursive: true, force: true });
}
