import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import { readFile } from "node:fs/promises";

test.use({ serviceWorkers: "block" });

// Research Desk five-tab surface (cave-dl74) — Prompt / Desk / Library /
// Studio / Resources inside the researcher role room (surface:researcher-desk).
//
// Daemon-less (COVEN_CAVE_E2E=1): every server truth is a page.route mock.
// The surface is reached the same way the Work Queue spec reaches its mode —
// dispatch cave:navigate-mode once the shell is hydrated, retried via toPass
// because a cold `next dev` compile can lose the event to a race. The room
// only stays open when the active familiar holds the researcher role, so the
// mocked familiar's role label is "Researcher" (familiarRoleIds tokenizes it).
//
// Fixtures model server mutations; GET responses reflect created/removed records.
// Request logs assert user actions without depending on effect fetch counts.

const FAMILIAR_ID = "researcher";
const NOW = Date.now();
const iso = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();

const BOUNDS = {
  wallClockMinutes: 60,
  maxIterations: 4,
  sourceTarget: 12,
  checkpointEvery: 1,
  stopWhenCostUnavailable: false,
};

// ── Missions: one per status the desk branches on ────────────────────────────

// Checkpoint mission FIRST: selectStableMission picks the first unarchived
// mission, so the Desk detail opens on the checkpoint state deterministically.
const CHECKPOINT_MISSION = {
  version: 1,
  id: "m-check",
  familiarId: FAMILIAR_ID,
  title: "Vector DB pricing landscape",
  intent: "Map the vector database pricing landscape and flag conflicting benchmark claims.",
  mode: "sweep",
  modeSource: "auto",
  deliverable: "report + source-ledger",
  constraints: [],
  bounds: BOUNDS,
  status: "checkpoint",
  createdAt: iso(50),
  updatedAt: iso(2),
  startedAt: iso(40),
  iterations: [
    {
      number: 1,
      status: "checkpoint",
      sessionId: "sess-check-1",
      startedAt: iso(40),
      finishedAt: iso(5),
      costUsd: 1.25,
      summary: "Pass 1 mapped the major vendors and captured their pricing pages.",
      decision: "checkpoint",
      decisionReason: "Checkpoint after every pass for review.",
      // The runner's plumbing "trigger" step is real in the data but must NOT
      // render — the stepper shows the six research phases scope→publish.
      steps: [
        { id: "trigger", type: "phase", status: "succeeded" },
        { id: "scope", type: "phase", status: "succeeded" },
        { id: "gather", type: "phase", status: "succeeded" },
        { id: "challenge", type: "phase", status: "succeeded" },
        { id: "synthesize", type: "phase", status: "succeeded" },
        { id: "control", type: "phase", status: "succeeded" },
        { id: "publish", type: "phase", status: "succeeded" },
      ],
    },
  ],
  artifacts: [
    {
      key: "draft-1",
      kind: "findings",
      title: "Working synthesis",
      relativePath: "artifacts/draft.md",
      iteration: 1,
      state: "working",
      updatedAt: iso(5),
    },
  ],
  sources: [
    {
      id: "s-used-1",
      title: "Qdrant pricing docs",
      url: "https://qdrant.tech/pricing",
      sourceType: "web",
      status: "used",
    },
    {
      id: "s-resource-selected",
      title: "Qdrant guide",
      url: "https://docs.qdrant.tech/guide",
      sourceType: "web",
      status: "used",
    },
    {
      id: "s-conflict-1",
      title: "Vendor benchmarks blog",
      url: "https://example.com/benchmarks",
      sourceType: "web",
      status: "conflicting",
      claim: "Claims 10x faster ingest than every rival.",
    },
  ],
};

const RUNNING_MISSION = {
  version: 1,
  id: "m-run",
  familiarId: FAMILIAR_ID,
  title: "Agent memory survey",
  intent: "Survey approaches to long-term agent memory across open-source frameworks.",
  mode: "sweep",
  modeSource: "auto",
  deliverable: "report + source-ledger",
  constraints: [],
  bounds: BOUNDS,
  status: "running",
  createdAt: iso(12),
  updatedAt: iso(0),
  startedAt: iso(10),
  iterations: [
    {
      number: 1,
      status: "running",
      sessionId: "sess-run-1",
      startedAt: iso(10),
      steps: [
        { id: "scope", type: "phase", status: "succeeded" },
        { id: "gather", type: "phase", status: "running", detail: "Searching sources…" },
      ],
    },
  ],
  artifacts: [
    {
      key: "log-1",
      kind: "research-log",
      title: "Survey research log",
      relativePath: "artifacts/log.md",
      iteration: 1,
      state: "working",
      updatedAt: iso(1),
    },
  ],
  sources: [
    {
      id: "s-run-1",
      title: "LangGraph memory docs",
      url: "https://example.com/langgraph-memory",
      sourceType: "web",
      status: "used",
    },
  ],
};

const FAILED_MISSION = {
  version: 1,
  id: "m-fail",
  familiarId: FAMILIAR_ID,
  title: "Rust GUI toolkit scan",
  intent: "Scan the Rust GUI toolkit space for production readiness.",
  mode: "brief",
  modeSource: "auto",
  deliverable: "brief",
  constraints: [],
  bounds: BOUNDS,
  status: "failed",
  createdAt: iso(130),
  updatedAt: iso(115),
  startedAt: iso(125),
  finishedAt: iso(115),
  lastError: "The research session crashed before publishing.",
  iterations: [
    { number: 1, status: "failed", sessionId: "sess-fail-1", startedAt: iso(125), finishedAt: iso(115) },
  ],
  artifacts: [],
  sources: [],
};

const COMPLETED_MISSION = {
  version: 1,
  id: "m-done",
  familiarId: FAMILIAR_ID,
  title: "Embedded analytics benchmark",
  intent: "Benchmark embedded analytics options for a Rust desktop app.",
  mode: "paper",
  modeSource: "user",
  deliverable: "paper + source-ledger",
  constraints: [],
  bounds: BOUNDS,
  status: "completed",
  createdAt: iso(320),
  updatedAt: iso(200),
  startedAt: iso(300),
  finishedAt: iso(200),
  iterations: [
    { number: 1, status: "completed", startedAt: iso(300), finishedAt: iso(240), costUsd: 2.1 },
    {
      number: 2,
      status: "completed",
      startedAt: iso(238),
      finishedAt: iso(200),
      costUsd: 1.4,
      summary: "Final synthesis of the embedded analytics options and tradeoffs.",
    },
  ],
  artifacts: [
    {
      key: "report-1",
      kind: "report",
      title: "Embedded analytics findings",
      relativePath: "artifacts/report.md",
      knowledgeId: "kn-embed-1",
      iteration: 2,
      state: "published",
      updatedAt: iso(200),
    },
  ],
  sources: [
    {
      id: "s-done-1",
      title: "DuckDB embedded guide",
      url: "https://example.com/duckdb-embedded",
      sourceType: "web",
      status: "used",
    },
    {
      id: "s-resource-other",
      title: "Efficient ANN search",
      url: "https://arxiv.org/abs/2401.01234",
      sourceType: "web",
      status: "used",
    },
  ],
};

const MISSIONS = [CHECKPOINT_MISSION, RUNNING_MISSION, FAILED_MISSION, COMPLETED_MISSION];

const PROMPT_CREATED_MISSION = {
  version: 1,
  id: "m-prompt-start",
  familiarId: FAMILIAR_ID,
  title: "Saved-link intake coverage pass",
  intent: "Compare how saved X Articles and ordinary links should enter a new research mission.",
  mode: "sweep",
  modeSource: "user",
  deliverable: "report + source-ledger",
  constraints: [],
  bounds: BOUNDS,
  harness: "copilot",
  status: "planning",
  createdAt: iso(0),
  updatedAt: iso(0),
  iterations: [],
  artifacts: [],
  sources: [],
};

// ── Saved links (Resources / Prompt quick saves) ─────────────────────────────

type MockXArticle = {
  version: 1;
  provider: "sorsa";
  sourcePostId: string;
  titleSource: "provider" | "derived";
  author: { id: string; username: string; displayName?: string };
  body: string;
  excerpt: string;
  publishedAt: string;
  fetchedAt: string;
  contentSha256: string;
};

type MockSavedLink = {
  id: string;
  url: string;
  category: string;
  title: string;
  addedAt: string;
  source: "chat" | "desk";
  paper?: {
    arxivId: string;
    authors: string[];
    abstract: string;
    publishedAt: string;
  };
  xArticle?: MockXArticle;
};

const X_ARTICLE_URL = "https://x.com/opencoven/status/123456789";
const FAILED_X_ARTICLE_URL = "https://x.com/opencoven/status/987654321";
const ORDINARY_RESOURCE_URL = "https://example.com/research-desk-sibling";
const X_ARTICLE_BODY = "Known X Article body text stays in the saved snapshot, not the list response.";

const X_ARTICLE_LINK: MockSavedLink = {
  id: "x-article-1",
  url: X_ARTICLE_URL,
  category: "article",
  title: "Durable evidence belongs with the research run",
  addedAt: iso(20),
  source: "desk",
  xArticle: {
    version: 1,
    provider: "sorsa",
    sourcePostId: "123456789",
    titleSource: "provider",
    author: {
      id: "42",
      username: "opencoven",
      displayName: "Open Coven",
    },
    body: X_ARTICLE_BODY,
    excerpt: "A concise evidence snapshot for the Research Desk.",
    publishedAt: "2026-08-18T12:34:56.000Z",
    fetchedAt: "2026-08-18T12:35:00.000Z",
    contentSha256: "a".repeat(64),
  },
};

const ORDINARY_RESOURCE_LINK: MockSavedLink = {
  id: "ordinary-sibling-1",
  url: ORDINARY_RESOURCE_URL,
  category: "other",
  title: "Ordinary research sibling",
  addedAt: iso(20),
  source: "desk",
};

const LINKS: MockSavedLink[] = [
  { id: "l-gh", url: "https://github.com/acme/vector-bench", category: "github", title: "acme/vector-bench", addedAt: iso(60), source: "chat" },
  { id: "l-docs", url: "https://docs.qdrant.tech/guide", category: "docs", title: "Qdrant guide", addedAt: iso(120), source: "chat" },
  {
    id: "l-paper",
    url: "https://arxiv.org/abs/2401.01234",
    category: "paper",
    title: "Efficient ANN search",
    addedAt: iso(90),
    source: "desk",
    paper: {
      arxivId: "2401.01234",
      authors: ["A. Researcher", "B. Builder"],
      abstract: "A compact fixture paper for the Research Desk reader.",
      publishedAt: "2024-01-03T00:00:00.000Z",
    },
  },
];

const AGENTIC_CONTEXT_FINGERPRINT = "ctx-v1-1234567890abcdef1234567890abcdef";
const VAULT_REDUCED_CONTEXT_REASON = "Vault context was unavailable, so this ranking uses Research Desk evidence only.";

function topicRecommendation(input: {
  id: string;
  topic: string;
  recommendationKind: "start-mission" | "refine-mission" | "review-mission" | "add-to-prompt";
  evidenceRefs: Array<{ id: string; kind: "mission" | "saved-link" | "vault"; label: string }>;
  targetMissionId?: string;
  rankReasons?: string[];
  contextFingerprint?: string;
}) {
  return {
    id: input.id,
    surface: "research",
    kind: "topic",
    payload: {
      recommendationKind: input.recommendationKind,
      topic: input.topic,
      ...(input.targetMissionId ? { targetMissionId: input.targetMissionId } : {}),
    },
    rationale: `This topic advances the current decision with resolved Research Desk evidence.`,
    inferredGoal: "Reach a defensible evidence-backed recommendation.",
    rankReasons: input.rankReasons ?? ["Advances an unresolved decision with grounded evidence."],
    evidenceRefs: input.evidenceRefs,
    contextFingerprint: input.contextFingerprint ?? AGENTIC_CONTEXT_FINGERPRINT,
    verification: {
      status: "proposal",
      checks: [{ id: "evidence-resolved", state: "passed", detail: "Every cited record resolved." }],
    },
    application: {
      mode: "review",
      requiresApproval: true,
      reversible: false,
    },
    ordinal: 1,
  };
}

const START_TOPIC_RECOMMENDATION = topicRecommendation({
  id: "research-topic-start",
  topic: "Compare vector index recall against latency under our production workload",
  recommendationKind: "start-mission",
  evidenceRefs: [
    { id: "mission:m-check", kind: "mission", label: CHECKPOINT_MISSION.title },
    { id: "saved-link:l-gh", kind: "saved-link", label: "acme/vector-bench" },
    { id: "saved-link:x-vector-1", kind: "saved-link", label: "X Article 1881" },
    { id: "vault:research/vector-notes", kind: "vault", label: "Vector retrieval notes" },
  ],
});

const ADD_TO_PROMPT_RECOMMENDATION = topicRecommendation({
  id: "research-topic-add",
  topic: "Use the Vault's vector retrieval notes to define the acceptance thresholds.",
  recommendationKind: "add-to-prompt",
  evidenceRefs: [{ id: "vault:research/vector-notes", kind: "vault", label: "Vector retrieval notes" }],
});

const REFINE_TOPIC_RECOMMENDATION = topicRecommendation({
  id: "research-topic-refine",
  topic: CHECKPOINT_MISSION.title,
  recommendationKind: "refine-mission",
  targetMissionId: CHECKPOINT_MISSION.id,
  evidenceRefs: [
    { id: "mission:m-check", kind: "mission", label: CHECKPOINT_MISSION.title },
    { id: "saved-link:x-vector-1", kind: "saved-link", label: "X Article 1881" },
  ],
});

const REVIEW_TOPIC_RECOMMENDATION = topicRecommendation({
  id: "research-topic-review",
  topic: COMPLETED_MISSION.title,
  recommendationKind: "review-mission",
  targetMissionId: COMPLETED_MISSION.id,
  evidenceRefs: [{ id: "mission:m-done", kind: "mission", label: COMPLETED_MISSION.title }],
});

const LONG_PAPER_TOPIC = [
  "Write a literature review of vector database evaluation methods for our retrieval stack.",
  "Compare recall, latency, cost, and reproducibility from primary benchmark sources.",
  "Document the measurement protocol and identify the evidence that would change the decision.",
].join(" ");

function toMockSavedLinkSummary(link: MockSavedLink) {
  if (!link.xArticle) return { ...link };
  const { body: _body, ...xArticle } = link.xArticle;
  return { ...link, xArticle };
}

function assertBodyFreeSavedLinkResponse(response: unknown) {
  const serialized = JSON.stringify(response);
  expect(serialized).not.toContain('"body"');
  expect(serialized).not.toContain(X_ARTICLE_BODY);
}

function parseMockResourceBatch(value: unknown): { urls: string[]; invalid: string[] } {
  if (typeof value !== "string") return { urls: [], invalid: [] };
  const urls = value.match(/https?:\/\/[^\s,]+/g) ?? [];
  const invalid = value
    .split(/[\s,]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0 && !/^https?:\/\//.test(entry));
  return { urls, invalid };
}

// ── Studio generation (mock POST → ready diagram record) ─────────────────────

const DIAGRAM_GENERATION = {
  version: 1,
  id: "gen-diagram-1",
  familiarId: FAMILIAR_ID,
  kind: "diagram",
  sourceMissionId: COMPLETED_MISSION.id,
  sourceTitle: COMPLETED_MISSION.title,
  sourceArtifactKey: "report-1",
  status: "ready",
  createdAt: iso(0),
  updatedAt: iso(0),
  content: { kind: "diagram", mermaid: "graph TD;\n  A[Scope] --> B[Gather];" },
};

// ── Library autoresearch stream (#6923) ──────────────────────────────────────

// The route reads ~/.coven/research/autoresearch/results.tsv under the
// server's own HOME, which the fixture server inherits, so an unmocked
// Library shows the machine's ledger. Fixed dates keep every capture equal.
const AUTORESEARCH_ROWS = [
  {
    timestamp: "2026-06-12T11:00:00.000Z",
    kind: "research",
    iter: 3,
    slug: "vector-db-pricing",
    score: 27,
    verdict: "PROMOTE",
    branch: "main",
    summary: "Pricing tiers normalised to cost per million vectors.",
    synthesisPath: null,
    stagedSkillPath: null,
  },
  {
    timestamp: "2026-06-11T11:00:00.000Z",
    kind: "research",
    iter: 2,
    slug: "agent-memory-survey",
    score: 22,
    verdict: "ACCEPT",
    branch: "main",
    summary: "Survey of agent memory designs.",
    synthesisPath: null,
    stagedSkillPath: null,
  },
  {
    timestamp: "2026-06-10T11:00:00.000Z",
    kind: "research",
    iter: 1,
    slug: "embedded-analytics",
    score: null,
    verdict: "REJECT",
    branch: "main",
    summary: "Sources too thin to rank vendors.",
    synthesisPath: null,
    stagedSkillPath: null,
  },
];

// ── Boot ─────────────────────────────────────────────────────────────────────

type BootHandles = {
  createdGenerationBodies: unknown[];
  createdMissionBodies: Array<Record<string, unknown>>;
  directionDraftBodies: Array<Record<string, unknown>>;
  missionActionBodies: Array<Record<string, unknown>>;
  recommendationMethods: string[];
  recommendationRequests: number;
  recommendationRevisionRequests: number;
  recommendationUrls: string[];
  recommendationRevision?: string;
  recommendationRevisionDelay: Promise<void> | null;
  recommendationResponseDelay: Promise<void> | null;
  recommendationResponse: {
    recommendations: ReturnType<typeof topicRecommendation>[];
    contextFingerprint?: string;
    reducedContext: boolean;
  };
  linkDetailIds: string[];
  linkListResponses: unknown[];
  linkSaveResponses: unknown[];
  missionRequests: Array<{ kind: "create" | "action"; missionId: string; body: unknown }>;
};

type MockResearchApiOptions = {
  initialLinks?: MockSavedLink[];
};

function cloneForMock<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function fulfillDirectionDraft(route: Route) {
  return route.fulfill({
    status: 200,
    contentType: "text/event-stream",
    body: [
      `data: ${JSON.stringify({
        kind: "assistant_chunk",
        text: "<direction>Verify the conflicting throughput claims against reproducible primary benchmarks, normalize cost per million vectors, and update the decision memo with one defensible ranking.</direction>",
      })}`,
      "",
      `data: ${JSON.stringify({ kind: "done", sessionId: "research-direction-1" })}`,
      "",
      "",
    ].join("\n"),
  });
}

function fulfillJournalSend(route: Route) {
  return route.fulfill({
    status: 200,
    contentType: "text/event-stream",
    body: [
      `data: ${JSON.stringify({ kind: "done", sessionId: "research-journal-1" })}`,
      "",
      "",
    ].join("\n"),
  });
}

async function mockResearchApis(page: Page, options: MockResearchApiOptions = {}): Promise<BootHandles> {
  const handles: BootHandles = {
    createdGenerationBodies: [],
    createdMissionBodies: [],
    directionDraftBodies: [],
    missionActionBodies: [],
    recommendationMethods: [],
    recommendationRequests: 0,
    recommendationRevisionRequests: 0,
    recommendationUrls: [],
    recommendationRevisionDelay: null,
    recommendationResponseDelay: null,
    recommendationResponse: {
      recommendations: [],
      reducedContext: false,
    },
    linkDetailIds: [],
    linkListResponses: [],
    linkSaveResponses: [],
    missionRequests: [],
  };
  const missions: Array<(typeof MISSIONS)[number] | typeof PROMPT_CREATED_MISSION> =
    cloneForMock(MISSIONS);
  await page.addInitScript(() => {
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
    window.localStorage.setItem("cave:active-familiar", "researcher");
    // Keep the room's explicit researcher scope when host defaults hydrate;
    // this fixture exercises Rida's role across the workspace's projects.
    window.localStorage.setItem("cave:workspace:project-scope:v1", "null");
    window.localStorage.setItem("cave:workspace:familiar-scope-by-project:v1", JSON.stringify({ "__all-projects__": ["researcher"] }));
  });
  await page.route("**/api/familiars**", (route) =>
    route.fulfill({
      json: {
        ok: true,
        familiars: [
          // Role label "Researcher" grants the researcher role token, which is
          // what makes surface:researcher-desk visible for this familiar.
          { id: FAMILIAR_ID, display_name: "Rida", role: "Researcher", status: "active", icon: "ph:sparkle-fill" },
        ],
      },
    }),
  );
  await page.route("**/api/sessions/list**", (route) => route.fulfill({ json: { ok: true, sessions: [] } }));
  // The stream's wire format: one `data:` snapshot. A fulfilled body ends, so
  // EventSource reconnects and receives the same snapshot again.
  await page.route("**/api/research/autoloop/stream", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: `data: ${JSON.stringify({
        type: "snapshot",
        rows: AUTORESEARCH_ROWS,
        available: true,
        updatedAt: "2026-06-12T12:00:00.000Z",
      })}\n\n`,
    }),
  );
  // No active role manifests — the role label alone opens the room.
  await page.route(/\/api\/roles(\?|$)/, (route) => route.fulfill({ json: { roles: [] } }));
  await page.route(/\/api\/research\/missions(?:\?.*)?$/, (route) => {
    const request = route.request();
    if (request.method() === "GET") {
      return route.fulfill({ json: { ok: true, missions } });
    }
    if (request.method() === "POST") {
      const createdMission = cloneForMock(PROMPT_CREATED_MISSION);
      const body = request.postDataJSON() as Record<string, unknown>;
      handles.createdMissionBodies.push(body);
      handles.missionRequests.push({
        kind: "create",
        missionId: createdMission.id,
        body,
      });
      missions.unshift(createdMission);
      return route.fulfill({ json: { ok: true, mission: createdMission } });
    }
    return route.fulfill({ status: 405, json: { ok: false, error: "method not allowed" } });
  });
  await page.route(/\/api\/research\/missions\/[^/]+\/actions$/, (route) => {
    const request = route.request();
    const missionId = decodeURIComponent(request.url().match(/\/api\/research\/missions\/([^/]+)\/actions$/)?.[1] ?? "");
    const body = request.postDataJSON() as Record<string, unknown>;
    handles.missionActionBodies.push(body);
    handles.missionRequests.push({ kind: "action", missionId, body });
    const index = missions.findIndex((candidate) => candidate.id === missionId);
    const mission = index === -1 ? undefined : missions[index];
    if (mission && body.action === "attach-source" && body.source && typeof body.source === "object") {
      // Like the runner: an attached source joins the run, and later polls keep it.
      missions[index] = { ...mission, sources: [...(mission.sources ?? []), body.source] } as typeof mission;
    }
    return route.fulfill(mission
      ? {
          json: {
            ok: true,
            mission: {
              ...missions[index],
              ...(typeof body.direction === "string" ? { direction: body.direction } : {}),
            },
          },
        }
      : { status: 404, json: { ok: false, error: "mission not found" } });
  });
  await page.route("**/api/research/recommendations**", (route) => {
    handles.recommendationRequests += 1;
    handles.recommendationMethods.push(route.request().method());
    handles.recommendationUrls.push(route.request().url());
    if (new URL(route.request().url()).searchParams.get("revision") === "1") {
      handles.recommendationRevisionRequests += 1;
      const fulfillRevision = () => route.fulfill({
        json: {
          ok: true,
          contextFingerprint: handles.recommendationRevision
            ?? handles.recommendationResponse.contextFingerprint
            ?? handles.recommendationResponse.recommendations[0]?.contextFingerprint
            ?? AGENTIC_CONTEXT_FINGERPRINT,
        },
      });
      return handles.recommendationRevisionDelay
        ? handles.recommendationRevisionDelay.then(fulfillRevision)
        : fulfillRevision();
    }
    const delay = handles.recommendationResponseDelay;
    if (delay) {
      return delay.then(() => route.fulfill({
        json: {
          ok: true,
          ...handles.recommendationResponse,
          contextFingerprint: handles.recommendationResponse.contextFingerprint
            ?? handles.recommendationResponse.recommendations[0]?.contextFingerprint
            ?? AGENTIC_CONTEXT_FINGERPRINT,
        },
      }));
    }
    return route.fulfill({
      json: {
        ok: true,
        ...handles.recommendationResponse,
        contextFingerprint: handles.recommendationResponse.contextFingerprint
          ?? handles.recommendationResponse.recommendations[0]?.contextFingerprint
          ?? AGENTIC_CONTEXT_FINGERPRINT,
      },
    });
  });
  // Server-minted provenance (cave-cst0g): hidden generations ride the
  // dedicated generation surface, which names the origin in its path.
  await page.route(/\/api\/chat\/generate\/[a-z]+$/, (route) => {
    const url = new URL(route.request().url());
    const origin = url.pathname.split("/").pop() ?? "";
    const body = route.request().postDataJSON() as Record<string, unknown>;
    if (origin === "enhance") {
      handles.directionDraftBodies.push(body);
      return fulfillDirectionDraft(route);
    }
    if (origin === "journal") return fulfillJournalSend(route);
    throw new Error(`unexpected Research Desk generation origin: ${origin}`);
  });
  await page.route(/\/api\/research\/missions\/[^/]+\/files\/[^/]+$/, (route) =>
    route.fulfill({
      json: {
        ok: true,
        file: {
          key: "draft-1",
          kind: "findings",
          title: "Working synthesis",
          fileName: "draft.md",
          relativePath: "artifacts/draft.md",
          content: "# Working synthesis\n\nResearch findings with cited evidence.",
          workspacePath: "/tmp/research-mission-1",
          updatedAt: iso(5),
        },
      },
    }),
  );
  const savedLinks = cloneForMock([...LINKS, ...(options.initialLinks ?? [])]);
  await page.route(/\/api\/research\/links(?:\?.*)?$/, (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === "GET") {
      const id = url.searchParams.get("id");
      if (id !== null) {
        handles.linkDetailIds.push(id);
        const link = savedLinks.find((candidate) => candidate.id === id);
        return route.fulfill(link
          ? { json: { ok: true, link } }
          : { status: 404, json: { ok: false, error: "link not found" } });
      }
      const response = { ok: true, links: savedLinks.map(toMockSavedLinkSummary) };
      handles.linkListResponses.push(response);
      assertBodyFreeSavedLinkResponse(response);
      return route.fulfill({ json: response });
    }
    if (request.method() === "POST") {
      const body = request.postDataJSON() as { text?: unknown };
      const { urls, invalid } = parseMockResourceBatch(body.text);
      const added: MockSavedLink[] = [];
      const duplicates: string[] = [];
      const failed: Array<{ url: string; code: "timeout"; message: string; retryable: boolean }> = [];
      for (const candidate of urls) {
        if (savedLinks.some((link) => link.url === candidate)) {
          duplicates.push(candidate);
        } else if (candidate === X_ARTICLE_URL) {
          savedLinks.push({ ...X_ARTICLE_LINK, xArticle: { ...X_ARTICLE_LINK.xArticle! } });
          added.push(X_ARTICLE_LINK);
        } else if (candidate === ORDINARY_RESOURCE_URL) {
          savedLinks.push({ ...ORDINARY_RESOURCE_LINK });
          added.push(ORDINARY_RESOURCE_LINK);
        } else if (candidate === FAILED_X_ARTICLE_URL) {
          failed.push({
            url: candidate,
            code: "timeout",
            message: "The deterministic X Article mock timed out.",
            retryable: true,
          });
        } else {
          invalid.push(candidate);
        }
      }
      const response = {
        ok: true,
        added: added.map(toMockSavedLinkSummary),
        duplicates,
        invalid,
        failed,
      };
      handles.linkSaveResponses.push(response);
      assertBodyFreeSavedLinkResponse(response);
      return route.fulfill({ json: response });
    }
    if (request.method() === "DELETE") {
      const body = request.postDataJSON() as { id?: unknown };
      const id = typeof body.id === "string" ? body.id : "";
      const index = savedLinks.findIndex((link) => link.id === id);
      if (index < 0) {
        return route.fulfill({ status: 404, json: { ok: false, error: "link not found" } });
      }
      savedLinks.splice(index, 1);
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ status: 405, json: { ok: false, error: "method not allowed" } });
  });
  const generatedRecords: Array<Record<string, unknown>> = [];
  const extractiveContent: Record<string, Record<string, unknown>> = {
    diagram: DIAGRAM_GENERATION.content,
    blog: { kind: "blog", title: "Research article", markdown: "# Research article\n\nCited findings from the completed research." },
    slides: { kind: "slides", slides: [{ title: "First finding", bullets: ["Cited evidence"] }, { title: "Second finding", bullets: ["Supporting evidence"] }] },
    infographic: { kind: "infographic", stats: [{ value: "42%", context: "A cited research finding" }] },
    thread: { kind: "thread", posts: [{ pre: "1/2", text: "First cited finding" }, { pre: "2/2", text: "Second cited finding" }] },
  };
  await page.route(/\/api\/research\/generations/, async (route) => {
    if (route.request().url().includes("/readiness")) {
      await route.fulfill({
        json: {
          ok: true,
          providers: {
            local: {
              ready: false,
              voices: [],
              hint: "Download a local voice in Settings → Voice.",
            },
            elevenlabs: {
              ready: false,
              defaultVoiceId: "eleven-default",
              hint: "Set ELEVENLABS_API_KEY in Vault settings.",
            },
          },
          ffmpeg: {
            ready: false,
            hint: "Install ffmpeg and ffprobe.",
          },
          podcast: {
            ready: false,
            hint: "Download a local voice or configure ElevenLabs.",
          },
          shortVideo: {
            ready: false,
            hint: "Install ffmpeg and download a local voice.",
          },
          longVideo: {
            ready: false,
            hint: "Install ffmpeg and download a local voice.",
          },
        },
      });
      return;
    }
    if (route.request().url().includes("/infographic")) {
      return route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="white"/><text x="24" y="80" fill="black" font-size="32">42% — cited finding</text></svg>' });
    }
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as { kind: string; sourceMissionId: string };
      handles.createdGenerationBodies.push(body);
      const generation = { ...DIAGRAM_GENERATION, id: `gen-${body.kind}-1`, kind: body.kind, sourceMissionId: body.sourceMissionId, content: extractiveContent[body.kind] };
      generatedRecords.push(generation);
      await route.fulfill({ json: { ok: true, generation } });
      return;
    }
    if (route.request().method() === "DELETE") {
      const { id } = route.request().postDataJSON() as { id: string };
      const index = generatedRecords.findIndex(record => record.id === id);
      if (index >= 0) generatedRecords.splice(index, 1);
      return route.fulfill({ json: { ok: true } });
    }
    await route.fulfill({ json: { ok: true, generations: generatedRecords } });
  });
  return handles;
}

/** Dispatch the mode switch once the shell is hydrated; re-fire until the
 *  surface mounts so a slow cold compile can't lose the event to a race.
 *  The room component is code-split (next/dynamic), so the first entry also
 *  waits on the dev server compiling its chunk — observed ~15s cold, worse
 *  with several workers booting in parallel; hence the generous budget. */
async function enterResearchDesk(page: Page) {
  // The primary navigation is intentionally hidden on phone and tablet.
  await page.locator("#shell-main-content").waitFor({ timeout: 60_000 });
  await expect(async () => {
    await page.evaluate(() =>
      window.dispatchEvent(new CustomEvent("cave:navigate-mode", { detail: { mode: "surface:researcher-desk" } })),
    );
    await expect(page.locator(".research-desk")).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 90_000 });
}

async function openResearchDesk(page: Page, options: MockResearchApiOptions = {}): Promise<BootHandles> {
  const handles = await mockResearchApis(page, options);
  await page.goto("/");
  await enterResearchDesk(page);
  return handles;
}

function deskTab(page: Page, name: string | RegExp) {
  return page
    .getByRole("tablist", { name: "Research desk views" })
    .getByRole("tab", { name });
}

// ─────────────────────────────────────────────────────────────────────────────

test.describe("research desk tabs", () => {
  // Boot cost dominates: page load + role-surface chunk compile on a cold
  // `next dev` under parallel workers. The default 60s test budget reads
  // slow-compile as failure; triple it (same pattern as other cold-boot specs).
  test.describe.configure({ timeout: 180_000 });

  test("Research styles load only after enabled room activation", async ({ page }, testInfo) => {
    await mockResearchApis(page);
    let available = true;
    let enabled = false;
    await page.route("**/api/research/capability", route => route.fulfill({
      json: { ok: true, available, enabled, reason: enabled ? "available" : available ? "disabled" : "not-installed" },
    }));
    const researchRules = () => page.evaluate(() => {
      const collect = (rules: CSSRuleList): string[] => Array.from(rules).flatMap(rule => {
        const own = "selectorText" in rule && String(rule.selectorText).includes(".research-desk") ? [rule.cssText] : [];
        return "cssRules" in rule ? [...own, ...collect((rule as CSSGroupingRule).cssRules)] : own;
      });
      return Array.from(document.styleSheets).flatMap(sheet => collect(sheet.cssRules));
    });

    // Each navigation starts a fresh document. Styles cached after a prior
    // activation are deliberately outside this first-use boundary.
    for (available of [true, false]) {
      await page.goto("/");
      await page.locator("#shell-main-content").waitFor();
      expect.soft(await researchRules(), "Home loads no Research desk styles").toEqual([]);
      await expect(async () => {
        await page.evaluate(() => window.dispatchEvent(new CustomEvent("cave:navigate-mode", {
          detail: { mode: "surface:researcher-desk" },
        })));
        await expect(page.getByText(available ? "Research is disabled" : "Research is not installed", { exact: true })).toBeVisible({ timeout: 3_000 });
      }).toPass({ timeout: 30_000 });
      expect.soft(await researchRules(), "Unavailable Research loads no desk styles").toEqual([]);
    }

    available = enabled = true;
    await page.goto("/");
    await enterResearchDesk(page);
    await expect(page.locator(".research-desk")).toHaveCSS("display", "flex");
    await expect.poll(async () => (await researchRules()).length).toBeGreaterThan(0);
    await page.emulateMedia({ reducedMotion: "reduce" });
    const appearances = [];
    for (const appearance of [
      { theme: "coven", mode: "dark", width: 1280, height: 900 },
      { theme: "coven", mode: "light", width: 390, height: 844 },
      { theme: "claymorphism", mode: "dark", width: 768, height: 1024 },
    ]) {
      await page.setViewportSize(appearance);
      await page.evaluate(({ theme, mode }) => {
        document.documentElement.dataset.theme = theme;
        document.documentElement.dataset.mode = mode;
      }, appearance);
      const styles = await page.locator(".research-desk, .research-mission-detail__body, #research-mission-title").evaluateAll(nodes => nodes.map(node => {
        const css = getComputedStyle(node);
        return {
          element: node.id || node.className,
          display: css.display, direction: css.flexDirection, columns: css.gridTemplateColumns,
          color: css.color, background: css.backgroundColor, fontSize: css.fontSize,
          padding: css.padding, gap: css.gap, width: css.width, height: css.height,
          containerName: css.containerName, containerType: css.containerType,
        };
      }));
      appearances.push({ ...appearance, styles });
    }
    await testInfo.attach("research-computed-styles.json", {
      body: JSON.stringify(appearances, null, 2), contentType: "application/json",
    });
  });

  test("Desk preserves readable title width with stored rail sizes", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.addInitScript(() => {
      localStorage.setItem("cave:research:desk-queue-width", "440");
      localStorage.setItem("cave:research:desk-rail-width", "520");
    });
    await openResearchDesk(page);
    const title = page.locator("#research-mission-title");
    await expect(title).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("desk-stored-widths.png") });
    const bounds = await title.boundingBox();
    expect(bounds!.width).toBeGreaterThanOrEqual(400);
    await expect(page.locator(".research-mission-detail__body")).toHaveAttribute("data-evidence-open", "false");
  });

  test("removing a resizing divider restores the cursor without leaving Desk", async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await openResearchDesk(page);
    // A 1600px and wider desk opens with evidence showing (#6922).
    await expect(page.getByLabel("Run evidence and links")).toBeVisible();
    const divider = page.getByRole("separator", { name: "Resize the evidence inspector" });
    const previous = await page.evaluate(() => ({ cursor: document.body.style.cursor, userSelect: document.body.style.userSelect }));
    const bounds = await divider.boundingBox();
    expect(bounds).not.toBeNull();
    await page.mouse.move(bounds!.x + bounds!.width / 2, bounds!.y + 40);
    await page.mouse.down();
    await page.mouse.move(bounds!.x - 24, bounds!.y + 40);
    await expect.poll(() => page.evaluate(() => document.body.style.cursor)).toBe("col-resize");
    // Keyboard activation can remove the captured separator before mouseup.
    const collapse = page.getByRole("button", { name: "Back to run — collapse evidence inspector" });
    await collapse.focus();
    await page.keyboard.press("Enter");
    await expect(divider).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => ({ cursor: document.body.style.cursor, userSelect: document.body.style.userSelect }))).toEqual(previous);
    await page.mouse.up();
    await expect(page.locator("#research-mission-title")).toBeVisible();
  });

  /** A tab is loaded once its own heading (and Studio's card grid) render, not
   *  just its panel: a capture before that shows the loading skeleton (#6920). */
  async function expectTabContent(panel: Locator, name: string) {
    const content = name === "Desk" ? panel.locator("#research-mission-title")
      : name === "Prompt" ? panel.getByRole("heading", { name: "New research" })
      : panel.getByRole("heading", { name, exact: true });
    await expect(content).toBeVisible();
    if (name === "Studio") await expect(panel.locator(".research-studio-card")).toHaveCount(8);
  }

  for (const viewport of [{ width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1280, height: 900 }, { width: 1920, height: 1080 }]) {
    test(`all Research Desk views fit ${viewport.width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      await openResearchDesk(page);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.evaluate(({ theme, mode }) => {
        document.documentElement.dataset.theme = theme;
        document.documentElement.dataset.mode = mode;
      }, { theme: viewport.width === 768 ? "claymorphism" : "coven", mode: viewport.width === 390 || viewport.width === 1920 ? "light" : "dark" });
      for (const name of ["Prompt", "Desk", "Library", "Studio", "Resources"]) {
        await deskTab(page, new RegExp(`^${name}`)).click();
        const panel = page.getByRole("tabpanel", { name: new RegExp(`^${name}`) }).first();
        await expect(panel).toBeVisible();
        await expectTabContent(panel, name);
        await expect.poll(() => panel.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
        await page.screenshot({ path: testInfo.outputPath(`${name.toLowerCase()}-${viewport.width}.png`) });
      }
      await deskTab(page, /^Resources/).focus();
      await page.keyboard.press("Home");
      await expect(deskTab(page, /^Prompt/)).toHaveAttribute("tabindex", "0");
      await page.keyboard.press("ArrowRight");
      await expect(deskTab(page, /^Desk/)).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(deskTab(page, /^Desk/)).toHaveAttribute("aria-selected", "true");
      await deskTab(page, /^Desk/).click();
      const compact = page.getByRole("group", { name: "Desk panes", exact: true });
      if (viewport.width <= 768) {
        await expect(compact).toBeVisible();
        await compact.getByRole("button", { name: /^Runs/ }).click();
        await expect(page.getByRole("navigation", { name: "Research missions" })).toBeVisible();
        await page.getByRole("navigation", { name: "Research missions" }).getByRole("button", { name: new RegExp(CHECKPOINT_MISSION.title) }).click();
        await expect(page.locator("#research-mission-title")).toBeVisible();
      }
      if (viewport.width >= 1600) {
        // Wide screens open the desk with evidence showing (#6922); collapse it
        // first so the disclosure round trip below still runs.
        await expect(page.getByLabel("Run evidence and links")).toBeVisible();
        await page.getByRole("button", { name: "Back to run — collapse evidence inspector" }).click();
      }
      await page.getByRole("button", { name: /^Open the evidence inspector/ }).click();
      await expect(page.getByLabel("Run evidence and links")).toBeVisible();
      await expect(page.getByRole("button", { name: "Back to run — collapse evidence inspector" })).toBeFocused();
      await page.getByRole("button", { name: "Back to run — collapse evidence inspector" }).click();
      await expect(page.locator("#research-mission-title")).toBeVisible();
      await expect(page.getByRole("button", { name: /^Open the evidence inspector/ })).toBeFocused();
      const continueButton = page.locator(".research-mission-actions button", { hasText: "Continue to iteration" });
      await continueButton.scrollIntoViewIfNeeded();
      await expect(continueButton).toBeInViewport();
      if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) {
        expect((await continueButton.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        expect((await deskTab(page, /^Desk/).boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
    });
  }

  test("all Research Desk views remain navigable with doubled text size", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openResearchDesk(page);
    // Settled indicators, so each capture shows the tab it names.
    await page.emulateMedia({ reducedMotion: "reduce" });
    const title = page.locator("#research-mission-title");
    await expect(title).toBeVisible();
    let originalTitleSize = Number.NaN;
    await expect.poll(async () => {
      originalTitleSize = await title.evaluate(node => parseFloat(getComputedStyle(node).fontSize));
      return originalTitleSize;
    }).toBeGreaterThan(0);
    // The run's eyebrow is a host label (research-room.css); it used to be a
    // literal 9.5px that ignored the text size (#6920).
    const eyebrow = page.locator(".research-mission-detail__eyebrow").first();
    const originalEyebrowSize = await eyebrow.evaluate(node => parseFloat(getComputedStyle(node).fontSize));
    expect(originalEyebrowSize).toBeGreaterThanOrEqual(10);
    await page.locator("html").evaluate(node => {
      const styles = getComputedStyle(node);
      const rootSize = parseFloat(styles.fontSize);
      const tokens = ["2xs", "xs", "sm", "base", "md", "lg", "xl", "display"]
        .map(size => [`--text-${size}`, parseFloat(styles.getPropertyValue(`--text-${size}`))] as const);
      node.style.fontSize = `${rootSize * 2}px`;
      for (const [token, size] of tokens) node.style.setProperty(token, `${size * 2}px`);
    });
    await expect.poll(() => title.evaluate(node => parseFloat(getComputedStyle(node).fontSize))).toBe(originalTitleSize * 2);
    await expect.poll(() => eyebrow.evaluate(node => parseFloat(getComputedStyle(node).fontSize))).toBe(originalEyebrowSize * 2);
    for (const name of ["Prompt", "Desk", "Library", "Studio", "Resources"]) {
      await deskTab(page, new RegExp(`^${name}`)).click();
      const panel = page.getByRole("tabpanel", { name: new RegExp(`^${name}`) }).first();
      await expect(panel).toBeVisible();
      await expectTabContent(panel, name);
      await expect.poll(() => panel.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: testInfo.outputPath(`${name.toLowerCase()}-doubled-text.png`) });
    }
    await deskTab(page, /^Desk/).click();
    await page.getByRole("button", { name: /^Open the evidence inspector/ }).click();
    await expect(page.getByLabel("Run evidence and links")).toBeVisible();
    const collapse = page.getByRole("button", { name: "Back to run — collapse evidence inspector" });
    await expect(collapse).toBeFocused();
    await page.keyboard.press("Enter");
    const continueButton = page.locator(".research-mission-actions button", { hasText: "Continue to iteration" });
    await continueButton.scrollIntoViewIfNeeded();
    await expect(continueButton).toBeInViewport();
  });

  test("tab strip has five tabs and the Desk shows runs rail, stepper, and checkpoint actions", async ({ page }) => {
    const handles = await openResearchDesk(page);
    const desk = page.locator(".research-desk");

    // Five tabs with real tablist semantics; missions exist, so the surface
    // lands on the Desk by default.
    const tablist = page.getByRole("tablist", { name: "Research desk views" });
    await expect(tablist.getByRole("tab")).toHaveCount(5);
    for (const name of ["Prompt", "Desk", "Library", "Studio", "Resources"]) {
      await expect(tablist.getByRole("tab", { name: new RegExp(`^${name}`) })).toBeVisible();
    }
    await expect(deskTab(page, /^Desk/)).toHaveAttribute("aria-selected", "true");

    // Runs rail lists every mission with its status.
    const rail = desk.getByRole("navigation", { name: "Research missions" });
    for (const mission of MISSIONS) {
      await expect(rail.getByRole("button", { name: new RegExp(mission.title) })).toBeVisible();
    }
    // The attention line derives from the full mission set and uses the
    // "Waiting on you" group's words (#6917).
    await expect(rail.getByText(/1 waiting on you/)).toBeVisible();
    // The run list's headings follow the same groups, words and order as the
    // scope chips (decision 14 on #6910).
    await expect(rail.locator(".research-mission-nav__section-title > span:first-child")).toHaveText([
      "Running", "Waiting on you", "Failed", "Finished",
    ]);
    // Every surface reads the same groups and words (#6917): the header counts
    // Running and the review pill counts Waiting on you. Wide layouts carry
    // no second, unnumbered dot on the Desk tab.
    await expect(page.locator(".role-surface-status")).toContainText(/· 1 running/);
    const pill = page.locator(".research-desk__status-review");
    const tabDot = page.locator(".research-desk__tab-dot");
    await expect(pill).toHaveText(/^1 waiting on you/);
    await deskTab(page, /^Library/).click();
    await expect(deskTab(page, /^Desk/)).toHaveAccessibleName("Desk");
    await expect(tabDot).toBeHidden();
    await expect(pill).toHaveText(/^1 waiting on you/);
    // Phones hide the pill below 560px, so the Desk tab keeps its dot there
    // and speaks the pill's words (decision 15a on #6910).
    const wide = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(pill).toBeHidden();
    await expect(tabDot).toBeVisible();
    await expect(deskTab(page, /^Desk/)).toHaveAccessibleName("Desk — 1 waiting on you");
    if (wide) await page.setViewportSize(wide);
    await expect(tabDot).toBeHidden();
    await deskTab(page, /^Desk/).click();
    await expect(tabDot).toHaveCount(0);

    // 6-phase stepper: Scope first, six phases, and the runner's plumbing
    // "trigger" step (present in the mock data) never renders a label.
    const steps = desk.locator(".research-desk-stepper__track .research-desk-step");
    await expect(steps).toHaveCount(6);
    await expect(steps.first()).toContainText("Scope");
    // The phase that waits on a person is called Decide (Cave #6919).
    await expect(steps.nth(4)).toContainText("Decide");
    await expect(steps.last()).toContainText("Publish");
    // Publish stays pending until something is published (Cave #6918): this
    // checkpoint is at iteration 1 of 4 and has only a working draft.
    await expect(steps.last()).toHaveClass(/research-desk-step--pending/);
    await expect(steps.last().locator(".research-desk-step__meta")).toHaveText("pending");
    await expect(desk.locator(".research-desk-stepper__track")).not.toContainText("Trigger");

    // Checkpoint mission is selected (first unarchived) → checkpoint action
    // bar: Continue to iteration 2 of 4 + Finish now on the left, Cancel/Archive
    // on the right.
    await expect(desk.locator("#research-mission-title")).toHaveText(CHECKPOINT_MISSION.title);
    // Plain words, not raw values: the mode, the attention group and the
    // iteration; the reason stands without a kicker repeating the status
    // (Cave #6919).
    await expect(desk.locator(".research-mission-detail__eyebrow").first()).toHaveText(
      /^Sweep · Waiting on you · Iteration 1 of 4 · updated /,
    );
    await expect(desk.locator(".research-mission-decision")).toHaveText("Checkpoint after every pass for review.");
    // Every number on the checkpoint card matches a visible list (Cave #6918):
    // two used sources, one conflicting, and a heading that counts the list.
    const checkpointCard = desk.getByRole("region", { name: "What changed in iteration 1" });
    await expect(checkpointCard.locator(".research-desk-tile")).toHaveText(
      ["2 sources used", "1 conflicting"],
      { useInnerText: true },
    );
    const usedSources = checkpointCard.getByRole("region", { name: "Sources used (2)" });
    await expect(usedSources.getByRole("listitem")).toHaveCount(2);
    const actions = desk.locator(".research-mission-actions");
    // Continue's accessible name is its full-consequence aria-label, so match
    // the visible iteration text instead of the role name.
    const continueButton = actions.locator("button", { hasText: "Continue to iteration 2 of 4" });
    await expect(continueButton).toBeVisible();
    await expect(continueButton).toHaveAttribute("aria-label", /start iteration 2 of 4/);
    await expect(actions.getByRole("button", { name: "Finish now" })).toBeVisible();
    await expect(actions.getByRole("button", { name: "Cancel run" })).toBeVisible();
    await expect(actions.getByRole("button", { name: "Archive" })).toBeVisible();
    await expect(desk.getByText("Refine direction before continuing")).toBeVisible();
    const direction = desk.getByLabel("Refined research direction");
    await desk.getByRole("button", { name: "Draft with familiar" }).click();
    await expect(direction).toHaveValue(
      "Verify the conflicting throughput claims against reproducible primary benchmarks, normalize cost per million vectors, and update the decision memo with one defensible ranking.",
    );
    await expect(desk.getByRole("button", { name: "Refine and continue" })).toBeEnabled();
    await expect.poll(() => handles.directionDraftBodies.length).toBe(1);
    expect(String(handles.directionDraftBodies[0].prompt)).toContain(
      "Produce one execution-ready refined direction",
    );
    expect(String(handles.directionDraftBodies[0].prompt)).toContain(
      "[conflicting] Vendor benchmarks blog",
    );
    expect(handles.directionDraftBodies[0].permissionMode).toBe("read");
    expect(handles.directionDraftBodies[0].reasoningEffort).toBe("medium");

    // The rail is one Artifacts|Sources toggle over a single pane. A run at a
    // checkpoint opens on Sources, where the conflicting source can be triaged.
    await desk.getByRole("button", { name: /^Open the evidence inspector/ }).click();
    const railTabs = desk.getByRole("tablist", { name: "Rail contents" });
    await expect(railTabs.getByRole("tab", { name: /^Sources/ })).toHaveAttribute("aria-selected", "true");
    const sourcesPane = desk.getByRole("tabpanel", { name: /^Sources/ });
    await expect(sourcesPane.getByRole("button", { name: /^Vendor benchmarks blog/ })).toBeVisible();
    await expect(sourcesPane.getByRole("button", { name: "Verify next iteration" })).toBeVisible();

    // Toggling shows the artifacts in the same pane — one list at a time, both
    // complete, with no second copy stacked below.
    await railTabs.getByRole("tab", { name: /^Artifacts/ }).click();
    const artifactsPane = desk.getByRole("tabpanel", { name: /^Artifacts/ });
    await expect(artifactsPane.getByText("Working synthesis")).toBeVisible();
    await expect(sourcesPane).toBeHidden();

    await desk.getByRole("button", { name: "Back to run — collapse evidence inspector" }).click();
    // Selecting the failed run surfaces its lastError and a Retry action.
    await rail.getByRole("button", { name: /Rust GUI toolkit scan/ }).click();
    await expect(desk.locator(".research-mission-stop")).toContainText(
      "The research session crashed before publishing.",
    );
    await expect(desk.locator(".research-mission-actions").getByRole("button", { name: /^Retry/ })).toBeVisible();
    // The run's failure owns the only Retry; a history-loading failure, if
    // any, offers Reload history instead (Cave #6918).
    await expect(desk.getByRole("button", { name: /^Retry/ })).toHaveCount(1);

    await desk.getByRole("button", { name: "View diagnostics" }).click();
    const diagnostics = page.getByRole("dialog", { name: /Research.*Diagnostics/ });
    await expect(diagnostics).toContainText("The research session crashed before publishing.");
    await expect(diagnostics).toContainText("sess-fail-1");
    await expect(diagnostics).toContainText("No flow run recorded");
    await diagnostics.getByText("Close", { exact: true }).click();
    await expect(diagnostics).toBeHidden();
  });

  test("a submitted question reaches its checkpoint and returns from conflicting evidence", async ({ page }) => {
    await openResearchDesk(page);
    const question = "Which published vector benchmarks can we independently verify?";
    const started = { ...CHECKPOINT_MISSION, id: "m-submitted", title: question, intent: question };
    let accepted = false;
    await page.route(/\/api\/research\/missions(?:\?.*)?$/, async (route) => {
      if (route.request().method() === "POST") {
        expect(route.request().postDataJSON().intent).toBe(question);
        accepted = true;
        return route.fulfill({ json: { ok: true, mission: { ...started, status: "planning", iterations: [], sources: [] } } });
      }
      return route.fulfill({ json: { ok: true, missions: accepted ? [started, ...MISSIONS] : MISSIONS } });
    });
    await deskTab(page, /^Prompt/).click();
    await page.getByLabel("What should we investigate?").fill(question);
    await page.getByRole("button", { name: "Start research" }).click();
    const title = page.locator("#research-mission-title");
    await expect(title).toHaveText(question);
    await deskTab(page, /^Library/).click();
    await page.getByRole("button", { name: /^2 waiting on you/ }).click();
    await expect(title).toHaveText(question);
    const conflict = page.getByRole("button", { name: /^1\s*conflicting$/ });
    await conflict.click();
    const sources = page.getByRole("tabpanel", { name: /^Sources/ });
    await expect(sources.getByRole("button", { name: /^Vendor benchmarks blog/ })).toBeVisible();
    await expect(sources.getByRole("button", { name: /^Qdrant pricing docs/ })).toHaveCount(0);
    await page.getByRole("button", { name: /^Back to run/ }).click();
    await expect(conflict).toBeFocused();
    await expect(title).toHaveText(question);
  });

  test("an artifact returns to its Library row and carries its source through Studio", async ({ page }) => {
    const handles = await openResearchDesk(page);
    await deskTab(page, /^Library/).click();
    const library = page.locator(".research-library");
    await library.getByRole("button", { name: "Rows" }).click();
    const search = library.getByRole("searchbox", { name: "Search artifacts" });
    await search.fill("Embedded analytics");
    const title = library.getByRole("button", { name: "View Embedded analytics findings" });
    await title.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: /research reader/ })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(title).toBeFocused();
    await expect(search).toHaveValue("Embedded analytics");
    await expect(library.locator("[data-view=rows]")).toBeVisible();
    await library.getByRole("button", { name: "Draft in Studio" }).click();
    const studio = page.locator(".research-studio");
    await expect(studio).toContainText("Embedded analytics findings");
    await studio.locator('button[data-kind="diagram"]').click();
    const dialog = page.getByRole("dialog", { name: "Generate Diagram" });
    await expect(dialog.getByLabel("Research run")).toHaveValue(COMPLETED_MISSION.id);
    await dialog.getByRole("button", { name: /Generate Diagram/ }).click();
    await expect.poll(() => handles.createdGenerationBodies.at(-1)).toMatchObject({ sourceMissionId: COMPLETED_MISSION.id, kind: "diagram" });
    await studio.getByRole("button", { name: "Diagram — Embedded analytics benchmark" }).click();
    await expect(page.getByRole("dialog").locator(".cm-mermaid-diagram svg[aria-roledescription]")).toBeVisible();
    await page.keyboard.press("Escape");
    await studio.getByRole("button", { name: "View run", exact: true }).click();
    await expect(page.locator("#research-mission-title")).toHaveText(COMPLETED_MISSION.title);
  });

  test("a mixed resource import identifies each entry and keeps rejected input", async ({ page }) => {
    await openResearchDesk(page);
    await deskTab(page, /^Resources/).click();
    const resources = page.locator(".research-res");
    await resources.getByRole("button", { name: "Add links", exact: true }).click();
    const input = resources.getByLabel("Add links");
    await input.fill([ORDINARY_RESOURCE_URL, LINKS[0].url, "malformed"].join("\n"));
    const preview = resources.getByRole("list", { name: "Import preview" });
    for (const state of ["Ready", "Already saved", "Invalid"]) {
      await expect(preview.getByText(state, { exact: true })).toBeVisible();
    }
    await input.press("Control+Enter");
    await expect(resources.getByText(/Saved 1 link · 1 already saved\./)).toBeVisible();
    await expect(input).toHaveValue("malformed");
  });

  test("Save with Use in adds the saved and already-saved links to the named run, once each (cave#7169)", async ({ page }) => {
    const handles = await openResearchDesk(page);
    await deskTab(page, /^Resources/).click();
    const resources = page.locator(".research-res");
    await resources.getByRole("button", { name: "Add links", exact: true }).click();
    // One new link, one saved but unused, one the run already has.
    await resources.getByLabel("Add links").fill([ORDINARY_RESOURCE_URL, LINKS[0].url, LINKS[2].url].join("\n"));

    // Use in starts unselected: Save alone never reaches into a run.
    const useIn = resources.locator("#research-resource-use-in");
    await expect(useIn).toHaveText("Just save for now");
    await useIn.click();
    await page.getByRole("menuitemradio", { name: COMPLETED_MISSION.title, exact: true }).click();
    const save = resources.getByRole("button", { name: `Save and use in “${COMPLETED_MISSION.title}”`, exact: true });
    await save.click();

    await expect(resources.getByRole("status").filter({
      hasText: `Saved 1 link · 2 already saved. Added 2 links to “${COMPLETED_MISSION.title}”; 1 was already there.`,
    })).toBeVisible();
    expect(handles.missionActionBodies.map((body) => [body.action, (body.source as { url?: string })?.url])).toEqual([
      ["attach-source", ORDINARY_RESOURCE_URL],
      ["attach-source", LINKS[0].url],
    ]);
    expect(handles.missionRequests.filter((request) => request.kind === "action").map((request) => request.missionId))
      .toEqual([COMPLETED_MISSION.id, COMPLETED_MISSION.id]);
  });

  test("Desk toolbar scopes runs and preserves focus mode", async ({ page }) => {
    await openResearchDesk(page);
    const desk = page.locator(".research-desk");
    const toolbar = desk.locator(".research-desk-toolbar");
    const rail = desk.getByRole("navigation", { name: "Research missions" });
    const filter = toolbar.getByRole("searchbox", {
      name: "Filter research runs",
    });

    await expect(filter).toHaveAttribute("placeholder", "Filter runs…");
    await page.keyboard.press("/");
    await expect(filter).toBeFocused();
    await expect(filter).toHaveValue("/");
    await filter.press("Escape");
    await expect(filter).toHaveValue("");

    await desk.getByRole("button", { name: /^Open the evidence inspector/ }).click();
    const railTabs = desk.getByRole("tablist", { name: "Rail contents" });
    await railTabs.getByRole("tab", { name: /^Artifacts/ }).click();
    await desk.getByRole("button", { name: "View Working synthesis" }).click();
    const reader = page.getByRole("dialog", {
      name: "Working synthesis — research reader",
    });
    await expect(reader).toBeVisible({ timeout: 15_000 });
    await reader.getByRole("button", { name: "Close" }).focus();
    await page.keyboard.press("/");
    await expect(filter).not.toBeFocused();
    await expect
      .poll(() => reader.evaluate((node) => node.contains(document.activeElement)))
      .toBe(true);
    await reader.getByRole("button", { name: "Close" }).click();

    const scopes = toolbar.getByRole("group", {
      name: "Filter runs by status",
    });
    // One attention classifier (#6917): the groups never overlap, so with the
    // four-run fixture each holds one run and together they add up to All.
    await expect(scopes.getByRole("button")).toHaveText([
      "All4", "Running1", "Waiting on you1", "Failed1", "Finished1",
    ]);
    await expect(
      scopes.getByRole("button", { name: "Running, 1 run", exact: true }),
    ).toBeVisible();
    // The toolbar no longer repeats the chips as a summary line.
    await expect(toolbar).not.toContainText(/need review|\d+ active/);
    await scopes.getByRole("button", { name: /^Waiting on you/ }).click();
    await expect(
      scopes.getByRole("button", { name: /^Waiting on you/ }),
    ).toHaveAttribute("aria-pressed", "true");
    // The run list's headings use the same groups and words (decision 14).
    await expect(rail.getByText("Waiting on you", { exact: true })).toBeVisible();
    await expect(rail.getByText(/^(?:Needs review|In progress)$/)).toHaveCount(0);
    await expect(
      rail.getByRole("button", { name: /Agent memory survey/ }),
    ).toHaveCount(0);

    await filter.fill("no matching research run");
    await expect(
      scopes.getByRole("button", { name: "Running, 0 runs", exact: true }),
    ).toBeVisible();
    await rail.getByRole("button", { name: "Clear filters" }).click();
    await expect(filter).toHaveValue("");
    await expect(
      scopes.getByRole("button", { name: "All" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      rail.getByRole("button", { name: /Agent memory survey/ }),
    ).toBeVisible();

    await toolbar.getByRole("button", { name: "Focus run" }).click();
    await expect(rail).toBeHidden();
    await expect(desk.getByLabel("Run evidence and links")).toHaveCount(0);
    await expect(
      toolbar.getByRole("button", { name: "Show workspace" }),
    ).toBeVisible();
    const focusedMain = await desk.locator(".research-desk__main").boundingBox();
    expect(focusedMain?.width ?? 0).toBeGreaterThan(900);

    await page.reload();
    await enterResearchDesk(page);
    await expect(
      desk.getByRole("button", { name: "Show workspace" }),
    ).toBeVisible();
    await desk.getByRole("button", { name: "Show workspace" }).click();
    await expect(rail).toBeVisible();
    await desk.getByRole("button", { name: /^Open the evidence inspector/ }).click();
    await expect(desk.getByLabel("Run evidence and links")).toBeVisible();

    await desk.getByRole("button", { name: "New research" }).click();
    await expect(deskTab(page, /^Prompt/)).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  test("Library shows the live ticker and artifact cards; the chosen tab survives a reload", async ({ page }) => {
    await openResearchDesk(page);
    await deskTab(page, /^Library/).click();

    const library = page.locator(".research-library");
    await expect(library).toBeVisible();

    // Live ticker from the running mission (real phase + pass, never invented).
    const ticker = library.locator(".research-library__ticker");
    await expect(ticker).toContainText("Last known run:");
    await expect(ticker).toContainText("Agent memory survey");
    await expect(ticker).toContainText("Gather");
    await expect(ticker.getByRole("button", { name: "Watch →" })).toBeVisible();

    // One artifact per mission that has one: checkpoint draft + running log +
    // completed report.
    await expect(library.getByText("3 artifacts from 3 runs")).toBeVisible();
    const publishedCard = library.locator(".research-library-card", {
      hasText: "Embedded analytics findings",
    });
    await expect(publishedCard).toBeVisible();
    // Published artifact with a knowledgeId gets the real Grimoire open path.
    await expect(
      publishedCard.getByRole("button", { name: "Open Embedded analytics findings in the Grimoire" }),
    ).toBeVisible();
    // The running mission's working draft reads as in-progress.
    await expect(
      library.locator(".research-library-card", { hasText: "Survey research log" }),
    ).toContainText("last recorded running");

    // Tab persistence: reload keeps the Library selection (cave:research:tab).
    await page.reload();
    await enterResearchDesk(page);
    await expect(deskTab(page, /^Library/)).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".research-library")).toBeVisible();
  });

  test("Library lists the fixture's autoresearch iterations, not the machine's ledger", async ({ page }) => {
    await openResearchDesk(page);
    await deskTab(page, /^Library/).click();
    const autoloop = page.locator(".research-library-autoloop");
    const summary = autoloop.locator(".research-library-autoloop__summary");
    await expect(summary).toContainText("Deep loop iterations");
    await expect(autoloop.locator(".research-library-autoloop__count")).toHaveText(String(AUTORESEARCH_ROWS.length));
    await summary.click();
    const rows = autoloop.getByRole("table").locator("tbody tr");
    await expect(rows).toHaveCount(AUTORESEARCH_ROWS.length);
    for (const [index, row] of AUTORESEARCH_ROWS.entries()) {
      await expect(rows.nth(index)).toContainText(row.slug);
    }
  });

  test("Studio renders 5 extractive + 3 readiness-gated media cards and drafts a diagram from the completed run", async ({ page }) => {
    const handles = await openResearchDesk(page);
    await deskTab(page, /^Studio/).click();

    const studio = page.locator(".research-studio");
    await expect(studio).toBeVisible();

    // Five real generation kinds render as enabled buttons (sources exist)…
    const creatable = studio.locator("button.research-studio-card:not([disabled])");
    await expect(creatable).toHaveCount(5);
    for (const label of ["Diagram", "Blog / article", "Slides", "Infographic", "Social thread"]) {
      await expect(creatable.filter({ hasText: label }).first()).toBeEnabled();
    }
    // …and the three media kinds are honest disabled buttons with actionable hints.
    const media = studio.locator("button.research-studio-card--media:disabled");
    await expect(media).toHaveCount(3);
    for (const label of ["Podcast", "Short video", "Long video"]) {
      await expect(media.filter({ hasText: label })).toBeDisabled();
    }

    // Create a diagram from the completed mission — the source is a labelled
    // dropdown valued by mission id.
    await studio.locator('button.research-studio-card[data-kind="diagram"]').click();
    const dialog = page.getByRole("dialog", { name: "Generate Diagram" });
    await expect(dialog).toBeVisible();
    const sourceSelect = dialog.getByLabel("Research run");
    await sourceSelect.selectOption(COMPLETED_MISSION.id);
    await expect(sourceSelect).toHaveValue(COMPLETED_MISSION.id);
    await dialog.getByRole("button", { name: "✦ Generate Diagram" }).click();

    // The POST carried the selected mission (directions empty → omitted).
    await expect
      .poll(() => handles.createdGenerationBodies.at(-1))
      .toEqual({ familiarId: FAMILIAR_ID, kind: "diagram", sourceMissionId: COMPLETED_MISSION.id });

    // The ready record renders as a row; its diagram renders through the chat
    // mermaid pipeline (real SVG, not raw source in a <pre>).
    await expect(dialog).toHaveCount(0);
    const row = studio.locator(".research-studio-row", { hasText: "Diagram — Embedded analytics benchmark" });
    await expect(row).toBeVisible();
    await expect(row).toContainText("ready · mermaid");
    await row.getByRole("button", { name: "◇ View diagram" }).click();
    // Two SVGs live in the diagram card (flowchart + expand-button icon) —
    // assert the mermaid document itself.
    await expect(
      row.locator(".cm-mermaid-diagram svg[aria-roledescription]"),
    ).toBeVisible({ timeout: 20_000 });
    await row.getByRole("button", { name: "◇ Hide diagram" }).click();
    await expect(row.locator(".cm-mermaid-diagram")).toHaveCount(0);

    // The viewer modal (opened from the row title) renders the diagram too,
    // with the mermaid source still inspectable under a disclosure.
    await row.getByRole("button", { name: "Diagram — Embedded analytics benchmark" }).click();
    const viewer = page.getByRole("dialog", { name: /Diagram — Embedded analytics benchmark/ });
    await expect(
      viewer.locator(".cm-mermaid-diagram svg[aria-roledescription]"),
    ).toBeVisible({ timeout: 20_000 });
    await viewer.getByText("Mermaid source").click();
    await expect(viewer.locator(".research-studio__code")).toContainText("graph TD;");
  });

  test("Studio creates, opens, exports and removes every extractive format", async ({ page, browserName }) => {
    await openResearchDesk(page);
    await deskTab(page, /^Studio/).click();
    const studio = page.locator(".research-studio");
    for (const kind of ["diagram", "blog", "slides", "infographic", "thread"]) {
      await studio.locator(`button.research-studio-card[data-kind="${kind}"]`).click();
      const config = page.getByRole("dialog");
      await config.getByLabel("Research run").selectOption(COMPLETED_MISSION.id);
      await config.getByRole("button", { name: /Generate / }).click();
      const row = studio.locator(`[data-generation-id="gen-${kind}-1"]`);
      await expect(row).toBeVisible();
      await row.locator("button.research-studio-row__title").focus();
      await page.keyboard.press("Enter");
      const viewer = page.getByRole("dialog");
      await expect(viewer).toBeVisible();
      if (kind === "diagram") {
        const summary = viewer.locator("summary");
        await viewer.getByRole("button", { name: "Close viewer", exact: true }).focus();
        for (let index = 0; index < 16 && !await summary.evaluate((node) => node === document.activeElement); index += 1) {
          await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
        }
        await expect(summary).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(viewer.locator("details")).toHaveAttribute("open", "");
      }
      if (kind === "blog") {
        await viewer.getByRole("button", { name: /Open in Markdown editor/ }).focus();
        await page.keyboard.press("Enter");
        const editor = page.getByRole("dialog");
        await editor.getByRole("textbox", { name: "Draft markdown" }).fill("# Edited findings\n\nMy local revision.");
        await editor.getByRole("button", { name: "Rich preview", exact: true }).click();
        await expect(editor.getByRole("heading", { name: "Edited findings" })).toBeVisible();
        const editedDownload = page.waitForEvent("download");
        await editor.getByRole("button", { name: /Download .md/ }).click();
        const edited = await editedDownload;
        expect(await edited.failure()).toBeNull();
        expect(await readFile((await edited.path())!, "utf8")).toBe("# Edited findings\n\nMy local revision.");
        await page.keyboard.press("Escape");
        await expect(viewer.getByRole("button", { name: /Open in Markdown editor/ })).toBeFocused();
        await expect(viewer).toContainText("Cited findings from the completed research.");
      }
      if (kind === "slides") {
        await viewer.getByRole("button", { name: "Next slide" }).click();
        await expect(viewer.locator(".research-studio-viewer__slide-title")).toHaveText("Second finding");
      }
      if (kind === "infographic") {
        await expect(viewer.getByRole("img", { name: /Infographic poster/ })).toBeVisible();
        const svg = page.waitForEvent("download");
        await viewer.getByRole("button", { name: /Download .svg/ }).click();
        const completedSvg = await svg;
        expect(completedSvg.suggestedFilename()).toMatch(/\.svg$/);
        expect(await completedSvg.failure()).toBeNull();
        expect(await readFile((await completedSvg.path())!, "utf8")).toContain("42% — cited finding");
      }
      const download = page.waitForEvent("download");
      await viewer.getByRole("button", { name: /Download .md/ }).click();
      const completedMarkdown = await download;
      expect(completedMarkdown.suggestedFilename()).toMatch(/\.md$/);
      expect(await completedMarkdown.failure()).toBeNull();
      const expectedContent: Record<string, string> = {
        diagram: "graph TD;", blog: "Cited findings from the completed research.",
        slides: "Second finding", infographic: "42%", thread: "Second cited finding",
      };
      expect(await readFile((await completedMarkdown.path())!, "utf8")).toContain(expectedContent[kind]);
      await page.keyboard.press("Escape");
      await expect(row.locator("button.research-studio-row__title")).toBeFocused();
      await row.getByRole("button", { name: "✕ Remove", exact: true }).click();
      await row.getByRole("button", { name: "Remove", exact: true }).click();
      await expect(row).toHaveCount(0);
    }
  });

  test("a card's Use in… works from the keyboard, and focus follows the link to its new group (cave#7169)", async ({ page }) => {
    const handles = await openResearchDesk(page);
    await deskTab(page, /^Resources/).click();
    const res = page.locator(".research-res");
    const card = res.locator(".research-res-card", { hasText: "acme/vector-bench" });
    await card.getByRole("button", { name: "Use in…" }).focus();
    await page.keyboard.press("Enter");

    // The list takes focus, so the keyboard never has to walk the whole page.
    const runs = page.getByRole("group", { name: "Runs" }).getByRole("button");
    await expect(runs.first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(runs.nth(1)).toBeFocused();
    await expect(runs.nth(1)).toHaveText(RUNNING_MISSION.title);
    await page.keyboard.press("Enter");

    await expect.poll(() => handles.missionActionBodies.length).toBe(1);
    expect(handles.missionRequests.at(-1)).toMatchObject({ kind: "action", missionId: RUNNING_MISSION.id });
    // The link is now used, so its card moves; focus and the result go with it.
    const moved = res.getByRole("region", { name: "Used in runs resources" })
      .locator(".research-res-card", { hasText: "acme/vector-bench" });
    await expect(moved.getByRole("button", { name: "Use in…" })).toBeFocused();
    await expect(moved.locator(".research-res-card__note")).toHaveText(`Added to “${RUNNING_MISSION.title}”.`);
  });

  test("each Use in… button names its link, and its list exists only while open (cave#7174)", async ({ page }) => {
    await openResearchDesk(page);
    await deskTab(page, /^Resources/).click();
    const res = page.locator(".research-res");
    const triggers = res.getByRole("button", { name: /^Use in… “.+”$/ });
    await expect(triggers.nth(1)).toBeVisible();
    const names = await triggers.evaluateAll((all) => all.map((button) => button.getAttribute("aria-label")));
    expect(new Set(names).size).toBe(names.length);

    const lists = page.getByRole("group", { name: "Runs" });
    await expect(lists).toHaveCount(0);
    await triggers.first().click();
    await expect(lists).toHaveCount(1);
    await expect(lists.getByRole("button").first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(lists).toHaveCount(0);
    await expect(triggers.first()).toBeFocused();

    await res.getByRole("button", { name: "Add links" }).click();
    await expect(res.locator("#research-resource-use-in")).toHaveAccessibleDescription("Just save for now");
  });

  test("inside an open link, Use in… is reachable by keyboard and Escape closes only the list (cave#7169)", async ({ page }) => {
    await openResearchDesk(page);
    await deskTab(page, /^Resources/).click();
    const res = page.locator(".research-res");
    await res.getByRole("button", { name: /acme\/vector-bench — open details/ }).click();
    const dialog = page.getByRole("dialog", { name: "acme/vector-bench" });
    const trigger = dialog.getByRole("button", { name: "Use in…" });
    await trigger.focus();
    await page.keyboard.press("Enter");
    const runs = page.getByRole("group", { name: "Runs" }).getByRole("button");
    await expect(runs.first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(runs.nth(1)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("group", { name: "Runs" })).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await expect(trigger).toBeFocused();
  });

  test("Resources previews URL batches, groups by workflow, filters by type, and restores detail focus", async ({ page }) => {
    await openResearchDesk(page);
    await deskTab(page, /^Resources/).click();

    const res = page.locator(".research-res");
    await expect(res).toBeVisible();
    await expect(res.getByText("3 saved", { exact: false })).toBeVisible();

    // Comma/newline batches get one live, categorized preview before saving.
    await res.getByRole("button", { name: "Add links", exact: true }).click();
    const intake = res.getByLabel("Add links");
    await expect(intake).toHaveClass(/focus-ring/);
    await expect(intake).toHaveAttribute("aria-keyshortcuts", "Meta+Enter Control+Enter");
    await intake.fill([
      "https://github.com/OpenCoven/coven-cave,https://arxiv.org/abs/2404.12345",
      "https://example.com/article",
    ].join("\n"));
    const preview = res.locator("#research-resource-intake-preview");
    await expect(preview).toContainText("3 links ready.");
    await expect(preview).toContainText("GitHub 1");
    await expect(preview).toContainText("Papers 1");
    await expect(preview).toContainText("Articles 1");
    await intake.fill("");

    // Usage shelves are exclusive and never depend on the Desk's selected run
    // (cave#7169): a link is either used by some run or not used yet.
    const groups = res.locator(".research-res__group");
    await expect(groups).toHaveCount(2);
    await expect(groups.nth(0)).toHaveAttribute("aria-label", "Not used yet resources");
    await expect(groups.nth(1)).toHaveAttribute("aria-label", "Used in runs resources");

    const uncited = res.getByRole("region", { name: "Not used yet resources" });
    const used = res.getByRole("region", { name: "Used in runs resources" });
    await expect(uncited.getByRole("button", { name: /^acme\/vector-bench/ })).toBeVisible();
    await expect(used).toContainText("Qdrant guide");
    await expect(used).toContainText("Efficient ANN search");
    await expect(used.locator(".research-res-card", { hasText: "Qdrant guide" })).toContainText("Used in 1 run");
    await expect(res).not.toContainText("Not cited yet");

    // Source-type filtering narrows the usage shelves without changing
    // their meaning, and All restores the complete view.
    await res.getByRole("button", { name: /^Docs 1$/ }).click();
    await expect(used).toContainText("Qdrant guide");
    await expect(used).not.toContainText("Efficient ANN search");
    await expect(uncited).toHaveCount(0);
    await res.getByRole("button", { name: /^All 3$/ }).click();
    await expect(uncited).toBeVisible();

    // Detail overlay: opens focus-trapped, closes back to the trigger.
    const opener = uncited.getByRole("button", { name: /acme\/vector-bench — open details/ });
    await opener.focus();
    await page.keyboard.press("Enter");
    const overlay = page.getByRole("dialog", { name: "acme/vector-bench" });
    await expect(overlay).toBeVisible();
    // Focus moved into the dialog (focus trap active).
    await expect
      .poll(() => page.evaluate(() => {
        const dialog = document.querySelector('.research-res-overlay__dialog');
        return Boolean(dialog && dialog.contains(document.activeElement));
      }))
      .toBe(true);
    await expect(overlay.locator(".research-res-overlay__sub")).toHaveText("github.com");

    // The rollout flag is not Context Pack consent. Resources has no
    // authoritative explicit pack selection, so the browser modal must stay
    // locked and must not place the remote URL in an iframe even when this
    // spec is run locally with both NEXT_PUBLIC_CAVE_RESEARCH_* flags enabled.
    const remoteRequests: string[] = [];
    page.on("request", (request) => {
      if (request.url() === "https://github.com/acme/vector-bench") {
        remoteRequests.push(request.url());
      }
    });
    const previewTrigger = overlay.getByRole("button", { name: "Preview in browser" });
    // Safari pointer activation does not focus buttons. Exercise the
    // keyboard path when asserting where keyboard focus returns.
    await previewTrigger.focus();
    await page.keyboard.press("Enter");
    const browserDialog = page.getByRole("dialog", { name: /Resource browser.*acme\/vector-bench/ });
    await expect(browserDialog).toContainText("Remote content is off");
    await expect(browserDialog.locator("iframe")).toHaveCount(0);
    expect(remoteRequests).toEqual([]);
    await browserDialog.getByRole("button", { name: "Close" }).click();
    await expect(previewTrigger).toBeFocused();

    await overlay.getByRole("button", { name: "Close resource details" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // Focus returns to the card title that opened it.
    await expect(opener).toBeFocused();
  });

  test("Resources opens papers edge-to-edge and Escape exits focus before closing", async ({ page }) => {
    await page.route("**/api/research/papers/pdf?id=2401.01234", async (route) => {
      await route.fulfill({
        path: "tests/fixtures/sample-paper.pdf",
        contentType: "application/pdf",
      });
    });
    await openResearchDesk(page);
    await deskTab(page, /^Resources/).click();

    const opener = page.getByRole("button", {
      name: /Efficient ANN search — open details/,
    });
    await opener.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Efficient ANN search" });
    await dialog.getByRole("button", { name: "Read", exact: true }).click();

    await expect(dialog).toHaveAttribute("data-reader", "true");
    await expect(dialog.getByRole("button", { name: "Download PDF" })).toBeVisible();
    const exitFocus = dialog.getByRole("button", { name: "Exit focus reader" });
    await expect(exitFocus).toBeVisible();
    await expect(exitFocus).toBeFocused();
    await expect(dialog.locator(".research-res-overlay__source")).toBeHidden();
    await expect(dialog.locator(".research-res-overlay__actions")).toBeHidden();
    const stage = dialog.locator(".research-paper-view__stage");
    await expect(stage).toHaveCSS("max-height", "none");
    await expect(stage).toHaveAttribute("data-status", "ready", { timeout: 15_000 });
    await expect
      .poll(() => dialog.locator(".research-paper-view__canvas").evaluate(
        (canvas) => (canvas as HTMLCanvasElement).width,
      ))
      .toBeGreaterThan(100);
    // Plain Tab must stay contained even when WebKit's native navigation skips
    // buttons. Start inside the cycle, not at a first/last wrapping boundary.
    for (const key of ["Tab", "Shift+Tab"]) {
      await exitFocus.focus();
      for (let index = 0; index < 8; index += 1) {
        await page.keyboard.press(key);
        await expect
          .poll(() => dialog.evaluate((node) => node.contains(document.activeElement)))
          .toBe(true);
      }
    }

    const viewport = page.viewportSize();
    const box = await dialog.boundingBox();
    expect(viewport).not.toBeNull();
    expect(box).not.toBeNull();
    expect(box!.x).toBeLessThanOrEqual(1);
    expect(box!.y).toBeLessThanOrEqual(1);
    expect(box!.width).toBeGreaterThanOrEqual(viewport!.width - 1);
    expect(box!.height).toBeGreaterThanOrEqual(viewport!.height - 1);

    await page.keyboard.press("Escape");
    await expect(dialog).not.toHaveAttribute("data-reader", "true");
    await expect(dialog.locator(".research-res-overlay__source")).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
  });

  test("Resources preserves a new batch typed while the previous save is in flight", async ({ page }) => {
    await openResearchDesk(page);

    let postedDraft: string | null = null;
    let releaseSaveResponse!: () => void;
    const saveResponse = new Promise<void>((resolve) => {
      releaseSaveResponse = resolve;
    });
    await page.route("**/api/research/links", async (route) => {
      if (route.request().method() !== "POST") {
        await route.fallback();
        return;
      }
      postedDraft = (route.request().postDataJSON() as { text?: string }).text ?? null;
      await saveResponse;
      await route.fulfill({
        json: {
          ok: true,
          added: [
            {
              id: "l-new",
              url: postedDraft,
              category: "other",
              title: "First batch",
              addedAt: iso(0),
              source: "desk",
            },
          ],
          duplicates: [],
          invalid: [],
          failed: [],
        },
      });
    });

    await deskTab(page, /^Resources/).click();
    const res = page.locator(".research-res");
    await res.getByRole("button", { name: "Add links", exact: true }).click();
    const intake = res.getByLabel("Add links");
    const firstBatch = "https://example.com/first-batch";
    const nextBatch = "https://example.com/next-batch";

    await intake.fill(firstBatch);
    await res.getByRole("button", { name: "Save 1 link", exact: true }).click();
    await expect.poll(() => postedDraft).toBe(firstBatch);

    await intake.fill(nextBatch);
    releaseSaveResponse();

    await expect(res.getByRole("status").filter({ hasText: "Saved 1 link." })).toBeVisible();
    await expect(intake).toHaveValue(nextBatch);
  });

  test("Resources ingests, reads, and attaches an X Article", async ({ page }) => {
    const handles = await openResearchDesk(page);
    const appOrigin = new URL(page.url()).origin;
    const thirdPartyRequests: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if ((url.protocol === "http:" || url.protocol === "https:") && url.origin !== appOrigin) {
        thirdPartyRequests.push(url.toString());
      }
    });

    await deskTab(page, /^Resources/).click();

    const resources = page.locator(".research-res");
    await resources.getByRole("button", { name: "Add links", exact: true }).click();
    const intake = resources.getByLabel("Add links");
    await intake.fill(`${X_ARTICLE_URL},\n${ORDINARY_RESOURCE_URL}`);
    await resources.getByRole("button", { name: "Save 2 links", exact: true }).click();
    await expect(resources.getByRole("status").filter({ hasText: "Saved 2 links." })).toBeVisible();

    const xArticleCard = resources.locator(".research-res-card", { hasText: X_ARTICLE_LINK.title });
    await expect(xArticleCard).toContainText("X Article");
    await expect(xArticleCard).toContainText("Open Coven");
    await expect(xArticleCard).toContainText(X_ARTICLE_LINK.xArticle!.excerpt);
    await expect(
      resources.locator(".research-res-card", { hasText: ORDINARY_RESOURCE_LINK.title }),
    ).toBeVisible();
    expect(handles.linkListResponses).not.toEqual([]);
    expect(handles.linkSaveResponses).not.toEqual([]);
    for (const response of [...handles.linkListResponses, ...handles.linkSaveResponses]) {
      assertBodyFreeSavedLinkResponse(response);
    }

    await xArticleCard.getByRole("button", { name: `${X_ARTICLE_LINK.title} — open details` }).click();
    const dialog = page.getByRole("dialog", { name: X_ARTICLE_LINK.title });
    await dialog.getByRole("button", { name: "Read article", exact: true }).click();
    await expect.poll(() => handles.linkDetailIds).toContain("x-article-1");
    const reader = page.getByRole("article", { name: `Reading ${X_ARTICLE_LINK.title}` });
    await expect(reader).toContainText(X_ARTICLE_BODY);
    await expect(reader).toBeFocused();
    expect(await reader.evaluate((element) => getComputedStyle(element).userSelect)).not.toBe("none");

    // cave#7169: the run is named at the moment of use, not taken from the Desk.
    await dialog.getByRole("button", { name: `Use in… “${X_ARTICLE_LINK.title}”`, exact: true }).click();
    await page.getByRole("group", { name: "Runs" })
      .getByRole("button", { name: CHECKPOINT_MISSION.title, exact: true }).click();
    await expect.poll(() => handles.missionActionBodies).toEqual([
      { action: "attach-saved-link", savedLinkId: "x-article-1", familiarId: "researcher" },
    ]);
    await expect(page.getByRole("status").filter({ hasText: "Added to “Vector DB pricing landscape”" })).toBeVisible();
    expect(thirdPartyRequests).toEqual([]);
  });

  test("Prompt starts a mission with selected X Article and ordinary quick saves", async ({ page }) => {
    const handles = await openResearchDesk(page, {
      initialLinks: [X_ARTICLE_LINK, ORDINARY_RESOURCE_LINK],
    });
    await deskTab(page, /^Prompt/).click();

    const prompt = page.locator(".research-intake");
    await prompt.getByRole("button", { name: /^Quick saves/ }).click();
    const saves = prompt.getByRole("region", { name: "Quick saves" });
    await expect(saves).toBeVisible();
    await expect(saves.getByRole("button", { name: new RegExp(X_ARTICLE_LINK.title) })).toBeVisible();
    await expect(saves.getByRole("button", { name: new RegExp(ORDINARY_RESOURCE_LINK.title) })).toBeVisible();

    const search = saves.getByRole("textbox", { name: "Search saves" });
    await search.fill("Ordinary research sibling");
    await saves.getByRole("button", { name: "Select all 1 result" }).click();
    await expect(prompt.getByText("1 ready for the first pass")).toBeVisible();

    await search.fill(X_ARTICLE_LINK.title);
    await saves.getByRole("button", { name: "Select all 1 result" }).click();
    await expect(prompt.getByText("2 ready for the first pass")).toBeVisible();
    await prompt.getByRole("button", { name: /^Quick saves/ }).click();
    await expect(prompt.getByRole("region", { name: "Quick saves" })).toHaveCount(0);

    const missionPrompt = "Compare how saved X Articles and ordinary links should enter a new research mission.";
    await prompt.getByLabel("What should we investigate?").fill(missionPrompt);
    await prompt.getByRole("button", { name: "Start research" }).click();

    await expect.poll(() => handles.createdMissionBodies.length).toBe(1);
    await expect.poll(() => handles.missionRequests.length).toBe(1);

    const createdBody = handles.createdMissionBodies[0] as Record<string, unknown>;
    expect(createdBody.familiarId).toBe(FAMILIAR_ID);
    expect(createdBody.intent).toBe(missionPrompt);
    expect(createdBody.savedLinkIds).toEqual(["x-article-1", "ordinary-sibling-1"]);
    expect(handles.missionActionBodies).toEqual([]);

    expect(handles.missionRequests[0]?.kind).toBe("create");
    expect(handles.missionRequests[0]?.missionId).toBe(PROMPT_CREATED_MISSION.id);

    await expect(deskTab(page, /^Desk/)).toHaveAttribute("aria-selected", "true");
    await expect(
      page.locator(".research-desk").getByRole("heading", { name: PROMPT_CREATED_MISSION.title }),
    ).toBeVisible();
  });

  test("Research mode keeps labels aligned and complete options reachable on narrow screens", async ({ page }, info) => {
    await openResearchDesk(page);
    await deskTab(page, /^Prompt/).click();
    const picker = page.getByRole("button", { name: "Research mode", exact: true });
    const menu = page.getByRole("menu", { name: "Research mode options" });
    // An empty draft routes to Brief, and Auto says why in plain words
    // (Cave #6919).
    await picker.press("ArrowDown");
    await expect(menu.getByRole("menuitemradio").first()).toContainText("no specific kind of research asked for");
    await expect(menu).not.toContainText("ambiguous");
    // The plan meta starts its own sentence (Cave #6919).
    await expect(menu.getByRole("menuitemradio", { name: /^Deep loop/ })).toContainText(
      "Iterative research with checkpoints you review. Up to 6 passes",
    );
    await menu.getByRole("menuitemradio").first().press("Escape");
    for (const width of [1280, 454, 320]) {
      await page.setViewportSize({ width, height: 800 });
      await picker.press("ArrowDown");
      const rows = menu.getByRole("menuitemradio");
      await expect(rows).toHaveCount(5);
      const layout = await rows.evaluateAll(items => items.map(item => {
        const label = item.querySelector('[data-slot="select-option-label"]')!;
        const detail = item.querySelector('[data-slot="select-option-detail"]')!;
        return {
          labelLeft: label.getBoundingClientRect().left,
          detailLeft: detail.getBoundingClientRect().left,
          height: item.getBoundingClientRect().height,
          clipped: detail.scrollWidth > detail.clientWidth || detail.scrollHeight > detail.clientHeight,
          right: item.getBoundingClientRect().right,
        };
      }));
      for (const row of layout) {
        expect(row.labelLeft).toBeCloseTo(layout[0].labelLeft, 0);
        expect(row.detailLeft).toBeCloseTo(layout[0].detailLeft, 0);
        // Client rectangles can differ by a few floating-point units after a transform.
        expect(row.height).toBeGreaterThanOrEqual(44 - 0.0001);
        expect(row.clipped).toBe(false);
        expect(row.right).toBeLessThanOrEqual(width);
      }
      await rows.first().press("End");
      await expect(rows.last()).toBeFocused();
      await menu.screenshot({ path: info.outputPath(`research-modes-${width}.png`) });
      await rows.last().press("Escape");
      await expect(picker).toBeFocused();
    }
    await picker.press("ArrowDown");
    await menu.getByRole("menuitemradio").first().press("End");
    await expect(menu.getByRole("menuitemradio").last()).toBeFocused();
    await menu.getByRole("menuitemradio").last().press("Enter");
    await expect(picker).toContainText("Deep loop");
  });

  test("Prompt shows the composer, opens the slash palette on '/', and the mode picker tracks typed intent", async ({ page }) => {
    await openResearchDesk(page);
    await deskTab(page, /^Prompt/).click();

    const intake = page.locator(".research-intake");
    await expect(intake.getByRole("heading", { name: "New research" })).toBeVisible();

    const intent = page.locator("#research-intent");
    await expect(intent).toBeVisible();

    // "/" at the end of the draft opens the command palette.
    await intent.click();
    await intent.pressSequentially("/");
    const palette = page.getByRole("listbox", { name: "Prompt commands" });
    await expect(palette).toBeVisible();
    for (const cmd of ["/brief", "/sweep", "/paper", "/deep", "/improve"]) {
      await expect(palette.getByRole("option", { name: new RegExp(`^${cmd} `) })).toBeVisible();
    }
    await intent.press("Escape");
    await expect(palette).toHaveCount(0);

    // Auto mode routing reacts to the typed intent: "whitepaper" → Paper.
    await intent.fill("Write a whitepaper on vector databases for our team");
    const modePicker = intake.getByRole("button", { name: "Research mode" });
    await expect(modePicker).toContainText("Auto · Paper");
    await expect(modePicker).toContainText("90 min");
    await expect(modePicker).toContainText("8 sources");

    // Selecting a mode is a manual override, said in plain words.
    await modePicker.click();
    await page.getByRole("menuitemradio", { name: /^Deep loop/ }).click();
    await expect(modePicker).toContainText("Deep loop");
    await expect(modePicker).not.toContainText("Auto");

    // Quick saves is a drawer docked to the bottom edge: collapsed by default
    // so the intake is not competing with a permanent list, and it says how
    // many saves it holds before you open it.
    const savesToggle = intake.getByRole("button", { name: /^Quick saves/ });
    await expect(savesToggle).toHaveAttribute("aria-expanded", "false");
    await expect(intake.getByRole("region", { name: "Quick saves" })).toHaveCount(0);

    await savesToggle.click();
    await expect(savesToggle).toHaveAttribute("aria-expanded", "true");

    // Opened, it lists the shared saved-links store, grouped rather than flat.
    const saves = intake.getByRole("region", { name: "Quick saves" });
    await expect(saves.getByRole("button", { name: /acme\/vector-bench/ })).toBeVisible();
    await expect(saves.getByRole("button", { name: /Qdrant guide/ })).toBeVisible();

    // The draft typed above ("vector databases") promotes its matches into a
    // suggested group, each explaining itself.
    await expect(saves.getByText("✦ Suggested for this prompt")).toBeVisible();
    await expect(saves.getByText(/matches “vector”/).first()).toBeVisible();

    // Attaching one reports back on the collapsed bar.
    await saves.getByRole("button", { name: /Qdrant guide/ }).click();
    await expect(intake.getByText("1 ready for the first pass")).toBeVisible();
  });

  test.describe("agentic topic recommendations", () => {
    test("only renders Suggested next topics while grounded cards exist", async ({ page }) => {
      const handles = await openResearchDesk(page);
      await deskTab(page, /^Prompt/).click();
      const section = page.getByRole("region", { name: "Suggested next topics" });
      await expect.poll(() => handles.recommendationRequests).toBeGreaterThan(0);
      await expect(section).toHaveCount(0);
      await expect(page.getByText("No grounded topics yet")).toHaveCount(0);

      handles.recommendationResponse = { recommendations: [START_TOPIC_RECOMMENDATION], reducedContext: false };
      handles.recommendationRevision = "ctx-v1-cccccccccccccccccccccccccccccccc";
      await expect(async () => {
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await expect(section.getByText(START_TOPIC_RECOMMENDATION.payload.topic)).toBeVisible({ timeout: 1000 });
      }).toPass({ timeout: 10000 });

      handles.recommendationResponse = { recommendations: [], reducedContext: true };
      await section.getByRole("button", { name: "Refresh topics" }).click();
      await expect(section).toHaveCount(0);
      await expect(page.getByText("Vault context is unavailable — using Research Desk evidence.")).toHaveCount(0);
    });

    test("grounds next topics in Desk evidence, ignores prompt typing, and only starts after activation", async ({ page }) => {
      const handles = await openResearchDesk(page);
      handles.recommendationResponse = {
        recommendations: [ADD_TO_PROMPT_RECOMMENDATION, START_TOPIC_RECOMMENDATION],
        reducedContext: false,
      };

      await deskTab(page, /^Prompt/).click();
      const intake = page.locator(".research-intake");
      const topics = intake.getByRole("region", { name: "Suggested next topics" });
      await expect(topics).toBeVisible();
      await expect(topics).toContainText("Compare vector index recall against latency");
      await expect(topics).toContainText("Mission");
      await expect(topics).toContainText("Vector DB pricing landscape");
      await expect(topics).toContainText("Saved link");
      await expect(topics).toContainText("acme/vector-bench");
      await expect(topics).toContainText("X Article 1881");
      await expect(topics).toContainText("Vault");
      await expect(topics).toContainText("Vector retrieval notes");
      await expect(topics.getByText("Why this surfaced").first()).toBeVisible();
      await expect(topics.getByText("Evidence trail").first()).toBeVisible();
      await expect(topics.getByText("Review required").first()).toBeVisible();
      await expect.poll(() => handles.recommendationRequests).toBeGreaterThan(0);
      expect(handles.recommendationMethods.every((method) => method === "GET")).toBe(true);

      // The durable context key deliberately excludes composer keystrokes.
      const requestsBeforeTyping = handles.recommendationRequests;
      const intent = page.locator("#research-intent");
      await intent.fill("Write a decision memo about vector indexing.");
      await page.waitForTimeout(700);
      expect(handles.recommendationRequests).toBe(requestsBeforeTyping);

      await topics.getByRole("button", { name: "Add to prompt", exact: true }).click();
      await expect(intent).toHaveValue(
        "Write a decision memo about vector indexing.\n\nUse the Vault's vector retrieval notes to define the acceptance thresholds.",
      );

      // A failed Vault lookup still preserves grounded Desk candidates, clearly
      // labeling the reduced snapshot instead of turning it into a false empty.
      handles.recommendationResponse = {
        recommendations: [START_TOPIC_RECOMMENDATION, ADD_TO_PROMPT_RECOMMENDATION].map((recommendation) => ({
          ...recommendation,
          rankReasons: [...recommendation.rankReasons, VAULT_REDUCED_CONTEXT_REASON],
        })),
        reducedContext: true,
      };
      await topics.getByRole("button", { name: "Refresh topics" }).click();
      await expect(topics.getByText("Vault context is unavailable — using Research Desk evidence.")).toBeVisible();

      // Read-only recommendation generation never creates a mission. That
      // happens only once the person explicitly activates Start mission.
      expect(handles.createdMissionBodies).toHaveLength(0);
      await topics.getByRole("button", { name: "Start mission", exact: true }).click();
      await expect.poll(() => handles.createdMissionBodies.length).toBe(1);
      expect(handles.createdMissionBodies[0]).toMatchObject({
        familiarId: FAMILIAR_ID,
        intent: START_TOPIC_RECOMMENDATION.payload.topic,
        mode: "brief",
        modeSource: "auto",
      });
      expect(handles.createdMissionBodies[0]).not.toHaveProperty("title");
      await expect(deskTab(page, /^Desk/)).toBeFocused();
      await page.keyboard.press("ArrowRight");
      await expect(deskTab(page, /^Library/)).toBeFocused();
    });

    test("routes duplicate topics to explicit mission refinement", async ({ page }) => {
      const handles = await openResearchDesk(page);
      handles.recommendationResponse = {
        recommendations: [REFINE_TOPIC_RECOMMENDATION],
        reducedContext: false,
      };

      await deskTab(page, /^Prompt/).click();
      const topics = page.getByRole("region", { name: "Suggested next topics" });
      await expect(topics.getByText(CHECKPOINT_MISSION.title).first()).toBeVisible();
      expect(handles.missionActionBodies).toHaveLength(0);

      await topics.getByRole("button", { name: "Refine mission", exact: true }).click();
      await expect.poll(() => handles.missionActionBodies.length).toBe(1);
      expect(handles.missionActionBodies[0]).toEqual({
        action: "refine",
        direction: CHECKPOINT_MISSION.title,
      });
      await expect(deskTab(page, /^Desk/)).toHaveAttribute("aria-selected", "true");
      await expect(deskTab(page, /^Desk/)).toBeFocused();
    });

    test("reuses auto routing for long recommendation topics without persisting a title", async ({ page }) => {
      const handles = await openResearchDesk(page);
      const longPaperRecommendation = topicRecommendation({
        id: "research-topic-long-paper",
        topic: LONG_PAPER_TOPIC,
        recommendationKind: "start-mission",
        evidenceRefs: [{ id: "vault:research/vector-notes", kind: "vault", label: "Vector retrieval notes" }],
      });
      handles.recommendationResponse = {
        recommendations: [longPaperRecommendation],
        reducedContext: false,
      };

      await deskTab(page, /^Prompt/).click();
      const topics = page.getByRole("region", { name: "Suggested next topics" });
      await expect(topics.getByText(LONG_PAPER_TOPIC)).toBeVisible();
      await topics.getByRole("button", { name: "Start mission", exact: true }).click();
      await expect.poll(() => handles.createdMissionBodies.length).toBe(1);
      expect(LONG_PAPER_TOPIC.length).toBeGreaterThan(160);
      expect(handles.createdMissionBodies[0]).toMatchObject({
        familiarId: FAMILIAR_ID,
        intent: LONG_PAPER_TOPIC,
        mode: "paper",
        modeSource: "auto",
      });
      expect(handles.createdMissionBodies[0]).not.toHaveProperty("title");
    });

    test("rejects a stale server fingerprint before any recommendation action", async ({ page }) => {
      const handles = await openResearchDesk(page);
      const staleFingerprint = "ctx-v1-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
      const currentFingerprint = "ctx-v1-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
      const staleRecommendation = topicRecommendation({
        id: "research-topic-stale",
        topic: START_TOPIC_RECOMMENDATION.payload.topic,
        recommendationKind: "start-mission",
        contextFingerprint: staleFingerprint,
        evidenceRefs: START_TOPIC_RECOMMENDATION.evidenceRefs,
      });
      handles.recommendationResponse = {
        recommendations: [staleRecommendation],
        reducedContext: false,
      };

      await deskTab(page, /^Prompt/).click();
      const topics = page.getByRole("region", { name: "Suggested next topics" });
      await expect(topics.getByText(START_TOPIC_RECOMMENDATION.payload.topic)).toBeVisible();

      handles.recommendationResponse = {
        recommendations: [{
          ...staleRecommendation,
          contextFingerprint: currentFingerprint,
        }],
        reducedContext: false,
      };
      await topics.getByRole("button", { name: "Start mission", exact: true }).click();
      await expect(topics.getByRole("alert")).toContainText(
        "Recommendations changed. Refresh topics before applying an action.",
      );
      expect(handles.createdMissionBodies).toHaveLength(0);
      await expect.poll(() => handles.recommendationUrls.some((url) =>
        url.includes(`contextFingerprint=${staleFingerprint}`),
      )).toBe(true);
    });

    test("keeps typing intact while Add to prompt waits for freshness", async ({ page }) => {
      const handles = await openResearchDesk(page);
      handles.recommendationResponse = {
        recommendations: [ADD_TO_PROMPT_RECOMMENDATION],
        reducedContext: false,
      };

      await deskTab(page, /^Prompt/).click();
      const intake = page.locator(".research-intake");
      const topics = intake.getByRole("region", { name: "Suggested next topics" });
      await expect(topics.getByRole("button", { name: "Add to prompt", exact: true })).toBeVisible();

      let releaseRevalidation!: () => void;
      handles.recommendationResponseDelay = new Promise<void>((resolve) => {
        releaseRevalidation = resolve;
      });
      await topics.getByRole("button", { name: "Add to prompt", exact: true }).click();
      await expect.poll(() => handles.recommendationUrls.some((url) =>
        url.includes(`contextFingerprint=${ADD_TO_PROMPT_RECOMMENDATION.contextFingerprint}`),
      )).toBe(true);

      const intent = page.locator("#research-intent");
      await intent.fill("Keep this newly typed draft.");
      handles.recommendationResponseDelay = null;
      releaseRevalidation();

      await expect(topics.getByRole("alert")).toContainText(
        "Prompt changed while checking this topic. It remains a suggestion.",
      );
      await expect(intent).toHaveValue("Keep this newly typed draft.");
    });

    test("refreshes cards on foreground when X or Vault evidence revision changes", async ({ page }) => {
      const handles = await openResearchDesk(page);
      const initialFingerprint = "ctx-v1-cccccccccccccccccccccccccccccccc";
      const refreshedFingerprint = "ctx-v1-dddddddddddddddddddddddddddddddd";
      const initialRecommendation = topicRecommendation({
        id: "research-topic-evidence-revision",
        topic: "Compare vector index recall against latency under our production workload",
        recommendationKind: "start-mission",
        contextFingerprint: initialFingerprint,
        evidenceRefs: START_TOPIC_RECOMMENDATION.evidenceRefs,
      });
      const refreshedRecommendation = {
        ...initialRecommendation,
        payload: {
          ...initialRecommendation.payload,
          topic: "Validate X Article claims with Vault retrieval thresholds before selecting an index",
        },
        contextFingerprint: refreshedFingerprint,
      };
      handles.recommendationResponse = {
        recommendations: [initialRecommendation],
        reducedContext: false,
      };

      await deskTab(page, /^Prompt/).click();
      const topics = page.getByRole("region", { name: "Suggested next topics" });
      await expect(topics.getByText(initialRecommendation.payload.topic)).toBeVisible();
      const generationRequests = handles.recommendationRequests;

      handles.recommendationResponse = {
        recommendations: [refreshedRecommendation],
        reducedContext: false,
      };
      handles.recommendationRevision = refreshedFingerprint;
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));

      await expect.poll(() => handles.recommendationRevisionRequests).toBeGreaterThan(0);
      await expect.poll(() => handles.recommendationRequests).toBeGreaterThan(generationRequests);
      await expect(topics.getByText(refreshedRecommendation.payload.topic)).toBeVisible();

      await topics.getByRole("button", { name: "Start mission", exact: true }).click();
      await expect.poll(() => handles.createdMissionBodies.length).toBe(1);
      expect(handles.createdMissionBodies[0]).toMatchObject({
        intent: refreshedRecommendation.payload.topic,
      });
    });

    test("coalesces revision checks while keyboard focus moves inside suggested topics", async ({ page, browserName }) => {
      const handles = await openResearchDesk(page);
      handles.recommendationResponse = {
        recommendations: [START_TOPIC_RECOMMENDATION],
        reducedContext: false,
      };

      await deskTab(page, /^Prompt/).click();
      const topics = page.getByRole("region", { name: "Suggested next topics" });
      const refresh = topics.getByRole("button", { name: "Refresh topics" });
      await expect(refresh).toBeVisible();
      await expect(topics.getByText(START_TOPIC_RECOMMENDATION.payload.topic)).toBeVisible();

      let releaseRevision!: () => void;
      handles.recommendationRevisionDelay = new Promise<void>((resolve) => {
        releaseRevision = resolve;
      });
      const revisionRequests = handles.recommendationRevisionRequests;
      const totalRequests = handles.recommendationRequests;

      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect.poll(() => handles.recommendationRevisionRequests).toBe(revisionRequests + 1);
      await refresh.focus();
      await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
      await expect(topics.getByText("View verification checks").first()).toBeFocused();
      await page.evaluate(() => {
        window.dispatchEvent(new Event("focus"));
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await page.waitForTimeout(100);

      expect(handles.recommendationRevisionRequests).toBe(revisionRequests + 1);
      expect(handles.recommendationRequests).toBe(totalRequests + 1);
      handles.recommendationRevisionDelay = null;
      releaseRevision();
    });

    test("moves review focus into the Desk tab", async ({ page }) => {
      const handles = await openResearchDesk(page);
      handles.recommendationResponse = {
        recommendations: [REVIEW_TOPIC_RECOMMENDATION],
        reducedContext: false,
      };

      await deskTab(page, /^Prompt/).click();
      const topics = page.getByRole("region", { name: "Suggested next topics" });
      await topics.getByRole("button", { name: "Review mission", exact: true }).click();
      await expect(deskTab(page, /^Desk/)).toHaveAttribute("aria-selected", "true");
      await expect(deskTab(page, /^Desk/)).toBeFocused();
    });
  });
});
