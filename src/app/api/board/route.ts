import { NextResponse } from "next/server";
import {
  createCard,
  loadBoard,
  OrchestrationValidationError,
  PRIORITIES,
  STATUSES,
  type CardPriority,
  type CardStatus,
} from "@/lib/cave-board";
import type {
  CardAsanaLink,
  CardGitHubLink,
  TaskDependency,
  TaskNextStep,
} from "@/lib/cave-board-types";
import type { ChatAttachment } from "@/lib/chat-attachments";
import { trustedProjectCwd } from "@/lib/cave-projects";
import { toBoardListCard } from "@/lib/board-list-card";
import { reconcileStaleTaskRunsBriefly } from "@/lib/server/task-run-liveness";

import { homedir } from "node:os";
import { resolveFamiliarWorkspace } from "@/lib/server/coven-oneshot";
import { assertUntaggedWorkspace } from "@/lib/server/chat-project-launch";
import { loadProjects } from "@/lib/cave-projects";
import { overlapsCavePrivateState } from "@/lib/cave-private-state";

export const dynamic = "force-dynamic";

const STATUS_VALUES = new Set<CardStatus>(STATUSES);
const PRIORITY_VALUES = new Set<CardPriority>(PRIORITIES);

export async function GET(request?: Request) {
  // Settle running tasks whose session provably ended before listing, so the
  // Board never shows a finished run as Running (#6562). Throttled and
  // fail-open: an unreachable daemon leaves every card as it is, and a slow
  // sweep holds the list for at most a couple of seconds.
  await reconcileStaleTaskRunsBriefly();
  let board;
  try {
    board = await loadBoard({ requireComplete: request?.headers.get("x-cave-complete-board") === "1" });
  } catch {
    return NextResponse.json({ ok: false, error: "The complete Board could not be read." }, { status: 503 });
  }
  // Lean list: Enhance proposal history is loaded per card by the inspector
  // from GET /api/board/<id> (#5690).
  return NextResponse.json({ ok: true, cards: board.cards.map(toBoardListCard) });
}

export async function POST(req: Request) {
  let body: {
    title?: string;
    notes?: string;
    status?: CardStatus;
    priority?: CardPriority;
    familiarId?: string | null;
    modelOverride?: string | null;
    modelOverrideHarness?: string | null;
    sessionId?: string | null;
    cwd?: string | null;
    familiarWorkspace?: boolean;
    projectId?: string | null;
    links?: string[];
    github?: CardGitHubLink[];
    asana?: CardAsanaLink[];
    labels?: string[];
    startDate?: string | null;
    endDate?: string | null;
    template?: string | null;
    steps?: { text: string }[];
    attachments?: ChatAttachment[];
    dependencies?: TaskDependency[];
    primaryBlockerId?: string | null;
    primaryBlockerPinned?: boolean;
    nextStep?: TaskNextStep | null;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid json body" }, { status: 400 });
  }
  if (!body.title || !body.title.trim()) {
    return NextResponse.json({ ok: false, error: "title required" }, { status: 400 });
  }
  // Reject unknown column/priority values so hand-edited or agent payloads cannot
  // plant strings that break Board filters and lifecycle inference.
  if (body.status !== undefined && !STATUS_VALUES.has(body.status)) {
    return NextResponse.json({ ok: false, error: "invalid status" }, { status: 400 });
  }
  if (body.priority !== undefined && !PRIORITY_VALUES.has(body.priority)) {
    return NextResponse.json({ ok: false, error: "invalid priority" }, { status: 400 });
  }
  // A card assigned to a project derives its cwd from that project server-side —
  // never from the client body, which could contradict the project (cave-pw83).
  let cwd = body.cwd ?? null;
  if (body.familiarWorkspace) {
    if (body.projectId || body.cwd || typeof body.familiarId !== "string") {
      return NextResponse.json({ ok: false, error: "Choose one task workspace." }, { status: 400 });
    }
    const workspace = await resolveFamiliarWorkspace(body.familiarId);
    if (!workspace || workspace === homedir() || overlapsCavePrivateState(workspace)) {
      return NextResponse.json({ ok: false, error: "Familiar workspace unavailable." }, { status: 409 });
    }
    try {
      assertUntaggedWorkspace(workspace, await loadProjects());
    } catch {
      return NextResponse.json({ ok: false, error: "Cannot use this workspace. Select an accessible project." }, { status: 409 });
    }
    cwd = workspace;
  }
  if (body.projectId) {
    const resolved = await trustedProjectCwd(body.projectId);
    if (!resolved.ok) {
      return NextResponse.json({ ok: false, error: "assigned project not found" }, { status: 409 });
    }
    cwd = resolved.root;
  }
  let card;
  try {
    card = await createCard({
      title: body.title,
      notes: body.notes,
      status: body.status,
      priority: body.priority,
      familiarId: body.familiarId,
      modelOverride: body.modelOverride,
      modelOverrideHarness: body.modelOverrideHarness,
      sessionId: body.sessionId,
      cwd,
      projectId: body.projectId,
      links: body.links,
      github: body.github,
      asana: body.asana,
      labels: body.labels,
      startDate: body.startDate,
      endDate: body.endDate,
      template: body.template,
      steps: body.steps,
      attachments: body.attachments,
      dependencies: body.dependencies,
      primaryBlockerId: body.primaryBlockerId,
      primaryBlockerPinned: body.primaryBlockerPinned,
      nextStep: body.nextStep,
    });
  } catch (error) {
    if (error instanceof OrchestrationValidationError) {
      return NextResponse.json(
        { ok: false, error: "orchestration_invalid", errors: error.errors },
        { status: 422 },
      );
    }
    throw error;
  }
  return NextResponse.json({ ok: true, card });
}
