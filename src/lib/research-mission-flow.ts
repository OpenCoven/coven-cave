import type { FlowDoc, FlowEdge, FlowNode } from "./flow/flow-doc.ts";
import type { ResearchMission } from "./research-missions.ts";
import { researchMissionWorkspacePath } from "./server/research-mission-store.ts";

const STEP_IDS = [
  "trigger",
  "scope",
  "gather",
  "challenge",
  "synthesize",
  "control",
  "publish",
] as const;

/**
 * Recognize the durable flow snapshots emitted by Research. The complete
 * ordered seven-node shape keeps this conservative: a user flow that merely
 * starts its id with `research-` is not reclassified. Travel replay uses this
 * to refuse legacy queue entries created before Research became online-only.
 */
export function isResearchMissionFlowSnapshot(
  flow: Pick<FlowDoc, "id" | "nodes">,
): boolean {
  if (!/^research-.+-iteration-[1-9]\d*$/u.test(flow.id)) return false;
  if (flow.nodes.length !== STEP_IDS.length) return false;
  return STEP_IDS.every((id, index) => (
    flow.nodes[index]?.id === id
    && flow.nodes[index]?.type === (index === 0 ? "trigger.manual" : "familiar")
  ));
}

function chainEdges(ids: readonly string[]): FlowEdge[] {
  return ids.slice(0, -1).map((source, index) => {
    const target = ids[index + 1];
    return {
      id: `${source}:main->${target}:in`,
      source,
      sourceHandle: "main",
      target,
      targetHandle: "in",
    };
  });
}

function agentNode(
  mission: ResearchMission,
  id: string,
  name: string,
  prompt: string,
  index: number,
): FlowNode {
  return {
    id,
    type: "familiar",
    name,
    position: { x: 120 + index * 260, y: 160 },
    params: { familiar: mission.familiarId, prompt },
  };
}

function sourceRequirement(mission: ResearchMission): string {
  if (mission.mode === "paper") {
    return `Use at least ${mission.bounds.sourceTarget} distinct source materials; prefer primary sources and preserve a bibliography.`;
  }
  return `Target ${mission.bounds.sourceTarget} useful sources and record every candidate, used, conflicting, or rejected source in sources.json.`;
}

/**
 * What the user attached from X and what this iteration can actually see.
 *
 * The hydrated files are temporary and mission-scoped; naming them in the
 * shared context is the only way the iteration knows they are user-requested
 * sources rather than incidental workspace files. Naming the UNAVAILABLE ones
 * matters just as much: a post that was deleted must be visibly absent, never
 * silently absent.
 */
export type ResearchMissionXAttachments = {
  files: ReadonlyArray<{
    postId: string;
    canonicalUrl: string;
    /**
     * Null when the stored canonical URL carries no handle. This prompt is
     * persisted verbatim as the flow run's `flowSnapshot`, so the handle is
     * only ever the one already durable in that URL — never one read off the
     * fetched post.
     */
    authorUsername: string | null;
    relativePath: string;
  }>;
  unavailable: ReadonlyArray<{
    postId: string;
    canonicalUrl: string;
    reason: "deleted";
  }>;
};

const NO_X_ATTACHMENTS: ResearchMissionXAttachments = { files: [], unavailable: [] };

function xAttachmentContext(attachments: ResearchMissionXAttachments): string[] {
  if (attachments.files.length === 0 && attachments.unavailable.length === 0) return [];
  const lines = ["Attached X sources (requested by the user for this mission):"];
  for (const file of attachments.files) {
    lines.push(
      file.authorUsername
        ? `- ${file.relativePath} — @${file.authorUsername}, post ${file.postId}, ${file.canonicalUrl}`
        : `- ${file.relativePath} — post ${file.postId}, ${file.canonicalUrl}`,
    );
  }
  for (const missing of attachments.unavailable) {
    lines.push(
      `- UNAVAILABLE: post ${missing.postId} (${missing.canonicalUrl}) was ${missing.reason} on X and could not be retrieved. Do not cite, infer, or invent its content; say it was unavailable if it matters.`,
    );
  }
  if (attachments.files.length > 0) {
    lines.push(
      "Those files are temporary. Cave wrote them for this iteration only and deletes them when it ends. Cite and synthesize them, and record each one in sources.json by canonical URL and post ID — never by copying the post body into a durable file.",
    );
  }
  return lines;
}

function boundedContext(
  mission: ResearchMission,
  iteration: number,
  workspace: string,
  attachments: ResearchMissionXAttachments,
): string {
  return [
    `Mission: ${mission.id}`,
    `Mode: ${mission.mode}`,
    `Iteration ${iteration} of ${mission.bounds.maxIterations}.`,
    `Intent: ${mission.intent}`,
    `Deliverable: ${mission.deliverable}`,
    mission.audience ? `Audience: ${mission.audience}` : "Audience: not specified.",
    mission.direction ? `Refined direction: ${mission.direction}` : "",
    `Workspace: ${workspace}`,
    `Read existing mission state before acting. Write only under ${workspace}.`,
    sourceRequirement(mission),
    "Write sources.json as an array of records. Each needs a stable id, title, sourceType, status (candidate, used, conflicting or rejected), and a URL or absolute localPath. Put findings in claim. Retain duplicates as rejected with a note.",
    ...xAttachmentContext(attachments),
    `Wall-clock bound: ${mission.bounds.wallClockMinutes} minutes total.`,
    mission.bounds.maxSpendUsd === undefined
      ? ""
      : `Reported spend ceiling: $${mission.bounds.maxSpendUsd}.`,
    "Do not start another iteration. This Flow performs exactly one bounded iteration and then stops.",
    "Never claim a source, file, artifact, or completed step that you did not inspect or produce.",
    mission.constraints.length > 0
      ? `Constraints: ${mission.constraints.join("; ")}`
      : "Constraints: none beyond the explicit bounds and evidence standard.",
  ].filter(Boolean).join("\n");
}

function publishPrompt(): string {
  return [
    "Using the shared Research mission context above, publish the working files.",
    "Atomically finish the working files: research-state.yaml, findings.md, research-log.md, sources.json, and artifacts/primary.md.",
    "All durable narrative artifacts except an optional self-contained presentation must be Markdown.",
    "After every file is valid, end this step by printing these three bare-line records exactly; replace only the JSON placeholders:",
    "",
    "@@research-control",
    '{"decision":"<continue|checkpoint|complete>","reason":"<one line>","confidence":<0 to 1>}',
    "@@research-artifacts-written",
    "",
    "Nothing else may appear on any marker line. Do not wrap the markers or JSON in backticks or a code block.",
  ].join("\n");
}

export function buildResearchMissionFlow(
  mission: ResearchMission,
  iteration: number,
  attachments: ResearchMissionXAttachments = NO_X_ATTACHMENTS,
): FlowDoc {
  if (!Number.isInteger(iteration) || iteration < 1 || iteration > mission.bounds.maxIterations) {
    throw new Error("invalid research iteration");
  }
  const workspace = researchMissionWorkspacePath(mission.id);
  const context = boundedContext(mission, iteration, workspace, attachments);
  const now = mission.updatedAt || mission.createdAt;
  const nodes: FlowNode[] = [
    {
      id: "trigger",
      type: "trigger.manual",
      name: "Start bounded iteration",
      position: { x: 120, y: 160 },
      params: {},
    },
    agentNode(
      mission,
      "scope",
      "Scope question",
      [
        "SHARED RESEARCH MISSION CONTEXT — applies to every Research phase in this Flow:",
        context,
        "Define research questions, inclusion rules, exclusions, and the evidence standard.",
      ].join("\n"),
      1,
    ),
    agentNode(
      mission,
      "gather",
      "Gather sources",
      "Using the shared Research mission context above, gather primary, local, and approved project sources. Normalize and update sources.json as evidence changes.",
      2,
    ),
    agentNode(
      mission,
      "challenge",
      "Challenge claims",
      "Using the shared Research mission context above, try to refute weak claims. Record contradictions, missing evidence, duplication, and unresolved questions.",
      3,
    ),
    agentNode(
      mission,
      "synthesize",
      "Synthesize artifacts",
      "Using the shared Research mission context above, update findings.md and artifacts/primary.md with citations to the structured source ledger.",
      4,
    ),
    agentNode(
      mission,
      "control",
      "Choose next state",
      "Using the shared Research mission context above, choose continue, checkpoint, or complete against evidence quality and explicit bounds. Continue is only a recommendation for a later user or automation action; do not execute it now.",
      5,
    ),
    agentNode(mission, "publish", "Publish working files", publishPrompt(), 6),
  ];

  return {
    id: `research-${mission.id}-iteration-${iteration}`,
    name: `${mission.title} · iteration ${iteration}`,
    active: false,
    nodes,
    edges: chainEdges(STEP_IDS),
    createdAt: now,
    updatedAt: now,
    schema: 1,
  };
}
