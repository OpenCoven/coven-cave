import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  accessCounts,
  accessLock,
  accessStateMeta,
  classifyProjectSection,
  filterProjectsByQuery,
  nextAccessState,
  sectionModels,
  setAllOps,
  splitProjectsBySection,
} from "./access-page.ts";
import type { ProjectAccessLevel } from "../project-access-levels.ts";

describe("classifyProjectSection", () => {
  it("classifies familiar-workspace roots as workspaces", () => {
    assert.equal(
      classifyProjectSection("/home/test/.coven/workspaces/familiars/nova"),
      "workspaces",
    );
    assert.equal(classifyProjectSection("/home/x/.coven/workspaces/team"), "workspaces");
  });

  it("classifies everything else as repositories", () => {
    assert.equal(
      classifyProjectSection("/home/test/Documents/GitHub/OpenCoven/coven-cave"),
      "repositories",
    );
    assert.equal(classifyProjectSection(""), "repositories");
    assert.equal(classifyProjectSection(null), "repositories");
  });

  it("does not match look-alike prefixes outside a .coven/workspaces tree", () => {
    assert.equal(classifyProjectSection("/Users/x/.coven/workspaces-archive/y"), "repositories");
    assert.equal(classifyProjectSection("/Users/x/coven/workspaces/y"), "repositories");
  });

  it("normalizes windows separators and trailing slashes before matching", () => {
    assert.equal(
      classifyProjectSection("C:\\Users\\x\\.coven\\workspaces\\familiars\\echo\\"),
      "workspaces",
    );
  });
});

describe("splitProjectsBySection", () => {
  it("partitions in stable order", () => {
    const projects = [
      { root: "/repo/a" },
      { root: "/u/.coven/workspaces/familiars/nova" },
      { root: "/repo/b" },
    ];
    const split = splitProjectsBySection(projects);
    assert.deepEqual(
      split.workspaces.map((p) => p.root),
      ["/u/.coven/workspaces/familiars/nova"],
    );
    assert.deepEqual(
      split.repositories.map((p) => p.root),
      ["/repo/a", "/repo/b"],
    );
  });
});

describe("sectionModels", () => {
  const projects = [
    { root: "/repo/a" },
    { root: "/u/.coven/workspaces/familiars/nova" },
    { root: "/repo/b" },
  ];

  it("grouped: yields the workspaces/repositories split in section order", () => {
    const models = sectionModels(projects, true);
    assert.deepEqual(
      models.map((m) => m.key),
      ["workspaces", "repositories"],
    );
    assert.deepEqual(
      models.map((m) => m.label),
      ["Workspaces", "Repositories"],
    );
    assert.deepEqual(
      models[1].projects.map((p) => p.root),
      ["/repo/a", "/repo/b"],
    );
  });

  it("grouped: omits empty sections", () => {
    const models = sectionModels([{ root: "/repo/only" }], true);
    assert.deepEqual(
      models.map((m) => m.key),
      ["repositories"],
    );
  });

  it("flat: yields a single All-projects section preserving input order", () => {
    const models = sectionModels(projects, false);
    assert.equal(models.length, 1);
    assert.equal(models[0].key, "all");
    assert.equal(models[0].label, "All projects");
    assert.deepEqual(
      models[0].projects.map((p) => p.root),
      ["/repo/a", "/u/.coven/workspaces/familiars/nova", "/repo/b"],
    );
  });

  it("returns no sections for an empty list in either mode", () => {
    assert.deepEqual(sectionModels([], true), []);
    assert.deepEqual(sectionModels([], false), []);
  });
});

describe("nextAccessState", () => {
  it("cycles none → read → write → none", () => {
    assert.equal(nextAccessState("none"), "read");
    assert.equal(nextAccessState("read"), "write");
    assert.equal(nextAccessState("write"), "none");
  });

  it("skips Write on a folder that holds Cave's private state (#6451)", () => {
    assert.equal(nextAccessState("none", true), "read");
    assert.equal(nextAccessState("read", true), "none");
    assert.equal(nextAccessState("write", true), "none", "an existing Write grant can still be removed");
    assert.equal(accessStateMeta("read", true).action, "remove access");
    assert.equal(accessStateMeta("read").action, "grant full access");
  });
});

describe("accessLock", () => {
  const row = { state: "read" as const, direct: "read" as const, groupNames: [] as string[] };

  it("says nothing while a click can still raise or remove the level", () => {
    assert.equal(accessLock(row), null);
    assert.equal(accessLock({ ...row, state: "write", direct: "write" }), null);
    assert.equal(accessLock({ ...row, state: "none", direct: null, writeBlocked: true }), null, "Read can still be granted");
    assert.equal(accessLock({ ...row, direct: null, groupNames: ["Coders"] }), null, "a direct Full grant can still be added");
  });

  it("marks Read as the limit on a folder holding Cave's private state", () => {
    const lock = accessLock({ ...row, writeBlocked: true });
    assert.equal(lock?.kind, "limit");
    assert.match(lock?.note ?? "", /Read is the most it allows/);
  });

  it("marks a level held only through a group, and names the group", () => {
    const full = accessLock({ state: "write", direct: null, groupNames: ["Coders"] });
    assert.equal(full?.kind, "group");
    assert.equal(full?.note, "Set by Coders. Edit the group to change it.");
    const limited = accessLock({ state: "read", direct: null, groupNames: ["Coders", "Ops"], writeBlocked: true });
    assert.equal(limited?.kind, "group");
    assert.match(limited?.note ?? "", /Read only\. Set by Coders, Ops\./);
  });

  it("leaves a direct grant removable when a group also holds the level", () => {
    assert.equal(accessLock({ state: "write", direct: "write", groupNames: ["Coders"] }), null);
  });
});

describe("accessStateMeta", () => {
  it("labels the three states like the pills (No access / Read / Full)", () => {
    assert.equal(accessStateMeta("none").label, "No access");
    assert.equal(accessStateMeta("read").label, "Read");
    assert.equal(accessStateMeta("write").label, "Full");
  });

  it("narrates the next click", () => {
    assert.match(accessStateMeta("none").action, /read/i);
    assert.match(accessStateMeta("read").action, /full/i);
    assert.match(accessStateMeta("write").action, /remove/i);
  });
});

describe("accessCounts", () => {
  it("tallies each state", () => {
    assert.deepEqual(accessCounts(["none", "read", "none", "write", "none"]), {
      none: 3,
      read: 1,
      write: 1,
    });
  });

  it("is all zeroes when empty", () => {
    assert.deepEqual(accessCounts([]), { none: 0, read: 0, write: 0 });
  });
});

describe("filterProjectsByQuery", () => {
  const projects = [
    { name: "Coven Cave", root: "/gh/OpenCoven/coven-cave" },
    { name: "Nova", root: "/u/.coven/workspaces/familiars/nova" },
  ];

  it("matches name or root, case-insensitively", () => {
    assert.deepEqual(
      filterProjectsByQuery(projects, "CAVE").map((p) => p.name),
      ["Coven Cave"],
    );
    assert.deepEqual(
      filterProjectsByQuery(projects, "familiars").map((p) => p.name),
      ["Nova"],
    );
  });

  it("returns everything for a blank query", () => {
    assert.equal(filterProjectsByQuery(projects, "  ").length, 2);
  });
});

describe("setAllOps", () => {
  const direct = new Map<string, ProjectAccessLevel>([
    ["p-read", "read"],
    ["p-write", "write"],
  ]);
  const ids = ["p-none", "p-read", "p-write"];

  it("grants the target level everywhere it differs", () => {
    assert.deepEqual(setAllOps(ids, direct, "read"), [
      { projectId: "p-none", op: "grant", access: "read" },
      { projectId: "p-write", op: "grant", access: "read" },
    ]);
    assert.deepEqual(setAllOps(ids, direct, "write"), [
      { projectId: "p-none", op: "grant", access: "write" },
      { projectId: "p-read", op: "grant", access: "write" },
    ]);
  });

  it("revokes only rows that actually hold a direct grant", () => {
    assert.deepEqual(setAllOps(ids, direct, "none"), [
      { projectId: "p-read", op: "revoke" },
      { projectId: "p-write", op: "revoke" },
    ]);
  });

  it("gives a folder holding Cave's private state Read at most (#6451)", () => {
    const blocked = new Set(["p-none", "p-read", "p-write"]);
    assert.deepEqual(setAllOps(ids, direct, "write", blocked), [
      { projectId: "p-none", op: "grant", access: "read" },
    ], "Set all to Full grants Read where there was nothing and leaves the rest as they are");
    assert.deepEqual(setAllOps(ids, direct, "read", blocked), [
      { projectId: "p-none", op: "grant", access: "read" },
      { projectId: "p-write", op: "grant", access: "read" },
    ], "narrowing to Read still applies");
    assert.deepEqual(setAllOps(ids, direct, "none", blocked).length, 2, "removal still applies");
  });

  it("no-ops an already-converged set", () => {
    assert.deepEqual(setAllOps(["p-read"], direct, "read"), []);
    assert.deepEqual(setAllOps(["p-none"], direct, "none"), []);
  });
});
