import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { beforeEach, test } from "node:test";
import type { OpenCovenSubmissionManifest } from "./opencoven-submissions.ts";

const home = await mkdtemp(path.join(os.tmpdir(), "submission-store-"));
const previousHome = process.env.COVEN_HOME;
process.env.COVEN_HOME = home;
const { loadOpenCovenSubmissions, saveOpenCovenSubmission } = await import("./opencoven-submission-store.ts");
const { submissionsStorePath } = await import("./server/opencoven-submissions-retained.ts");

beforeEach(() => rm(submissionsStorePath(), { force: true }));
test.after(async () => {
  if (previousHome === undefined) delete process.env.COVEN_HOME;
  else process.env.COVEN_HOME = previousHome;
  await rm(home, { recursive: true, force: true });
});

const manifest = (over: Partial<OpenCovenSubmissionManifest> = {}): OpenCovenSubmissionManifest => ({
  name: "Local", version: "1.0.0", description: "Runs here", type: "runtime",
  capabilities: [], requiredServices: [], permissions: {}, entrypoints: {}, ...over,
});
const runtime = (id: string): Partial<OpenCovenSubmissionManifest> => ({
  runtime: { id, invocation: "stdio", protocols: [], capabilities: [], healthCheck: {}, sandbox: { network: "restricted", filesystem: "workspace" } },
});

test("saving the same version again replaces it", async () => {
  await saveOpenCovenSubmission(manifest(runtime("local")));
  await saveOpenCovenSubmission(manifest({ ...runtime("local"), name: "Renamed", description: "Better" }));
  const saved = await loadOpenCovenSubmissions();
  assert.deepEqual(saved.map((item) => [item.name, item.description]), [["Renamed", "Better"]]);
});

test("another id, kind or version never replaces a saved entry", async () => {
  await saveOpenCovenSubmission(manifest(runtime("local")));
  await saveOpenCovenSubmission(manifest(runtime("remote")));
  await saveOpenCovenSubmission(manifest({ name: "local", type: "harness" }));
  await saveOpenCovenSubmission(manifest({ ...runtime("local"), version: "1.1.0" }));
  const saved = await loadOpenCovenSubmissions();
  assert.deepEqual(saved.map((item) => [item.type, item.runtime?.id ?? item.name, item.version]), [
    ["runtime", "local", "1.0.0"],
    ["runtime", "remote", "1.0.0"],
    ["harness", "local", "1.0.0"],
    ["runtime", "local", "1.1.0"],
  ]);
});

test("a broken entry is skipped and the readable ones still load", async () => {
  await writeFile(submissionsStorePath(), JSON.stringify({ submissions: [null, { name: "half" }, manifest()] }));
  assert.deepEqual((await loadOpenCovenSubmissions()).map((item) => item.name), ["Local"]);
  await writeFile(submissionsStorePath(), JSON.stringify({ submissions: "none" }));
  assert.deepEqual(await loadOpenCovenSubmissions(), []);
});
