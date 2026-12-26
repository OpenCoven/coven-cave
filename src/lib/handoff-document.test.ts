import assert from "node:assert/strict";
import test from "node:test";
import { buildCovenMarkersDirective } from "./coven-marker-directive.ts";
import {
  buildHandoffBrief,
  extractHandoffFacts,
  HANDOFF_BRIEF_MAX_CHARS,
  handoffDigest,
  handoffReadiness,
  handoffSectionFor,
} from "./handoff-document.ts";
import { sliceSpecBlocks } from "./spec-blocks.ts";

const SAMPLE = [
  "# Auth boundary handoff",
  "",
  "Owner: Nova",
  "Repository: OpenCoven/coven-cave",
  "**Scope:** session tokens",
  "",
  "## Current state",
  "Legacy callers keep their existing contract.",
  "",
  "## Next action",
  "Run `pnpm test:app`.",
].join("\n");

test("leading Label: value lines become key facts and leave the rest verbatim", () => {
  const { facts, body } = extractHandoffFacts(SAMPLE);
  assert.deepEqual(facts, [
    { label: "Owner", value: "Nova" },
    { label: "Repository", value: "OpenCoven/coven-cave" },
    { label: "Scope", value: "session tokens" },
  ]);
  assert.ok(body.startsWith("# Auth boundary handoff\n\n## Current state"));
  assert.ok(body.includes("Run `pnpm test:app`."));
  assert.doesNotMatch(body, /Owner:/);
});

test("list-style facts are recognised", () => {
  const { facts } = extractHandoffFacts("# T\n\n- **Owner:** Val\n- Branch: feat/x\n\n## Next action\nGo.");
  assert.deepEqual(facts.map((fact) => fact.label), ["Owner", "Branch"]);
});

test("prose, a lone fact, URLs and run-on paragraphs are never mistaken for facts", () => {
  for (const markdown of [
    "# T\n\nOwner: Val\n\n## Next action\nGo.",
    "# T\n\nNote: this is one line\nand this continues the paragraph.\n",
    "# T\n\nhttps://example.com/a\nhttps://example.com/b\n",
    "# T\n\nThe reason we paused the rollout yesterday: flaky tests\nOwner: Val\n",
    "Owner: Val\nScope: UI\nthen a sentence without a colon",
  ]) {
    const { facts, body } = extractHandoffFacts(markdown);
    assert.deepEqual(facts, [], markdown);
    assert.equal(body, markdown);
  }
});

test("facts work without a title line", () => {
  const { facts, body } = extractHandoffFacts("Owner: Val\nScope: UI\n\n## Next action\nGo.");
  assert.equal(facts.length, 2);
  assert.equal(body.trim(), "## Next action\nGo.");
});

test("headings map onto the standard sections, aliases included", () => {
  assert.equal(handoffSectionFor("Current state"), "state");
  assert.equal(handoffSectionFor("2. Status"), "state");
  assert.equal(handoffSectionFor("Next steps"), "next");
  assert.equal(handoffSectionFor("Next action: run the suite"), "next");
  assert.equal(handoffSectionFor("Changed files"), "paths");
  assert.equal(handoffSectionFor("Tests"), "verification");
  assert.equal(handoffSectionFor("Open questions"), "blockers");
  assert.equal(handoffSectionFor("Appendix"), null);
});

test("readiness requires Current state and Next action and is advisory", () => {
  const ready = handoffReadiness(SAMPLE);
  assert.equal(ready.ready, true);
  assert.deepEqual(ready.present, ["state", "next"]);
  assert.deepEqual(ready.missingRecommended.map((section) => section.key), ["goal", "verification"]);

  const missing = handoffReadiness("# Notes\n\n## Background\nSomething.");
  assert.equal(missing.ready, false);
  assert.deepEqual(missing.missingRequired.map((section) => section.label), ["Current state", "Next action"]);

  // The document title (h1) never counts as a section, even if it says "Status".
  assert.equal(handoffReadiness("# Status\n\nText").present.length, 0);
});

test("the brief carries provenance, the receipt request and the exact document", () => {
  const brief = buildHandoffBrief({
    title: "Auth boundary handoff",
    markdown: SAMPLE,
    sourceFamiliarName: "Nova",
    projectName: "Coven Cave",
  });
  assert.match(brief, /^You're receiving a handoff from Nova in Coven Cave\.\nHandoff: Auth boundary handoff · Project: Coven Cave\n/);
  assert.match(brief, /start with its Next action/);
  assert.match(brief, /one-line receipt/);
  assert.ok(brief.includes(SAMPLE), "the reviewed document is included verbatim");
  const pieces = sliceSpecBlocks(brief);
  const card = pieces.find((piece) => piece.kind === "spec");
  assert.equal(card?.kind === "spec" ? card.spec.kind : null, "handoff");
  assert.equal(card?.kind === "spec" ? card.spec.markdown : null, SAMPLE);
});

test("the brief fence outlasts any backtick run inside the document", () => {
  const markdown = "# T\n\n## Next action\n`````\nnested five\n`````\n";
  const brief = buildHandoffBrief({ title: "T", markdown });
  assert.match(brief, /^``````handoff title="T"$/m);
  const card = sliceSpecBlocks(brief).find((piece) => piece.kind === "spec");
  assert.equal(card?.kind === "spec" ? card.spec.markdown : null, markdown.trimEnd());
});

test("titles cannot break out of the fence attribute", () => {
  const brief = buildHandoffBrief({ title: 'A "quoted"\ntitle', markdown: "# A\n\n## Next action\nGo." });
  assert.match(brief, /handoff title="A quoted title"/);
  assert.doesNotMatch(brief, /from {2}/);
});

test("the cap matches the chat prompt limit", () => {
  assert.equal(HANDOFF_BRIEF_MAX_CHARS, 65_536);
});

test("digests are stable and change with any part", () => {
  assert.equal(handoffDigest("a", "b"), handoffDigest("a", "b"));
  assert.notEqual(handoffDigest("a", "b"), handoffDigest("a", "b "));
  assert.notEqual(handoffDigest("ab", ""), handoffDigest("a", "b"));
  assert.match(handoffDigest("x"), /^[0-9a-z]+$/);
});

test("the directive's taught handoff example is ready and yields facts", () => {
  const example = buildCovenMarkersDirective().match(/`{3,}handoff title="[^"]+"\n[\s\S]*?\n`{3,}/)?.[0];
  assert.ok(example);
  const card = sliceSpecBlocks(example).find((piece) => piece.kind === "spec");
  assert.ok(card && card.kind === "spec");
  assert.equal(handoffReadiness(card.spec.markdown).ready, true);
  assert.deepEqual(
    handoffReadiness(card.spec.markdown).present,
    ["goal", "state", "decisions", "paths", "verification", "blockers", "next"],
  );
  assert.deepEqual(
    extractHandoffFacts(card.spec.markdown).facts.map((fact) => fact.label),
    ["Owner", "Repository", "Scope"],
  );
});
