import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after, beforeEach } from "node:test";

import type { ResearchSourceRef } from "../research-missions.ts";
import { XApiError, type NormalizedXPost } from "../x-api.ts";
import type { SavedXSource } from "./x-sources.ts";

const root = await mkdtemp(path.join(tmpdir(), "x-runtime-"));
const savedEnv = { home: process.env.COVEN_HOME, missions: process.env.COVEN_RESEARCH_MISSIONS_DIR };
process.env.COVEN_HOME = path.join(root, "home");
process.env.COVEN_RESEARCH_MISSIONS_DIR = path.join(root, "missions");
const { hydrateMissionXSources, mergeXSourceRefs, xSourceLedgerRef } = await import("./research-mission-x-runtime.ts");

const mission = { id: "tides", familiarId: "nova" };
const workspace = path.join(root, "missions", mission.id);
const runtime = path.join(workspace, "runtime", "x");
const files = (): Promise<string[]> => readdir(runtime).catch(() => []);

const source = (postId: string, over: Partial<SavedXSource> = {}): SavedXSource => ({
  id: `saved-${postId}`,
  familiarId: "nova",
  postId,
  canonicalUrl: `https://x.com/harbor/status/${postId}`,
  originalUrl: `https://x.com/harbor/status/${postId}`,
  note: " spring tide ",
  tags: [],
  addedAt: "2026-03-01T00:00:00.000Z",
  updatedAt: "2026-03-01T00:00:00.000Z",
  attachedMissionIds: [mission.id],
  availability: "available",
  ...over,
});
const post = (id: string): NormalizedXPost => ({
  id,
  canonicalUrl: `https://x.com/renamed/status/${id}`,
  text: `Body of ${id}`,
  author: { id: "7", username: "renamed" },
  createdAt: "2026-03-01T00:00:00.000Z",
});

function x(sources: SavedXSource[], lookup: (postId: string) => NormalizedXPost = post) {
  const calls: string[] = [];
  return {
    calls,
    listSavedXSources: async () => sources,
    getCachedXPost: async () => null,
    cacheNormalizedXPosts: async () => {},
    markXPostAvailability: async (postId: string, availability: string) => { calls.push(`${postId} ${availability}`); },
    requireXResearchCapability: async () => { calls.push("capability"); },
    lookupXPost: async (_familiarId: string, postId: string) => lookup(postId),
  };
}

beforeEach(async () => {
  await rm(workspace, { recursive: true, force: true });
  await mkdir(runtime, { recursive: true });
  await writeFile(path.join(runtime, "x-post-1.md"), "left over from an earlier run");
});

after(async () => {
  for (const [key, value] of [["COVEN_HOME", savedEnv.home], ["COVEN_RESEARCH_MISSIONS_DIR", savedEnv.missions]] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await rm(root, { recursive: true, force: true });
});

test("post text reaches the run's folder but never the lasting source list", async () => {
  const result = await hydrateMissionXSources(mission, x([source("20"), source("30", { attachedMissionIds: ["other"] })]));
  assert.deepEqual(await files(), ["x-post-20.md"]);
  assert.match(await readFile(path.join(runtime, "x-post-20.md"), "utf8"), /your note.*spring tide[\s\S]*Body of 20/i);
  assert.equal(result.sources[0].note, "spring tide");
  assert.equal(result.sources[0].title, "X post by @harbor (20)");
  assert.doesNotMatch(JSON.stringify(result), /Body of|renamed/);
});

test("with no X posts attached, leftovers go and X is not contacted", async () => {
  const deps = x([source("20", { attachedMissionIds: [] })]);
  assert.deepEqual((await hydrateMissionXSources(mission, deps)).files, []);
  assert.deepEqual(await files(), []);
  assert.deepEqual(deps.calls, []);
});

test("a deleted post is named as unavailable and the rest still run", async () => {
  const deps = x([source("20"), source("21")], (postId) => {
    if (postId === "20") throw new XApiError("not-found", "Post not found");
    return post(postId);
  });
  const result = await hydrateMissionXSources(mission, deps);
  assert.deepEqual(result.unavailable.map((entry) => entry.postId), ["20"]);
  assert.deepEqual(result.sources.map((entry) => entry.availability), ["deleted", "available"]);
  assert.deepEqual(await files(), ["x-post-21.md"]);
  assert.ok(deps.calls.includes("20 deleted"));
});

test("a post that cannot be fetched right now stops the run before anything is written", async () => {
  const deps = x([source("20"), source("21")], (postId) => {
    if (postId === "21") throw new XApiError("rate-limited", "X is busy");
    return post(postId);
  });
  await assert.rejects(hydrateMissionXSources(mission, deps), { code: "rate-limited", postId: "21", message: /X is busy/ });
  assert.equal((await files()).includes("x-post-20.md"), false);
  assert.deepEqual(deps.calls, ["capability"]);
});

test("running again refreshes a source's availability and keeps the person's edits", () => {
  const stored: ResearchSourceRef = { ...xSourceLedgerRef(source("20")), title: "Harbor tide table", status: "used" };
  const article: ResearchSourceRef = { id: "a", title: "Article", sourceType: "web", status: "candidate" };
  const merged = mergeXSourceRefs(
    [article, stored],
    [xSourceLedgerRef(source("20"), "deleted"), xSourceLedgerRef(source("21"))],
  );
  assert.deepEqual(merged.map((ref) => ref.externalId), [undefined, "20", "21"]);
  assert.deepEqual(merged[1], { ...stored, availability: "deleted" });
});
