import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createDevServerMonitor, parseFootprint, parseProcStatus, readTotalMemory } from "./dev-server-monitor.ts";

const GB = 1024 ** 3;
const MB = 1024 ** 2;

function harness(totalBytes: number | null = 3 * GB) {
  const warnings: string[] = [];
  const state = { totalBytes };
  const monitor = createDevServerMonitor({
    readTotal: async () => state.totalBytes,
    heapUsed: () => 1.1 * GB,
    warn: (line) => warnings.push(line),
  });
  return { monitor, state, warnings };
}

test("reads the footprint macOS reports, swapped memory included", () => {
  assert.equal(parseFootprint("node [42533]: 64-bit    Footprint: 4504 MB (16384 bytes per page)"), 4504 * MB);
  assert.equal(parseFootprint("node [1]: 64-bit    Footprint: 150 GB (16384 bytes per page)"), 150 * GB);
  assert.equal(parseFootprint("footprint: no such process"), null);
});

test("adds swapped memory to resident memory on Linux", () => {
  assert.equal(parseProcStatus("VmRSS:\t 4194304 kB\nVmSwap:\t 8388608 kB\n"), 12 * GB);
  assert.equal(parseProcStatus("VmRSS:\t 1024 kB\n"), MB);
  assert.equal(parseProcStatus("Name: node\n"), null);
});

test("measures this process", async () => {
  const total = await readTotalMemory();
  assert.ok(total !== null && total > 10 * MB && total < 64 * GB, `got ${total}`);
});

test("a healthy server logs nothing", async () => {
  const { monitor, warnings } = harness();
  monitor.noteLiveReload("page-a", "Browser");
  await monitor.check();
  assert.deepEqual(warnings, []);
});

test("warns with the total, what JavaScript uses, and what to do", async () => {
  const { monitor, warnings } = harness(150.6 * GB);
  await monitor.check();
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /^\[dev-monitor\] /);
  assert.match(warnings[0], /150\.6 GB/);
  assert.match(warnings[0], /JavaScript 1\.1 GB/);
  assert.match(warnings[0], /Restart it/);
});

test("an unreadable total is not reported as a problem", async () => {
  const { monitor, warnings } = harness(null);
  await monitor.check();
  assert.deepEqual(warnings, []);
});

test("names the browser when one page keeps reconnecting", async () => {
  const { monitor, warnings } = harness();
  for (let i = 0; i < 300; i += 1) monitor.noteLiveReload("page-a", "Aperitif/1.0");
  monitor.noteLiveReload("page-b", "Other/2.0");
  await monitor.check();
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /300 live-reload connections/);
  assert.match(warnings[0], /"Aperitif\/1\.0"/);
  assert.doesNotMatch(warnings[0], /Other/);
});

test("many separate page loads are not a reconnect loop", async () => {
  const { monitor, warnings } = harness();
  for (let i = 0; i < 300; i += 1) monitor.noteLiveReload(`page-${i}`, "Browser");
  await monitor.check();
  assert.deepEqual(warnings, []);
});

test("each check starts a new count", async () => {
  const { monitor, warnings } = harness();
  for (let round = 0; round < 3; round += 1) {
    for (let i = 0; i < 15; i += 1) monitor.noteLiveReload("page-a", "Browser");
    await monitor.check();
  }
  assert.deepEqual(warnings, []);
});

test("a browser name cannot write its own log lines", async () => {
  const { monitor, warnings } = harness();
  for (let i = 0; i < 300; i += 1) monitor.noteLiveReload("page-a", `Bad\u001b[31m\n[dev-monitor] forged ${"x".repeat(500)}`);
  await monitor.check();
  assert.doesNotMatch(warnings[0], /[\u0000-\u001f]/);
  assert.ok(warnings[0].length < 400);
});

test("pages it tracks are bounded", async () => {
  const { monitor } = harness();
  for (let i = 0; i < 5_000; i += 1) monitor.noteLiveReload(`page-${i}`, "Browser");
  assert.ok(monitor.trackedPages() <= 500);
});

test("only a development server runs it, and it never holds the process open", () => {
  const server = readFileSync(new URL("../../../server.ts", import.meta.url), "utf8");
  assert.match(server, /const devServerMonitor = dev && HEAP_MONITOR_ENABLED \? createDevServerMonitor\(\) : null;/);
  assert.match(server, /if \(pathname === "\/_next\/hmr"\) devServerMonitor\?\.noteLiveReload\(/);
  assert.match(server, /setInterval\(\(\) => void devServerMonitor\.check\(\), HEAP_MONITOR_INTERVAL_MS\)\.unref\(\);/);
});
