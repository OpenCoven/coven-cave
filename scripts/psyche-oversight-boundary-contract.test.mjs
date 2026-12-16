// Contract test for docs/psyche-oversight-boundary.md (#6703).
//
// That page pins one read-only Psyche producer kit, names every place Cave
// creates a daemon session, and lists the Cave vocabularies that overlap
// Psyche's. Each of those is a claim about the tree, and the page is only
// worth reading while the claims hold. So derive them from the tree here: when
// someone adds a Psyche dependency, runtime integration, new launch path or
// lifecycle state, this fails and the page changes in the same pull request.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DOC = "docs/psyche-oversight-boundary.md";
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const doc = read(DOC);

const PINNED_PRODUCER = /^Pinned Psyche producer: `psyche\.experimental\.cave-observation\.v1` from candidate `c2fed26d6fcfd6485e771a2c7ce30228b47de391`, delivered as `40fc98dac3efbce6b446b1f2fbbf118d36904eaa` with source tree `341feb8ebf4f95b0eceef27e757a1315cb892bf3`\.$/m;
const UPDATE = `update ${DOC} and issue #6703 in the same change`;

/** The body of one `## ` section, without its heading. */
export function section(source, heading) {
  const lines = source.split("\n");
  const start = lines.findIndex((line) => line.trim() === `## ${heading}`);
  assert.notEqual(start, -1, `${DOC} no longer has a "${heading}" section`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^## /.test(line));
  return (end === -1 ? rest : rest.slice(0, end)).join("\n");
}

/** Backticked first-column cells of the Markdown table rows in a block. */
export function firstColumnPaths(block) {
  return [...block.matchAll(/^\|\s*`([^`|]+)`\s*\|/gm)].map((match) => match[1]);
}

/** Non-test TypeScript sources under a directory, as repo-relative paths. */
function sourceFiles(dir, found = []) {
  for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const relative = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(relative, found);
    else if (/\.tsx?$/.test(entry.name) && !/\.(?:test|spec)\.tsx?$/.test(entry.name)) found.push(relative);
  }
  return found;
}

/** A request literal that creates a daemon session. Listing sessions is a GET. */
export const SESSION_CREATE = /method:\s*"POST",\s*path:\s*"\/api\/v1\/sessions"\s*[,}]/;

/** The members of a `"a" | "b"` union, or of a `["a", "b"] as const` tuple. */
export function stringMembers(source, declaration) {
  const match = declaration.exec(source);
  assert.ok(match, `declaration not found: ${declaration}`);
  return [...match[1].matchAll(/"([^"]+)"/g)].map((member) => member[1]);
}

test("section and table helpers read only the block they are given", () => {
  const sample = "## One\n| `a/b.ts` | x |\n## Two\n| `c/d.ts` | y |\n| plain | z |\n";
  assert.deepEqual(firstColumnPaths(section(sample, "One")), ["a/b.ts"]);
  assert.deepEqual(firstColumnPaths(section(sample, "Two")), ["c/d.ts"]);
  assert.throws(() => section(sample, "Three"), /no longer has/);
});

test("session-creation matcher accepts a POST and ignores a list read", () => {
  assert.match('callDaemon({\n    method: "POST",\n    path: "/api/v1/sessions",\n  })', SESSION_CREATE);
  assert.doesNotMatch('callDaemon({ path: "/api/v1/sessions" })', SESSION_CREATE);
  assert.doesNotMatch('{ method: "POST", path: "/api/v1/sessions/abc/kill" }', SESSION_CREATE);
});

test("the page is indexed as a living document", () => {
  const index = read("docs/README.md");
  const living = section(index, "Living");
  assert.ok(
    living.includes("](psyche-oversight-boundary.md)"),
    "docs/README.md must list psyche-oversight-boundary.md under Living, so docs:check reads it",
  );
});

test("the read-only Psyche pin has an inert reader but no live transport", () => {
  assert.match(doc, PINNED_PRODUCER, `${DOC} must state its exact pinned producer on one line`);

  const manifest = JSON.parse(read("package.json"));
  const dependencies = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]
    .flatMap((field) => Object.keys(manifest[field] ?? {}));
  assert.deepEqual(
    dependencies.filter((name) => /psyche/i.test(name)),
    [],
    `package.json now depends on a Psyche package; ${UPDATE}`,
  );

  assert.deepEqual(fs.readdirSync(path.join(ROOT, "vendor")).filter((name) => /psyche/i.test(name)), ["psyche-cave-observation"]);

  const sidecar = JSON.parse(read("cave-sidecar.lock.json"));
  assert.deepEqual(
    Object.keys(sidecar.components ?? {}).filter((name) => /psyche/i.test(name)),
    [],
    `cave-sidecar.lock.json now bundles a Psyche component; ${UPDATE}`,
  );

  const boardTypes = read("src/lib/cave-board-types.ts");
  assert.match(boardTypes, /psycheObservation\?: PsycheObservationReference;/, `the opaque Card reference disappeared; ${UPDATE}`);
  const reader = read("src/lib/server/psyche-observation-reader.ts");
  assert.match(reader, /PSYCHE_CAVE_OBSERVATION_PIN/, `the pinned read-only adapter disappeared; ${UPDATE}`);
  assert.doesNotMatch(reader, /callDaemon|fetch\(|method:\s*"(?:POST|PUT|PATCH|DELETE)"/, `the reader gained a live or mutating transport; ${UPDATE}`);
});

test("the page lists exactly the sources that create a daemon session", () => {
  const listed = firstColumnPaths(section(doc, "Where Cave starts work")).sort();
  const actual = sourceFiles("src").filter((file) => SESSION_CREATE.test(read(file))).sort();
  assert.ok(actual.length > 0, "found no session-creation site; the matcher no longer fits the code");
  assert.deepEqual(
    listed,
    actual,
    `the session-creation sites changed; ${UPDATE}. Psyche work must not gain its own launch path.`,
  );
});

test("the page names the current task lifecycle and group response modes", () => {
  const lifecycle = stringMembers(read("src/lib/cave-board-types.ts"), /export type CardLifecycle =([^;]+);/);
  const modes = stringMembers(read("src/lib/group-chat.ts"), /export const COVEN_RESPONSE_MODES = \[([^\]]+)\] as const;/);
  const overlap = section(doc, "What in Cave overlaps").replace(/\s+/g, " ");

  const numberWords = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
  const lifecycleSentence = /The task lifecycle has (\w+) states: ([^.]+)\./.exec(overlap);
  assert.ok(lifecycleSentence, `${DOC} must list the task lifecycle states in one sentence`);
  assert.equal(lifecycleSentence[1], numberWords[lifecycle.length], `the lifecycle state count changed; ${UPDATE}`);
  assert.deepEqual(
    [...lifecycleSentence[2].matchAll(/`([^`]+)`/g)].map((match) => match[1]),
    lifecycle,
    `the task lifecycle changed; ${UPDATE}`,
  );

  const modeSentence = /A group chat has (\w+) response modes: ([^.]+)\./.exec(overlap);
  assert.ok(modeSentence, `${DOC} must list the group response modes in one sentence`);
  assert.equal(modeSentence[1], numberWords[modes.length], `the response mode count changed; ${UPDATE}`);
  assert.deepEqual(
    [...modeSentence[2].matchAll(/`([^`]+)`/g)].map((match) => match[1]),
    modes,
    `the group response modes changed; ${UPDATE}`,
  );
});
