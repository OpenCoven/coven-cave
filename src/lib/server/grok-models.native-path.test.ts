import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { listGrokModels } from "./grok-models.ts";

// Real production spawn and launch adapter, but only an owned no-descendant executable.
// This POSIX shebang fixture does not qualify Windows, containment or provider behavior.
test("Grok native discovery preserves literal unusual paths, argv and supplied environment", { skip: process.platform === "win32", timeout: 15_000 }, async (t) => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "c6303-grok-path-")));
  const cwd = path.join(root, 'cwd 工具 ; $(literal) "quote"');
  const home = path.join(root, 'home 工具 ; $(literal) "quote"');
  await mkdir(cwd); await mkdir(home);
  const executable = path.join(root, 'grok 工具 ; $(literal) "quote"');
  const receiptPath = path.join(root, "child-receipt.json");
  assert.ok(!/[\r\n]/.test(process.execPath));
  const fixture = `#!${process.execPath}\nconst fs = require("node:fs");\nfs.writeFileSync(process.env.C6303_RECEIPT, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), execPath: process.execPath, home: process.env.HOME, marker: process.env.C6303_MARKER, ambient: process.env.C6303_AMBIENT_CANARY ?? null, environmentKeys: Object.keys(process.env).sort() }), { flag: "wx" });\nprocess.stdout.write("Default model: grok-owned\\n\\nAvailable models:\\n  * grok-owned (default)\\n");\n`;
  await writeFile(executable, fixture, { flag: "wx", mode: 0o700 }); await chmod(executable, 0o700);
  const originalCwd = process.cwd(), originalCanary = process.env.C6303_AMBIENT_CANARY;
  process.env.C6303_AMBIENT_CANARY = "synthetic-parent-only";
  try {
    process.chdir(cwd);
    const models = await listGrokModels("owned-native-fixture", {
      binary: () => executable,
      timeoutMs: 5_000,
      env: () => ({ NODE_ENV: "test", HOME: home, PATH: "/usr/bin:/bin", LANG: "C", LC_ALL: "C", C6303_RECEIPT: receiptPath, C6303_MARKER: "synthetic-child-only" }),
    });
    assert.deepEqual(models, [{ id: "grok-owned", label: "grok-owned (default)" }]);
    const receipt = JSON.parse(await readFile(receiptPath, "utf8"));
    assert.deepEqual(receipt.argv, ["--no-auto-update", "models"]);
    assert.equal(receipt.cwd, await realpath(cwd)); assert.equal(receipt.home, home);
    assert.equal(receipt.execPath, await realpath(process.execPath));
    assert.equal(receipt.marker, "synthetic-child-only"); assert.equal(receipt.ambient, null);
    const supplied = ["NODE_ENV", "HOME", "PATH", "LANG", "LC_ALL", "C6303_RECEIPT", "C6303_MARKER"];
    const osAdded = receipt.environmentKeys.filter((key: string) => !supplied.includes(key));
    assert.deepEqual(osAdded.filter((key: string) => key !== "__CF_USER_TEXT_ENCODING"), []);
    t.diagnostic(JSON.stringify({ root, executable, fixtureSha256: createHash("sha256").update(fixture).digest("hex"), receipt, osAdded, retained: "Owned fixture and receipt preserved for #6303 evidence" }));
  } finally {
    process.chdir(originalCwd);
    if (originalCanary === undefined) delete process.env.C6303_AMBIENT_CANARY;
    else process.env.C6303_AMBIENT_CANARY = originalCanary;
  }
});

for (const cause of ["cancel", "timeout"] as const) {
  test(`Grok native ${cause} refuses a catalog printed during cooperative TERM`, { skip: process.platform === "win32", timeout: 15_000 }, async (t) => {
    const root = await realpath(await mkdtemp(path.join(tmpdir(), "c6303-grok-stop-")));
    const home = path.join(root, "home 工具"); await mkdir(home);
    const executable = path.join(root, "owned grok 工具"), readyPath = path.join(root, "ready.json"), termPath = path.join(root, "term.json");
    const fixture = `#!${process.execPath}\nconst fs = require("node:fs");\nprocess.on("SIGTERM", () => { fs.writeFileSync(process.env.C6303_TERM, JSON.stringify({ pid: process.pid, received: "SIGTERM" }), { flag: "wx" }); process.stdout.write("Default model: grok-late\\n\\nAvailable models:\\n  * grok-late (default)\\n", () => process.exit(0)); });\nsetTimeout(() => { fs.writeFileSync(process.env.C6303_FALLBACK, "fallback", { flag: "wx" }); process.exit(0); }, 4000);\nfs.writeFileSync(process.env.C6303_READY + ".tmp", JSON.stringify({ pid: process.pid }), { flag: "wx" }); fs.renameSync(process.env.C6303_READY + ".tmp", process.env.C6303_READY);\n`;
    await writeFile(executable, fixture, { flag: "wx", mode: 0o700 });
    let closed: Promise<{ code: number | null; signal: NodeJS.Signals | null }> | undefined, spawnedPid: number | undefined;
    const observedSpawn = ((...args: Parameters<typeof spawn>) => {
      const child = spawn(...args); spawnedPid = child.pid;
      closed = new Promise((resolve, reject) => { child.once("close", (code, signal) => resolve({ code, signal })); child.once("error", reject); });
      return child;
    }) as typeof spawn;
    const controller = new AbortController(), started = performance.now();
    const pending = listGrokModels("owned-cooperative-fixture", {
      signal: controller.signal, spawnImpl: observedSpawn, binary: () => executable, timeoutMs: cause === "timeout" ? 1000 : 3000,
      env: () => ({ NODE_ENV: "test", HOME: home, PATH: "/usr/bin:/bin", LANG: "C", LC_ALL: "C", C6303_READY: readyPath, C6303_TERM: termPath, C6303_FALLBACK: path.join(root, "fallback.json") }),
    });
    assert.ok(closed);
    let ready: { pid: number } | undefined;
    const readyDeadline = performance.now() + 3000;
    while (!ready && performance.now() < readyDeadline) {
      try { ready = JSON.parse(await readFile(readyPath, "utf8")); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      if (!ready) await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.ok(ready, "owned child must install its signal handler and report readiness");
    assert.equal(ready.pid, spawnedPid);
    if (cause === "cancel") controller.abort();
    assert.deepEqual(await pending, []);
    const elapsedMs = performance.now() - started, close = await closed;
    assert.deepEqual(close, { code: 0, signal: null });
    const term = JSON.parse(await readFile(termPath, "utf8"));
    assert.deepEqual(term, { pid: spawnedPid, received: "SIGTERM" });
    await assert.rejects(readFile(path.join(root, "fallback.json")), { code: "ENOENT" });
    t.diagnostic(JSON.stringify({ root, executable, cause, fixtureSha256: createHash("sha256").update(fixture).digest("hex"), ready, term, elapsedMs, close, retained: "Owned no-descendant fixture and receipts preserved; no general cleanup proof" }));
  });
}
