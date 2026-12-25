import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// docs/README.md classifies every document in docs/ as living, program,
// historical, or tombstone. That classification is only worth trusting if it
// stays complete, so this pins it: a doc added, renamed, or removed without
// touching the index fails here instead of rotting silently.

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const docsDir = path.join(repoRoot, "docs");
const indexPath = path.join(docsDir, "README.md");
const index = readFileSync(indexPath, "utf8");

// Markdown link targets, minus anchors and any title suffix.
const linkTargets = [...index.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)].map(
  ([, target]) => target.split("#")[0],
);

// 1. Every path the index cites exists. Catches a rename that updated the
//    prose but not the link, and a deletion that left the entry behind.
for (const target of linkTargets) {
  if (!target || /^[a-z]+:/i.test(target)) continue; // skip external URLs
  const resolved = path.resolve(docsDir, target);
  assert.ok(
    existsSync(resolved),
    `docs/README.md links ${target}, but ${path.relative(repoRoot, resolved)} does not exist — update the link`,
  );
}

// 2. The set of top-level docs the index lists matches the set on disk.
const onDisk = readdirSync(docsDir)
  .filter((name) => name.endsWith(".md") && name !== "README.md")
  .sort();

const listed = linkTargets.filter((target) => /^[^/]+\.md$/.test(target) && target !== "README.md");
const listedSet = new Set(listed);

const missing = onDisk.filter((name) => !listedSet.has(name));
assert.deepEqual(
  missing,
  [],
  `docs/*.md missing from the docs/README.md index: ${missing.join(", ")} — add each under Living, Program, Historical, or Tombstone`,
);

const stale = [...listedSet].filter((name) => !onDisk.includes(name)).sort();
assert.deepEqual(
  stale,
  [],
  `docs/README.md indexes files that no longer exist: ${stale.join(", ")} — remove or repoint the entry`,
);

// 3. Each document is listed once. Two entries mean two classifications, and
//    the second one is the one nobody updates.
const duplicated = [...listedSet]
  .filter((name) => listed.filter((entry) => entry === name).length > 1)
  .sort();
assert.deepEqual(
  duplicated,
  [],
  `docs/README.md lists these more than once: ${duplicated.join(", ")} — a document has exactly one state`,
);

// 4. The four states the index promises are all still present as headings.
//    Renaming one silently strands every document filed beneath it.
for (const state of ["## Living", "## Program", "## Historical", "## Tombstone"]) {
  assert.ok(
    index.includes(state),
    `docs/README.md no longer has a "${state}" section — the index contract names four states`,
  );
}

const historical = index.split("\n## Historical\n")[1]?.split("\n## ")[0];
assert.ok(
  historical?.includes("](branch-cleanup-relaxation.md)"),
  "the legacy Beads cleanup proposal must be Historical, not current retirement guidance",
);

// 5. docs/specs is frozen (#4607). Three files still arrived after the freeze
//    (#6111), so the count is pinned: a new file fails here and belongs in
//    superpowers/, and a removed one breaks the path-stability promise.
const frozenSpecs = readdirSync(path.join(docsDir, "specs")).filter(
  (name) => name.endsWith(".md") && name !== "README.md",
);
assert.equal(
  frozenSpecs.length,
  58,
  `docs/specs holds ${frozenSpecs.length} documents, not 58 — it is frozen: put new specs and plans in docs/superpowers/, and never move or delete a frozen file`,
);

// 6. Every spec and plan has one recorded disposition (#6752). A plan nobody
//    has classified is the one a reader mistakes for unfinished work. The
//    ledger carries an as-of date: a document dated after it is reported, not
//    failed, so a pull request that adds a plan is not blocked by this pass.
const DISPOSITIONS = ["Shipped", "Partly shipped", "Live", "Superseded", "Not built"];
const rowPattern = (prefix) =>
  new RegExp(
    String.raw`^\| \[[^\]]+\]\((${prefix}[^)/]+\.md)\) \| ([^|]+?) \|`,
    "gm",
  );

function ledgerRows(text, prefix, label) {
  const rows = new Map();
  for (const [, target, disposition] of text.matchAll(rowPattern(prefix))) {
    assert.ok(
      DISPOSITIONS.includes(disposition),
      `${label} gives ${target} the disposition "${disposition}" — use one of: ${DISPOSITIONS.join(", ")}`,
    );
    assert.ok(!rows.has(target), `${label} lists ${target} twice — a document has one disposition`);
    rows.set(target, disposition);
  }
  return rows;
}

const ledgerPath = path.join(docsDir, "superpowers", "DISPOSITIONS.md");
const ledger = readFileSync(ledgerPath, "utf8");
const asOf = ledger.match(/\*\*As of (\d{4}-\d{2}-\d{2})\*\*/)?.[1];
assert.ok(asOf, "docs/superpowers/DISPOSITIONS.md must state its date as **As of YYYY-MM-DD**");

const ledgerByFile = ledgerRows(ledger, "(?:plans|specs)/", "docs/superpowers/DISPOSITIONS.md");
const newerThanLedger = [];
for (const folder of ["plans", "specs"]) {
  const files = readdirSync(path.join(docsDir, "superpowers", folder)).filter((name) => name.endsWith(".md"));
  for (const name of files) {
    const target = `${folder}/${name}`;
    if (ledgerByFile.has(target)) continue;
    const dated = name.match(/^(\d{4}-\d{2}-\d{2})-/)?.[1];
    if (dated && dated > asOf) {
      newerThanLedger.push(target);
      continue;
    }
    assert.fail(
      `docs/superpowers/${target} has no row in docs/superpowers/DISPOSITIONS.md — record whether it shipped, partly shipped, is live, was superseded or was not built`,
    );
  }
}
for (const target of ledgerByFile.keys()) {
  assert.ok(
    existsSync(path.join(docsDir, "superpowers", target)),
    `docs/superpowers/DISPOSITIONS.md has a row for ${target}, which does not exist — fix or remove the row`,
  );
}

// The frozen directory has no new arrivals, so every one of its files is listed.
const frozenIndex = readFileSync(path.join(docsDir, "specs", "README.md"), "utf8");
const frozenByFile = ledgerRows(frozenIndex, "", "docs/specs/README.md");
const frozenUnlisted = frozenSpecs.filter((name) => !frozenByFile.has(name)).sort();
assert.deepEqual(
  frozenUnlisted,
  [],
  `docs/specs/README.md records no disposition for: ${frozenUnlisted.join(", ")}`,
);
for (const target of frozenByFile.keys()) {
  assert.ok(
    frozenSpecs.includes(target),
    `docs/specs/README.md has a disposition row for ${target}, which is not in docs/specs`,
  );
}

// 7. Living root rules, .agents/skills/*/SKILL.md, and docs/{workflows,api}
//    must not accumulate broken relative links, and .claude/skills must not
//    drift behind canonical .agents/skills entries.
function collectMarkdownFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) collectMarkdownFiles(full, out);
    else if (ent.name.endsWith(".md")) out.push(full);
  }
  return out;
}

const activeLinkCheckedDocs = [
  ...["AGENTS.md", "CLAUDE.md", "WORKTREE_HYGIENE.md", "CONTRIBUTING.md", "SECURITY.md", "PROVENANCE.md", "README.md"]
    .map((name) => path.join(repoRoot, name))
    .filter((file) => existsSync(file)),
  ...collectMarkdownFiles(path.join(repoRoot, ".agents", "skills")),
  ...collectMarkdownFiles(path.join(docsDir, "workflows")),
  ...collectMarkdownFiles(path.join(docsDir, "api")),
  ...[path.join(docsDir, "coven-design-language.md"), path.join(docsDir, "orchestration-ready-tasks.md")]
    .filter((file) => existsSync(file)),
];

let activeLinksChecked = 0;
for (const docFile of activeLinkCheckedDocs) {
  const cleaned = readFileSync(docFile, "utf8").replace(/```[\s\S]*?```/g, "");
  for (const [, rawTarget] of cleaned.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
    const token = rawTarget.trim().split(/\s+/)[0];
    if (!token || /^[a-z][a-z0-9+.-]*:/i.test(token) || token.startsWith("#")) continue;
    const cleanTarget = token.split("#")[0].split("?")[0];
    if (!cleanTarget) continue;
    const resolved = cleanTarget.startsWith("/")
      ? path.join(repoRoot, cleanTarget)
      : path.resolve(path.dirname(docFile), cleanTarget);
    assert.ok(
      existsSync(resolved),
      `${path.relative(repoRoot, docFile)} links ${token}, but ${path.relative(repoRoot, resolved)} does not exist`,
    );
    activeLinksChecked += 1;
  }
}

const canonicalSkillsDir = path.join(repoRoot, ".agents", "skills");
const legacyClaudeSkillsDir = path.join(repoRoot, ".claude", "skills");
if (existsSync(canonicalSkillsDir) && existsSync(legacyClaudeSkillsDir)) {
  const canonicalSkills = new Set(
    readdirSync(canonicalSkillsDir, { withFileTypes: true })
      .filter((ent) => ent.isDirectory())
      .map((ent) => ent.name),
  );
  const duplicatedSkills = readdirSync(legacyClaudeSkillsDir, { withFileTypes: true })
    .filter((ent) => ent.isDirectory() && canonicalSkills.has(ent.name) && existsSync(path.join(legacyClaudeSkillsDir, ent.name, "SKILL.md")))
    .map((ent) => ent.name);
  assert.deepEqual(
    duplicatedSkills,
    [],
    `.claude/skills duplicates canonical .agents/skills entries: ${duplicatedSkills.join(", ")} — remove the stale copy`,
  );
}

console.log(
  `docs-index.test.mjs: index ok (${onDisk.length} documents classified, ${linkTargets.length} index links + ${activeLinksChecked} active doc/skill links resolved, ${ledgerByFile.size + frozenByFile.size} dispositions recorded as of ${asOf}${
    newerThanLedger.length ? `, ${newerThanLedger.length} newer than the ledger: ${newerThanLedger.join(", ")}` : ""
  })`,
);
