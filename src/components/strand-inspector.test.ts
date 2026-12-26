// @ts-nocheck
// Source pins for the strand inspection wiring (threads-986.17.5, redesigned
// in cave-f8rdi). Behavior lives in src/lib/strand-inspect.test.ts; these pins
// hold the React layer to the fail-closed diff treatment and the lineage
// deep-link.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const inspector = await readFile(new URL("./strand-inspector.tsx", import.meta.url), "utf8");
const pane = await readFile(new URL("./thread-pane.tsx", import.meta.url), "utf8");
const view = await readFile(new URL("./weaves-view.tsx", import.meta.url), "utf8");

assert.match(inspector, /export function StrandInspector\(/, "StrandInspector must be exported");

// per-strand detail from the view-model, never ad hoc
assert.match(inspector, /strandDetailRows\(strand\)/, "detail rows derive from the view-model");
assert.match(inspector, /strandDiff\(strand\)/, "diff derives from the view-model");
assert.match(inspector, /blamedStrandId\(thread\.tension\)/, "blamed strand comes from the tension");
assert.match(inspector, /blamed by the fray/, "blamed strand is visibly marked");

// current-vs-expected block, with the null-observation blocked treatment
assert.match(inspector, /current vs expected/, "diff block labeled");
assert.match(inspector, /could not observe — treated as blocked, not healthy/, "null observation fails closed");

// strand referent kept: one piece of evidence, channel survival
assert.match(inspector, /Each strand is one piece of evidence/, "strand referent stated in plain words (#6749)");
assert.match(inspector, /holds on a channel only while the strands\s+that channel needs pass/, "channel-survival rule stated");
assert.match(inspector, /every channel that needs evidence fails its check and the thread\s+frays there/, "zero-strand consequence stated");

// lineage: strand -> ward_audit entries -> source (R7 marked, never dropped)
assert.match(inspector, /Audit lineage/, "lineage section present");
assert.match(inspector, /annotateLineage\(auditState\.data, knownProposalIds\)/, "lineage annotated against known proposals");
assert.match(inspector, /unresolved reference/, "unresolved proposal refs are marked");
assert.match(inspector, /verified empty, not an error/, "empty lineage is honest, not alarming");
assert.match(inspector, /aria-expanded=\{sourceOpen\}[\s\S]*"Source"[\s\S]*meta\.sourceCursor/, "lineage keeps the source cursor one press away behind a button disclosure (#6749)");
// blocked reads render the blocked message, never an empty-healthy list
assert.match(inspector, /strandsState\.message/, "blocked strand read shows why");
assert.match(inspector, /auditState\.message/, "blocked audit read shows why");
assert.match(inspector, /cache: "no-store"/, "reads are never cached");

// The weave reads ward.audit ONCE per weave and passes each thread its own
// slice; the inspector must not re-fetch what the parent already has (cave-3lklx).
assert.doesNotMatch(
  inspector,
  /\/audit`/,
  "the inspector takes audit as a prop — re-fetching duplicated one request per opened thread",
);
assert.match(inspector, /auditState: SurfaceState<AuditEntryView\[\]>/, "audit arrives as a SurfaceState prop");
assert.match(
  view,
  /useState<Map<string, SurfaceState<AuditEntryView\[\]>>>/,
  "the view keeps audit per thread, so a blocked read cannot borrow a neighbour's verified-empty",
);
assert.match(view, /auditByThread=\{weaveAudit\}/, "the per-thread audit map reaches the pane");
assert.match(pane, /auditByThread\.get\(thread\.id\)/, "each thread gets its own audit slice");

// the evidence lives inside the thread it explains, not a scroll away
assert.match(pane, /<StrandInspector/, "the opened thread carries its own strand evidence");
assert.match(pane, /knownProposalIds=\{knownProposalIds\}/, "the pane supplies known proposal ids for R7 annotation");
assert.match(view, /knownProposalIds/, "view supplies known proposal ids for R7 annotation");
assert.match(
  view,
  /if \(proposalsState\.kind !== "ready"\) return new Set<string>\(\)/,
  "an unverifiable queue annotates every reference unresolved, never resolved-by-default",
);

console.log("strand-inspector wiring: all assertions passed");
