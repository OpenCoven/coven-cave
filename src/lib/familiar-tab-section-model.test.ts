import { test } from "node:test";
import assert from "node:assert/strict";
import type { HarnessCapabilityManifest, HarnessSkill } from "../app/api/capabilities/route.ts";
import { deriveFamiliarSectionData } from "./familiar-tab-section-model.ts";
import type { AdapterReport } from "./harness-adapters.ts";
import type { RoleEntry } from "./server/role-entries.ts";
import type { LocalSkillEntry } from "./server/skill-scan.ts";
import type { Familiar } from "./types.ts";

// One derivation feeds every Familiar-tab section — these fixtures pin the
// provenance math (role-granted vs familiar vs global), the dedupe rules, and
// the unique-count the Skills tab badge shows.

const familiar: Familiar = { id: "sage", display_name: "Sage", role: "Researcher", harness: "claude" };

const role = (over: Pick<RoleEntry, "id" | "name" | "familiar" | "active" | "skills">): RoleEntry => ({
  tools: [],
  mcpServers: [],
  plugins: [],
  workflows: [],
  crafts: [],
  craftStates: [],
  effective: {
    skills: over.skills.map((id) => ({ id, origin: "direct", originLabel: over.name })),
    tools: [],
    mcpServers: [],
    plugins: [],
    workflows: [],
    prompts: [],
    capabilities: [],
  },
  path: `/roles/${over.id}/ROLE.md`,
  ...over,
});

const harnessSkill = (harness_id: string, id: string): HarnessSkill => ({
  id, name: id, source: "user", harness_id, path: `/${harness_id}/skills/${id}`,
});

const harness = (id: string, label: string): AdapterReport => ({
  id,
  label,
  binary: id,
  chatSupported: true,
  installed: true,
  path: `/usr/local/bin/${id}`,
  version: "1.0.0",
  installHint: "",
  source: "bundled",
  manifestPath: null,
});

const roles = [
  role({ id: "librarian", name: "Librarian", familiar: "sage", active: true, skills: ["library", "pdf"] }),
  role({ id: "researcher", name: "Researcher", familiar: "all", active: true, skills: ["library"] }),
  role({ id: "dormant", name: "Dormant", familiar: "sage", active: false, skills: ["retro"] }),
  role({ id: "other", name: "Other", familiar: "nova", active: true, skills: ["email-triage"] }),
];

const localSkills: LocalSkillEntry[] = [
  { id: "library", name: "library", kind: "agent", familiar: "global", path: "/skills/library", tags: ["catalog"], description: "Local library index." },
  { id: "summarize", name: "summarize", kind: "agent", familiar: "global", path: "/skills/summarize", tags: [] },
  // @ts-expect-error the app looks for a familiar's own skills, but no scan reports one (#7372)
  { id: "coven-sage", name: "coven-sage", kind: "agent", familiar: "sage", path: "/skills/coven-sage", tags: ["doctrine"] },
];

const harnessCapabilities: HarnessCapabilityManifest[] = [
  {
    harness_id: "claude",
    scanned_at: "2026-07-21T00:00:00Z",
    global_instructions: { present: false },
    skills: [harnessSkill("claude", "summarize"), harnessSkill("claude", "manifest-only")],
    plugins: [
      { id: "p1", name: "github", source: "user", harness_id: "claude", kind: "mcp", enabled: true },
      { id: "p2", name: "linter", source: "user", harness_id: "claude", kind: "plugin", enabled: true },
    ],
    warnings: [],
  },
  { harness_id: "codex", scanned_at: "", global_instructions: { present: false }, skills: [harnessSkill("codex", "elsewhere")], plugins: [], warnings: [] },
];

const harnesses = [
  harness("claude", "Claude Code"),
  harness("codex", "Codex"),
];

function derive(overrides: Partial<Parameters<typeof deriveFamiliarSectionData>[0]> = {}) {
  return deriveFamiliarSectionData({
    familiar,
    roles,
    localSkills,
    harnessCapabilities,
    harnesses,
    errors: [],
    ...overrides,
  });
}

test("active roles scope to this familiar plus all/global; inactive and foreign roles drop", () => {
  const data = derive();
  assert.deepEqual(
    data.activeRoles.map((r) => r.id).sort(),
    ["librarian", "researcher"],
  );
});

test("skill rows carry provenance: role grants first, then familiar, then global", () => {
  const data = derive();
  assert.deepEqual(
    data.skillRows.map((row) => `${row.sourceKind}:${row.id}`),
    ["role:library", "role:pdf", "familiar:coven-sage", "global:library", "global:summarize", "global:manifest-only"],
  );
  // A role grant resolved against the local scan inherits its metadata…
  const granted = data.skillRows.find((row) => row.sourceKind === "role" && row.id === "library");
  assert.ok(granted);
  assert.equal(granted.source, "Librarian");
  assert.equal(granted.path, "/skills/library");
  assert.equal(granted.description, "Local library index.");
  // …and an unresolved grant still gets a row (the grant is real).
  const missing = data.skillRows.find((row) => row.id === "pdf");
  assert.ok(missing);
  assert.equal(missing.name, "pdf");
  assert.equal(missing.path, undefined);
});

test("the same skill granted by two roles dedupes to one role row", () => {
  const data = derive();
  assert.equal(data.skillRows.filter((row) => row.id === "library" && row.sourceKind === "role").length, 1);
});

test("skillCount is the unique id set across rows AND the harness manifest", () => {
  const data = derive();
  // library, pdf, coven-sage, summarize + manifest-only (manifest) = 5 unique.
  assert.equal(data.skillCount, 5);
  // Every counted skill has a row, so the tab's badge and the page agree.
  assert.equal(new Set(data.skillRows.map((row) => row.id)).size, data.skillCount);
  assert.equal(data.skillRows.find((row) => row.id === "manifest-only")?.source, "runtime");
});

test("plugins split by kind against this familiar's harness manifest only", () => {
  const data = derive();
  assert.deepEqual(data.mcpPlugins.map((p) => p.name), ["github"]);
  assert.deepEqual(data.nonMcpPlugins.map((p) => p.name), ["linter"]);
  assert.equal(data.manifest?.harness_id, "claude");
  assert.equal(data.harnessReport?.label, "Claude Code");
});

test("a familiar without a harness falls back to codex", () => {
  const data = derive({ familiar: { id: "sage", display_name: "Sage", role: "Researcher" } });
  assert.equal(data.harnessId, "codex");
  assert.equal(data.manifest?.harness_id, "codex");
});
