import { expect, type Page, type Route } from "@playwright/test";

// A stateful, daemonless stand-in for everything the Projects page reads:
// the project registry, grants and groups, Board cards and sessions. Each
// mutation changes the store, so the page's own refetch sees what it wrote.

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export type GrantRow = { familiarId: string; projectId: string; access: "read" | "write" };
export type ProjectRow = {
  id: string;
  name: string;
  root: string;
  rootRealpath?: string;
  repoUrl?: string;
  createdAt: string;
  updatedAt: string;
};
export type CardRow = {
  id: string;
  title: string;
  status: string;
  lifecycle: string;
  familiarId: string | null;
  projectId: string | null;
  sessionId: string | null;
  createdAt: string;
  updatedAt: string;
  lifecycleAt: string;
};

export type ProjectsStore = {
  projects: ProjectRow[];
  grants: GrantRow[];
  cards: CardRow[];
  /** Chats archived through the page; the list leaves them out. */
  archivedSessionIds: string[];
  /** Where a project's path opens now, when that isn't its root; null when nothing is there. */
  folders: Record<string, string | null>;
  /** Every mutating request the page sent, in order. */
  requests: Array<{ method: string; path: string; body: unknown }>;
};

export type OpenOptions = {
  projects?: ProjectRow[];
  grants?: GrantRow[];
  /** Answer GET /api/projects with a 500 until this many requests have failed. */
  failProjectLoads?: number;
  folders?: ProjectsStore["folders"];
  /** Project ids whose folder holds Cave's private state. */
  privateStateProjectIds?: string[];
  storage?: Record<string, string>;
  /** The roster; the three seed familiars when omitted. */
  familiars?: typeof FAMILIARS;
};

/**
 * The page's clock starts at noon UTC today, so "3 hours ago" is always today
 * and "26 hours ago" always yesterday, whenever the suite runs. A run just
 * after midnight once put the "today" chat into yesterday (#6811).
 * Specs using this fixture pin the browser to UTC with `timezoneId`.
 */
const CLOCK_START = (() => {
  const now = new Date();
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12);
})();
const RUN_START = Date.now();
/** The fixture's present moment: noon UTC plus however long the run has taken. */
const clockNow = () => CLOCK_START + (Date.now() - RUN_START);
const iso = (msAgo: number) => new Date(clockNow() - msAgo).toISOString();

export function seedProjects(): ProjectRow[] {
  const at = iso(40 * DAY);
  return [
    { id: "repo-cave", name: "Coven Cave", root: "/workspace/coven-cave", rootRealpath: "/workspace/coven-cave", repoUrl: "https://github.com/OpenCoven/coven-cave", createdAt: at, updatedAt: at },
    { id: "repo-docs", name: "Coven Docs", root: "/workspace/coven-docs", rootRealpath: "/workspace/coven-docs", repoUrl: "https://github.com/OpenCoven/coven-docs", createdAt: at, updatedAt: at },
    { id: "repo-ui", name: "Coven UI", root: "/workspace/coven-ui", repoUrl: "https://github.com/OpenCoven/ui", createdAt: at, updatedAt: at },
    { id: "repo-atlas", name: "Atlas", root: "/workspace/atlas", rootRealpath: "/workspace/atlas", repoUrl: "https://github.com/acme/atlas", createdAt: at, updatedAt: at },
    { id: "ws-nova", name: "nova", root: "/home/cave/.coven/workspaces/familiars/nova", rootRealpath: "/home/cave/.coven/workspaces/familiars/nova", createdAt: at, updatedAt: at },
  ];
}

export const SEED_GRANTS: GrantRow[] = [
  { familiarId: "nova", projectId: "repo-cave", access: "write" },
  { familiarId: "nova", projectId: "repo-docs", access: "read" },
  { familiarId: "echo", projectId: "repo-cave", access: "read" },
  { familiarId: "nova", projectId: "ws-nova", access: "write" },
];

const FAMILIARS = [
  { id: "nova", display_name: "Nova", role: "Orchestrator", status: "active", icon: "ph:sparkle-fill" },
  { id: "echo", display_name: "Echo", role: "Researcher", status: "active", icon: "ph:sparkle-fill" },
  { id: "cody", display_name: "Cody", role: "Engineer", status: "active", icon: "ph:sparkle-fill" },
];

/** A full coven of nine, for the matrix's width budget (#6844). */
export const NINE_FAMILIARS: typeof FAMILIARS = [
  ...FAMILIARS,
  ...["Sage", "Wren", "Moss", "Iris", "Rook", "Lumen"].map((name) => ({
    id: name.toLowerCase(),
    display_name: name,
    role: "Helper",
    status: "active",
    icon: "ph:sparkle-fill",
  })),
];

// Cody has no grant of its own: the Coders group gives it Full on Coven Cave.
const GROUPS = [
  {
    id: "group-coders",
    name: "Coders",
    memberFamiliarIds: ["cody"],
    projectGrants: [{ projectId: "repo-cave", access: "write" }],
  },
];

function card(id: string, title: string, lifecycle: string, projectId: string, familiarId: string | null, msAgo: number): CardRow {
  const at = iso(msAgo);
  return {
    id,
    title,
    status: lifecycle === "completed" ? "done" : lifecycle === "queued" ? "backlog" : "in-progress",
    lifecycle,
    familiarId,
    projectId,
    sessionId: null,
    createdAt: at,
    updatedAt: at,
    lifecycleAt: at,
  };
}

function seedCards(): CardRow[] {
  return [
    card("card-review-1", "Ship the access matrix", "review", "repo-cave", "nova", 2 * HOUR),
    card("card-failed-1", "Fix the flaky soak lane", "failed", "repo-cave", "echo", 3 * HOUR),
    card("card-running-1", "Refactor the session rail", "running", "repo-cave", "nova", 10 * 60 * 1000),
    card("card-queued-1", "Write the release notes", "queued", "repo-cave", null, 5 * HOUR),
    card("card-done-1", "Tokenize the board styles", "completed", "repo-cave", "nova", 2 * DAY),
    card("card-queued-2", "Refresh the install guide", "queued", "repo-docs", "nova", 6 * HOUR),
  ];
}

function session(id: string, title: string, projectRoot: string, familiarId: string, status: string, msAgo: number) {
  const at = iso(msAgo);
  return {
    id,
    project_root: projectRoot,
    harness: "claude",
    title,
    status,
    exit_code: status === "running" ? null : 0,
    archived_at: null,
    created_at: at,
    updated_at: at,
    attention: { state: "none", since: null, reason: null },
    familiarId,
    origin: "chat",
    hasLocalConversation: true,
  };
}

const SESSIONS = [
  session("chat-live", "Rail refactor pairing", "/workspace/coven-cave", "nova", "running", 2 * 60 * 1000),
  session("chat-today", "Access matrix copy pass", "/workspace/coven-cave", "echo", "completed", 3 * HOUR),
  session("chat-yesterday", "Soak lane triage", "/workspace/coven-cave", "nova", "completed", 26 * HOUR),
  session("chat-earlier", "Token drift sweep", "/workspace/coven-cave", "nova", "completed", 6 * DAY),
  session("chat-docs", "Install guide outline", "/workspace/coven-docs", "nova", "completed", 2 * DAY),
];

function body(route: Route): Record<string, unknown> {
  try {
    return (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** Installs the mocks, opens `/?mode=projects`, and waits for the page. */
export async function openProjectsPage(page: Page, options: OpenOptions = {}): Promise<ProjectsStore> {
  const store: ProjectsStore = {
    projects: options.projects ?? seedProjects(),
    grants: [...(options.grants ?? SEED_GRANTS)],
    cards: seedCards(),
    archivedSessionIds: [],
    folders: options.folders ?? {},
    requests: [],
  };
  let projectLoadFailures = options.failProjectLoads ?? 0;
  const privateState = options.privateStateProjectIds ?? [];

  // Time keeps flowing from here; only the starting point is fixed.
  await page.clock.install({ time: clockNow() });

  await page.addInitScript((storage) => {
    window.localStorage.setItem("cave:active-familiar", "nova");
    window.localStorage.setItem("cave:onboarding:dismissed", "1");
    window.localStorage.setItem("cave:first-use:suppressed", "1");
    for (const [key, value] of Object.entries(storage)) {
      if (window.localStorage.getItem(key) === null) window.localStorage.setItem(key, value);
    }
  }, options.storage ?? {});

  await page.route("**/api/familiars**", (route) => route.fulfill({ json: { ok: true, familiars: options.familiars ?? FAMILIARS } }));
  // Registered first so the list route below answers list reads before it.
  await page.route("**/api/sessions/*", async (route) => {
    const request = route.request();
    if (request.method() !== "PATCH") return route.fallback();
    const path = new URL(request.url()).pathname;
    const payload = body(route);
    store.requests.push({ method: "PATCH", path, body: payload });
    const id = decodeURIComponent(path.split("/").pop() ?? "");
    if (payload.archived === true) store.archivedSessionIds.push(id);
    return route.fulfill({ json: { ok: true } });
  });
  await page.route("**/api/sessions/list**", (route) =>
    route.fulfill({ json: { ok: true, sessions: SESSIONS.filter((s) => !store.archivedSessionIds.includes(s.id)) } }),
  );

  await page.route("**/api/board**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === "GET") return route.fulfill({ json: { ok: true, cards: store.cards } });
    const payload = body(route);
    store.requests.push({ method: request.method(), path, body: payload });
    const lifecycle = path.match(/\/api\/board\/([^/]+)\/lifecycle$/);
    if (lifecycle) {
      const target = store.cards.find((entry) => entry.id === decodeURIComponent(lifecycle[1]!));
      if (!target) return route.fulfill({ status: 404, json: { ok: false, error: "not found" } });
      target.lifecycle = String(payload.to);
      target.status = payload.to === "completed" ? "done" : "backlog";
      target.updatedAt = iso(0);
      return route.fulfill({ json: { ok: true, card: target } });
    }
    if (request.method() === "POST" && path === "/api/board") {
      const created = card(
        `card-new-${store.cards.length + 1}`,
        String(payload.title),
        "queued",
        String(payload.projectId),
        (payload.familiarId as string | null) ?? null,
        0,
      );
      store.cards.push(created);
      return route.fulfill({ status: 201, json: { ok: true, card: created } });
    }
    return route.fulfill({ json: { ok: true } });
  });

  await page.route("**/api/projects**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    // One project: where its folder is now, against the confirmed one (#7130).
    const checked = request.method() === "GET" && path.startsWith("/api/projects/")
      ? store.projects.find((entry) => entry.id === decodeURIComponent(path.split("/").pop() ?? "")) : undefined;
    if (checked) {
      const realpath = checked.id in store.folders ? store.folders[checked.id] : checked.root;
      const state = realpath === null ? "missing" : !checked.rootRealpath ? "unconfirmed" : realpath === checked.rootRealpath ? "same" : "moved";
      return route.fulfill({ json: { ok: true, folder: { state, realpath } } });
    }
    if (request.method() === "GET") {
      if (projectLoadFailures > 0) {
        projectLoadFailures -= 1;
        return route.fulfill({ status: 500, json: { ok: false, error: "registry unavailable" } });
      }
      // Asked for one familiar, the server lists what it can reach, with its
      // level. Starting a chat checks exactly this.
      const familiarId = new URL(request.url()).searchParams.get("familiarId");
      const projects = !familiarId ? store.projects : store.projects.flatMap((project) => {
        const grant = store.grants.find((g) => g.familiarId === familiarId && g.projectId === project.id);
        return grant ? [{ ...project, access: grant.access }] : [];
      });
      return route.fulfill({ json: { ok: true, projects } });
    }
    const payload = body(route);
    store.requests.push({ method: request.method(), path, body: payload });
    if (request.method() === "POST" && path === "/api/projects") {
      const now = iso(0);
      const root = String(payload.root);
      const created: ProjectRow = {
        id: `repo-new-${store.projects.length + 1}`,
        name: String(payload.name),
        root,
        rootRealpath: root,
        ...(payload.repoUrl ? { repoUrl: `https://github.com/${String(payload.repoUrl).replace(/^https:\/\/github\.com\//, "")}` } : {}),
        createdAt: now,
        updatedAt: now,
      };
      store.projects.push(created);
      return route.fulfill({ status: 201, json: { ok: true, project: created } });
    }
    const id = decodeURIComponent(path.split("/").pop() ?? "");
    const target = store.projects.find((entry) => entry.id === id);
    if (!target) return route.fulfill({ status: 404, json: { ok: false, error: "not found" } });
    if (request.method() === "PUT") {
      if (typeof payload.name === "string") target.name = payload.name;
      if ("repoUrl" in payload) {
        if (payload.repoUrl) target.repoUrl = `https://github.com/${String(payload.repoUrl).replace(/^https:\/\/github\.com\//, "")}`;
        else delete target.repoUrl;
      }
      if (payload.confirmRoot === true) target.rootRealpath = store.folders[id] ?? target.root;
      return route.fulfill({ json: { ok: true, project: target } });
    }
    if (request.method() === "DELETE") {
      store.projects.splice(store.projects.indexOf(target), 1);
      store.grants = store.grants.filter((grant) => grant.projectId !== id);
      return route.fulfill({ json: { ok: true, cleaned: { grants: 0, groupGrants: 0, proposals: 0 } } });
    }
    return route.fulfill({ json: { ok: true } });
  });

  await page.route("**/api/project-grants**", async (route) => {
    const request = route.request();
    if (request.method() === "GET") {
      return route.fulfill({
        json: {
          ok: true,
          grants: store.grants,
          accessGroups: GROUPS,
          supremeFamiliarId: null,
          audit: [],
          privateStateProjectIds: privateState,
        },
      });
    }
    const payload = body(route) as {
      targetFamiliarId: string;
      projectId: string;
      access?: "read" | "write";
      expectedAccess?: "read" | "write" | null;
    };
    store.requests.push({ method: request.method(), path: "/api/project-grants", body: payload });
    const index = store.grants.findIndex(
      (grant) => grant.familiarId === payload.targetFamiliarId && grant.projectId === payload.projectId,
    );
    // The route's compare-and-set: an edit made over a stale view is refused.
    if ("expectedAccess" in payload) {
      const current = index >= 0 ? store.grants[index]!.access : null;
      if (payload.expectedAccess !== current) {
        return route.fulfill({
          status: 409,
          json: {
            ok: false,
            code: "grant_changed",
            error: "This familiar's access to the project changed after it was shown. Review it in Projects, then try again.",
            current,
          },
        });
      }
    }
    if (request.method() === "POST") {
      if (payload.access === "write" && privateState.includes(payload.projectId)) {
        return route.fulfill({
          status: 409,
          json: { ok: false, code: "cave_private_state_write", error: "This folder holds Cave’s private state." },
        });
      }
      const access = payload.access ?? "read";
      if (index >= 0) store.grants[index]!.access = access;
      else store.grants.push({ familiarId: payload.targetFamiliarId, projectId: payload.projectId, access });
    } else if (request.method() === "DELETE" && index >= 0) {
      store.grants.splice(index, 1);
    }
    return route.fulfill({ json: { ok: true } });
  });

  await page.goto("/?mode=projects");
  // The page is a lazy chunk; its first dev compile can run well past the
  // default timeout on a loaded machine.
  await expect(page.locator(".cave-projects")).toBeVisible({ timeout: 180_000 });
  return store;
}

/** The row of the Rows view that names `project`. */
export function projectRow(page: Page, project: string) {
  return page.locator(".cave-projects__row:not(.cave-projects__row--head)", {
    has: page.getByRole("button", { name: project, exact: true }),
  });
}

/** Opens a project's page from the Rows view. */
export async function openProject(page: Page, project: string) {
  await projectRow(page, project).getByRole("button", { name: project, exact: true }).click();
  await expect(page.getByRole("heading", { level: 2, name: project })).toBeVisible();
}
