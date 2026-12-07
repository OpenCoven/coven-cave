// Real probe/installer control flow with owned temp paths and injected process/download edges.
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { MANAGED_NODE_VERSION, nodeArchiveFor } from "../onboarding-prerequisites.ts";
import { installManagedNodeToolchain, managedNodePaths, probeManagedNodeToolchain } from "./managed-node-toolchain.ts";
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
async function scope(t: TestContext) {
  const home = await mkdtemp(path.join(tmpdir(), "c6303-probe-工具-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const options = { platform: "linux" as const, architecture: "x64", env: { NODE_ENV: "test" } as NodeJS.ProcessEnv, home };
  const paths = managedNodePaths(options.platform, options.architecture, options.env, home); assert.ok(paths);
  await mkdir(path.dirname(paths.node), { recursive: true }); await mkdir(path.dirname(paths.npmCli), { recursive: true });
  await writeFile(paths.node, "", { mode: 0o600 }); await writeFile(paths.npmCli, "", { mode: 0o600 });
  return { options, paths };
}
test("managed toolchain pre-abort refuses version process admission", async (t) => {
  const s = await scope(t); const c = new AbortController(); c.abort(); let calls = 0;
  const result = await probeManagedNodeToolchain({ ...s.options, signal: c.signal, exec: async () => { calls++; return { stdout: `v${MANAGED_NODE_VERSION}`, stderr: "" }; } });
  assert.equal(result.status, "unusable"); assert.equal(calls, 0);
});
test("managed toolchain retains its admitted signal and refuses npm after late Node completion", async (t) => {
  const s = await scope(t); const c = new AbortController(); const reason = new Error("owned version wait stopped"); let calls = 0, release!: (value: { stdout: string; stderr: string }) => void;
  const options = { ...s.options, signal: c.signal, exec: async () => { calls++; return calls === 1 ? new Promise<{ stdout: string; stderr: string }>((resolve) => { release = resolve; }) : { stdout: "11.0.0", stderr: "" }; } };
  const pending = probeManagedNodeToolchain(options); await turn(); options.signal = new AbortController().signal; c.abort(reason); release({ stdout: `v${MANAGED_NODE_VERSION}`, stderr: "" });
  const result = await pending; assert.equal(result.status, "unusable"); assert.equal(calls, 1);
  if (result.status === "unusable") assert.equal(result.detail, reason.message);
});
test("managed installer retains cancellation across its initial readiness probe", async (t) => {
  const s = await scope(t); const c = new AbortController(); let release!: () => void;
  const options = { ...s.options, signal: c.signal, dependencies: { probe: async () => { await new Promise<void>((resolve) => { release = resolve; }); return { status: "ready" as const, version: MANAGED_NODE_VERSION, paths: s.paths }; } } };
  const pending = installManagedNodeToolchain(options); await turn(); options.signal = new AbortController().signal; c.abort(); release();
  const result = await pending; assert.equal(result.ok, false); if (!result.ok) assert.match(result.detail, /cancel/i);
});
test("managed installer refuses ready publication after cancellation during final verification", async (t) => {
  const s = await scope(t); const c = new AbortController(); const artifact = nodeArchiveFor("linux", "x64"); assert.ok(artifact); let probes = 0;
  const options = { ...s.options, signal: c.signal,
    fetch: async () => { const response = new Response("owned archive"); Object.defineProperty(response, "url", { value: artifact.url }); return response; },
    dependencies: {
      probe: async () => { probes++; if (probes === 1) return { status: "missing" as const, paths: s.paths }; options.signal = new AbortController().signal; c.abort(); return { status: "ready" as const, version: MANAGED_NODE_VERSION, paths: s.paths }; },
      digest: () => artifact.sha256,
      extractArchive: async (_format: string, _archive: Buffer, destination: string) => { await mkdir(path.join(destination, `node-v${MANAGED_NODE_VERSION}-linux-x64`), { recursive: true }); },
    },
  };
  const result = await installManagedNodeToolchain(options);
  assert.equal(probes, 2); assert.equal(result.ok, false);
});

// Whole installer control flow, owned filesystem, controlled clock/timer delivery.
// A late fetch/body must not reach digest/extraction when the timer is delayed.
async function downloadHarness(t: TestContext) {
  const [{ createContext, runInContext }, { transformSync }, fs, fsPromises, crypto, util, envHelpers] = await Promise.all([
    import("node:vm"), import("esbuild"), import("node:fs"), import("node:fs/promises"), import("node:crypto"), import("node:util"), import("../child-spawn-env.ts"),
  ]);
  const home = await mkdtemp(path.join(tmpdir(), "c6303-download-工具-")); t.after(() => rm(home, { recursive: true, force: true }));
  const code = transformSync(fs.readFileSync(new URL("./managed-node-toolchain.ts", import.meta.url), "utf8"), { loader: "ts", format: "cjs" }).code;
  let elapsed = 0, digestCalls = 0, fetchCalls = 0, probeCalls = 0, extractionCalls = 0, cancelled = 0;
  const timers: number[] = [], timerCallbacks: Array<() => void> = [];
  const modules: Record<string, unknown> = {
    "node:child_process": { execFile: () => { throw new Error("Executable admission forbidden by download fixture"); } }, "node:crypto": crypto, "node:fs": fs, "node:fs/promises": fsPromises,
    "node:os": { homedir: () => home }, "node:path": path, "node:util": util,
    "../onboarding-prerequisites.ts": { MANAGED_NODE_VERSION, nodeArchiveFor }, "./managed-node-archive.ts": {}, "./owned-directory-write.ts": {}, "../child-spawn-env.ts": envHelpers,
  };
  const module = { exports: {} as { installManagedNodeToolchain: typeof installManagedNodeToolchain } };
  runInContext(code, createContext({ module, exports: module.exports, Buffer, Error, URL, AbortController, performance: { now: () => elapsed }, process: { platform: "linux", arch: "x64", env: {} }, setTimeout: (callback: () => void, ms: number) => { timers.push(ms); timerCallbacks.push(callback); return timers.length; }, clearTimeout: () => {}, require: (name: string) => { assert.ok(Object.hasOwn(modules, name), name); return modules[name]; } }));
  const paths = managedNodePaths("linux", "x64", { NODE_ENV: "test" }, home); assert.ok(paths); const artifact = nodeArchiveFor("linux", "x64"); assert.ok(artifact);
  return {
    run: (phase: "headers" | "body", timeout = 10, late = true) => module.exports.installManagedNodeToolchain({ platform: "linux", architecture: "x64", home, env: { NODE_ENV: "test" },
      fetch: async () => { fetchCalls++; if (phase === "headers" && late) elapsed = 10;
        let sent = false; const body = new ReadableStream<Uint8Array>({ pull(controller) { if (sent) { controller.close(); return; } sent = true; if (phase === "body" && late) elapsed = 10; controller.enqueue(new Uint8Array([1, 2, 3])); }, cancel() { cancelled++; } }, { highWaterMark: 0 });
        const response = new Response(body); Object.defineProperty(response, "url", { value: artifact.url }); return response;
      },
      dependencies: { downloadTimeoutMs: timeout, probe: async () => { probeCalls++; return { status: "missing", paths }; }, digest: () => { digestCalls++; return artifact.sha256; }, extractArchive: async () => { extractionCalls++; throw new Error("Owned fixture extraction admission reached"); } },
    }),
    runWithFetch: (fetcher: typeof fetch, signal?: AbortSignal) => module.exports.installManagedNodeToolchain({ platform: "linux", architecture: "x64", home, env: { NODE_ENV: "test" }, signal, fetch: fetcher,
      dependencies: { downloadTimeoutMs: 10, probe: async () => { probeCalls++; return { status: "missing", paths }; }, digest: () => { digestCalls++; return artifact.sha256; }, extractArchive: async () => { extractionCalls++; throw new Error("Owned fixture extraction admission reached"); } },
    }),
    fireTimeout: () => { assert.equal(timerCallbacks.length, 1); timerCallbacks[0]!(); },
    artifactUrl: artifact.url,
    advance: (ms: number) => { elapsed = ms; },
    counts: () => ({ digestCalls, fetchCalls, probeCalls, extractionCalls, cancelled, timers }),
  };
}
for (const phase of ["headers", "body"] as const) test(`managed download refuses late ${phase} before integrity when its timer has not fired`, async (t) => {
  const h = await downloadHarness(t); const result = await h.run(phase);
  assert.equal(result.ok, false); if (!result.ok) assert.equal(result.failure, "install_timeout");
  assert.equal(h.counts().digestCalls, 0); assert.equal(h.counts().extractionCalls, 0); assert.equal(h.counts().cancelled, 1);
});
for (const timeout of [0, -1, NaN, Infinity, 1.5, 2 ** 31]) test(`managed download rejects invalid timeout ${timeout} before admission`, async (t) => {
  const h = await downloadHarness(t); const result = await h.run("headers", timeout, false);
  assert.equal(result.ok, false); assert.equal(h.counts().fetchCalls, 0); assert.equal(h.counts().probeCalls, 0); assert.equal(h.counts().digestCalls, 0); assert.equal(h.counts().timers.length, 0);
});

for (const trigger of ["timeout", "caller-abort"] as const) for (const settlement of ["response", "rejection"] as const) test(`managed download ${trigger} leaves abort-ignoring headers and consumes late ${settlement}`, { timeout: 10000 }, async (t) => {
  const h = await downloadHarness(t), c = new AbortController(); let entered!: () => void, release!: (value: Response) => void, reject!: (reason: Error) => void, requestSignal: AbortSignal | undefined, cancellations = 0;
  const admission = new Promise<void>(resolve => { entered = resolve; });
  const pending = h.runWithFetch(async (_url, init) => { requestSignal = init?.signal ?? undefined; entered(); return new Promise<Response>((yes, no) => { release = yes; reject = no; }); }, c.signal);
  await admission; if (trigger === "timeout") h.fireTimeout(); else c.abort();
  const held = Symbol("still waiting for fetch"); let guard!: ReturnType<typeof setTimeout>;
  const observed = await Promise.race([pending, new Promise<typeof held>(resolve => { guard = setTimeout(() => resolve(held), 1000); })]); clearTimeout(guard);
  if (settlement === "response") {
    const response = new Response(new ReadableStream<Uint8Array>({ cancel() { cancellations++; return new Promise<void>(() => {}); } })); Object.defineProperty(response, "url", { value: h.artifactUrl }); release(response);
  } else reject(new Error("Owned late download rejection"));
  const result = await pending; await turn();
  assert.notEqual(observed, held, "Logical cancellation must not await ignored fetch settlement");
  assert.equal(result.ok, false); if (!result.ok) assert.equal(result.failure, trigger === "timeout" ? "install_timeout" : "unknown_failure");
  assert.equal(requestSignal?.aborted, true); assert.equal(cancellations, settlement === "response" ? 1 : 0);
  assert.equal(h.counts().digestCalls, 0); assert.equal(h.counts().extractionCalls, 0);
  assert.equal(getEventListeners(c.signal, "abort").length, 0); assert.equal(getEventListeners(requestSignal!, "abort").length, 0);
});
for (const refusal of ["status", "redirect"] as const) test(`managed download ${refusal} refusal cancels unread body without waiting for source settlement`, async (t) => {
  const h = await downloadHarness(t); let cancelled = 0;
  const response = new Response(new ReadableStream<Uint8Array>({ cancel() { cancelled++; return new Promise<void>(() => {}); } }), { status: refusal === "status" ? 503 : 200 });
  Object.defineProperty(response, "url", { value: refusal === "redirect" ? "https://owned.invalid/archive" : h.artifactUrl });
  const result = await h.runWithFetch(async () => response);
  assert.equal(result.ok, false); assert.equal(cancelled, 1); assert.equal(response.body?.locked, false);
  assert.equal(h.counts().digestCalls, 0); assert.equal(h.counts().extractionCalls, 0);
});

function ownedDownloadResponse(url: string, status = 200, location?: string, onCancel?: () => void) {
  const response = new Response(new ReadableStream<Uint8Array>({ start(c) { if (status === 200) { c.enqueue(new Uint8Array([1, 2, 3])); c.close(); } }, cancel() { onCancel?.(); return new Promise<void>(() => {}); } }), { status, headers: location === undefined ? {} : { location } });
  Object.defineProperty(response, "url", { value: url }); return response;
}
for (const status of [301, 302, 303, 307, 308]) test(`managed download preserves approved ${status} redirect without automatic following`, async (t) => {
  const h = await downloadHarness(t); const calls: Array<{ url: string; mode?: RequestRedirect }> = []; let cancelled = 0;
  await h.runWithFetch(async (input, init) => { const url = String(input); calls.push({ url, mode: init?.redirect }); return calls.length === 1 ? ownedDownloadResponse(url, status, "?owned=next", () => { cancelled++; }) : ownedDownloadResponse(url); });
  assert.deepEqual(calls, [{ url: h.artifactUrl, mode: "manual" }, { url: h.artifactUrl + "?owned=next", mode: "manual" }]);
  assert.equal(cancelled, 1); assert.equal(h.counts().digestCalls, 1); assert.equal(h.counts().extractionCalls, 1);
});
for (const kind of ["off-host", "http", "non-default-port", "credentials", "file", "off-manifest-path"] as const) test(`managed download refuses unapproved redirect target ${kind} before another request`, async (t) => {
  const h = await downloadHarness(t); const requested: string[] = []; let cancelled = 0;
  const target = kind === "off-host" ? h.artifactUrl.replace("nodejs.org", "owned.invalid") : kind === "http" ? h.artifactUrl.replace("https:", "http:") : kind === "non-default-port" ? h.artifactUrl.replace("nodejs.org", "nodejs.org:444") : kind === "credentials" ? h.artifactUrl.replace("https://", "https://user:pass@") : kind === "file" ? "file:///owned/archive" : "https://nodejs.org/archive";
  await h.runWithFetch(async (input, init) => {
    requested.push(String(input));
    // Model automatic fetch following so an approved final URL cannot erase
    // the unapproved intermediate visit. Every visit remains synthetic.
    if (init?.redirect !== "manual") { requested.push(target); return ownedDownloadResponse(h.artifactUrl); }
    return ownedDownloadResponse(String(input), 302, target, () => { cancelled++; });
  });
  assert.deepEqual(requested, [h.artifactUrl]); assert.equal(cancelled, 1);
  assert.equal(h.counts().digestCalls, 0); assert.equal(h.counts().extractionCalls, 0);
});
test("managed download rejects redirect without Location and releases its body", async (t) => {
  const h = await downloadHarness(t); let calls = 0, cancelled = 0;
  const result = await h.runWithFetch(async input => { calls++; return ownedDownloadResponse(String(input), 302, undefined, () => { cancelled++; }); });
  assert.equal(result.ok, false); assert.equal(calls, 1); assert.equal(cancelled, 1); assert.equal(h.counts().digestCalls, 0);
});
for (const terminal of ["at-limit", "past-limit"] as const) test(`managed download ${terminal} preserves the existing twenty-redirect ceiling`, async (t) => {
  const h = await downloadHarness(t); let calls = 0, cancelled = 0;
  await h.runWithFetch(async input => { calls++; return terminal === "at-limit" && calls === 21 ? ownedDownloadResponse(String(input)) : ownedDownloadResponse(String(input), 302, `?owned=${calls}`, () => { cancelled++; }); });
  assert.equal(calls, 21); assert.equal(cancelled, terminal === "at-limit" ? 20 : 21);
  assert.equal(h.counts().digestCalls, terminal === "at-limit" ? 1 : 0);
});
test("managed download shares its deadline across approved redirects", async (t) => {
  const h = await downloadHarness(t); let calls = 0, cancelled = 0;
  const result = await h.runWithFetch(async input => { calls++; h.advance(calls === 1 ? 6 : 10); return calls === 1 ? ownedDownloadResponse(String(input), 302, "?owned=late", () => { cancelled++; }) : ownedDownloadResponse(String(input), 302, "?owned=never", () => { cancelled++; }); });
  assert.equal(result.ok, false); if (!result.ok) assert.equal(result.failure, "install_timeout");
  assert.equal(calls, 2); assert.equal(cancelled, 2); assert.equal(h.counts().digestCalls, 0);
});
