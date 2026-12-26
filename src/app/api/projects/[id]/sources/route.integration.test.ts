// Real /api/projects/<id>/sources behavior against isolated Cave stores. Pins:
// only a familiar with Full (write) access can read or add project sources;
// Read access is refused like no access; edits and removals stay with the
// person; every familiar check is audited on the "project-sources" surface.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const testRoot = await mkdtemp(path.join(tmpdir(), "project-sources-route-"));
const ENV_KEYS = [
  "CAVE_PROJECT_PERMISSIONS_PATH_OVERRIDE",
  "CAVE_PROJECTS_PATH_OVERRIDE",
  "COVEN_PROJECT_SOURCES_DIR",
  "COVEN_HOME",
  "COVEN_CAVE_HOME",
  "COVEN_CAVE_AUTH_TOKEN",
] as const;
const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

const permissionsPath = path.join(testRoot, "permissions.json");
await mkdir(path.join(testRoot, "proj"), { recursive: true });
await mkdir(path.join(testRoot, "coven"), { recursive: true });
await mkdir(path.join(testRoot, "cave"), { recursive: true });
process.env.CAVE_PROJECT_PERMISSIONS_PATH_OVERRIDE = permissionsPath;
process.env.CAVE_PROJECTS_PATH_OVERRIDE = path.join(testRoot, "projects.json");
process.env.COVEN_PROJECT_SOURCES_DIR = path.join(testRoot, "sources");
process.env.COVEN_HOME = path.join(testRoot, "coven");
process.env.COVEN_CAVE_HOME = path.join(testRoot, "cave");
delete process.env.COVEN_CAVE_AUTH_TOKEN;

await writeFile(
  process.env.CAVE_PROJECTS_PATH_OVERRIDE,
  JSON.stringify({ version: 1, projects: [{ id: "proj1", name: "Proj", root: path.join(testRoot, "proj") }] }),
);
const grantedAt = "2026-01-01T00:00:00.000Z";
await writeFile(
  permissionsPath,
  JSON.stringify({
    version: 2,
    projectGrants: [
      { familiarId: "writer", projectId: "proj1", source: "human", grantedAt, access: "write" },
      { familiarId: "reader", projectId: "proj1", source: "human", grantedAt, access: "read" },
      { familiarId: "member", projectId: "proj1", source: "human", grantedAt, access: "read" },
    ],
    accessGroups: [
      {
        id: "builders",
        name: "Builders",
        memberFamiliarIds: ["member"],
        projectGrants: [{ projectId: "proj1", access: "write" }],
      },
    ],
    grantProposals: [],
    permissionAudit: [],
  }),
);

after(async () => {
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await rm(testRoot, { recursive: true, force: true });
});

const { GET, POST, PATCH, DELETE } = await import("./route.ts");

const base = "http://127.0.0.1:3000/api/projects/proj1/sources";
const ctx = (id = "proj1") => ({ params: Promise.resolve({ id }) });
const json = (method: string, body: unknown, url = base) =>
  new Request(url, { method, headers: { host: "127.0.0.1:3000", "content-type": "application/json" }, body: JSON.stringify(body) });
const get = (query = "", id = "proj1") =>
  new Request(`http://127.0.0.1:3000/api/projects/${id}/sources${query}`, { headers: { host: "127.0.0.1:3000" } });

test("the person adds, lists, edits and removes sources", async () => {
  const created = await POST(json("POST", { kind: "note", title: "Glossary", body: "AFS: agent file system" }), ctx());
  assert.equal(created.status, 201);
  const { source } = await created.json();
  assert.deepEqual(source.addedBy, { kind: "human" });

  const listed = await (await GET(get(), ctx())).json();
  assert.equal(listed.sources.length, 1);

  const off = await PATCH(json("PATCH", { sourceId: source.id, enabled: false }), ctx());
  assert.equal(off.status, 200);
  assert.equal((await off.json()).source.enabled, false);

  const writerView = await (await GET(get("?familiarId=writer"), ctx())).json();
  assert.equal(writerView.sources.length, 0, "turned-off sources are hidden from familiars");

  const removed = await DELETE(new Request(`${base}?sourceId=${source.id}`, { method: "DELETE", headers: { host: "127.0.0.1:3000" } }), ctx());
  assert.equal(removed.status, 200);
});

test("a familiar with Full access reads and adds sources", async () => {
  await POST(json("POST", { kind: "link", title: "API guide", url: "https://example.com/api" }), ctx());
  const read = await GET(get("?familiarId=writer"), ctx());
  assert.equal(read.status, 200);
  assert.equal((await read.json()).sources.length, 1);

  const added = await POST(json("POST", { familiarId: "writer", kind: "note", title: "Found it", body: "The flake is in CI cache." }), ctx());
  assert.equal(added.status, 201);
  assert.deepEqual((await added.json()).source.addedBy, { kind: "familiar", familiarId: "writer" });
});

test("Full access through an access group counts", async () => {
  const read = await GET(get("?familiarId=member"), ctx());
  assert.equal(read.status, 200, "group Write lifts a direct Read grant");
});

test("Read access and no access are refused", async () => {
  for (const familiarId of ["reader", "stranger"]) {
    const read = await GET(get(`?familiarId=${familiarId}`), ctx());
    assert.equal(read.status, 403, `${familiarId} cannot read`);
    assert.equal((await read.json()).code, "project_write_access_required");
    const add = await POST(json("POST", { familiarId, kind: "note", title: "x", body: "y" }), ctx());
    assert.equal(add.status, 403, `${familiarId} cannot add`);
  }
  const audit = JSON.parse(await readFile(permissionsPath, "utf8")).permissionAudit;
  const denials = audit.filter((entry: { surface: string; decision: string }) => entry.surface === "project-sources" && entry.decision === "deny");
  assert.ok(denials.length >= 4, "every refusal is audited on the project-sources surface");
  assert.ok(denials.every((entry: { requiredAccess: string }) => entry.requiredAccess === "write"));
});

test("only the person edits or removes", async () => {
  const listed = await (await GET(get(), ctx())).json();
  const target = listed.sources[0];
  const edit = await PATCH(json("PATCH", { sourceId: target.id, familiarId: "writer", title: "Hijacked" }), ctx());
  assert.equal(edit.status, 403);
  const remove = await DELETE(
    new Request(`${base}?sourceId=${target.id}&familiarId=writer`, { method: "DELETE", headers: { host: "127.0.0.1:3000" } }),
    ctx(),
  );
  assert.equal(remove.status, 403);
});

test("a damaged file is reported and left alone", async () => {
  const file = path.join(process.env.COVEN_PROJECT_SOURCES_DIR!, "proj1.json");
  const damaged = '{"version":1,"sources":[{"id":"a","kind":"note","title":"Keep';
  const whole = await readFile(file, "utf8");
  await writeFile(file, damaged);
  try {
    const read = await GET(get(), ctx());
    assert.equal(read.status, 500);
    const body = await read.json();
    assert.equal(body.code, "project_sources_unreadable");
    assert.match(body.error, /damaged/);
    assert.equal((await GET(get("?familiarId=writer"), ctx())).status, 500);
    assert.equal((await POST(json("POST", { kind: "note", title: "x", body: "y" }), ctx())).status, 500);
    assert.equal((await PATCH(json("PATCH", { sourceId: "a", title: "z" }), ctx())).status, 500);
    const remove = new Request(`${base}?sourceId=a`, { method: "DELETE", headers: { host: "127.0.0.1:3000" } });
    assert.equal((await DELETE(remove, ctx())).status, 500);
    assert.equal(await readFile(file, "utf8"), damaged, "nothing overwrites a file Cave could not read");
  } finally {
    await writeFile(file, whole);
  }
});

test("requests are validated and desktop-local", async () => {
  assert.equal((await GET(get("", "missing"), ctx("missing"))).status, 404, "unknown projects 404");
  assert.equal((await GET(get("", "..%2F"), ctx("../x"))).status, 400, "unsafe project ids are refused");
  const remote = new Request(base, { headers: { host: "evil.example.com" } });
  assert.equal((await GET(remote, ctx())).status, 403, "non-local requests are refused");
  const bad = new Request(base, { method: "POST", headers: { host: "127.0.0.1:3000" }, body: "{" });
  assert.equal((await POST(bad, ctx())).status, 400);
  const invalid = await POST(json("POST", { kind: "link", title: "x", url: "javascript:alert(1)" }), ctx());
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).field, "url");
});
