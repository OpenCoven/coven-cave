import {
  ROLE_SURFACE_MODE_PREFIX,
  isRoleSurfaceMode,
  type RoleSurfaceMode,
} from "./role-surfaces.ts";
import {
  resolveWorkspaceModeAlias,
  type WorkspaceMode,
} from "./workspace-mode.ts";

export type SupplementalWorkspacePageId = "settings" | "dashboard" | "memory" | "terminal";
export type BuiltInWorkspacePageId = WorkspaceMode | SupplementalWorkspacePageId;
export type WorkspacePageId = BuiltInWorkspacePageId | RoleSurfaceMode;

export type WorkspacePageVariant =
  | "default"
  | "group"
  | "queue"
  | "calendar"
  | "roles"
  | "capabilities"
  | "journal"
  | "flow"
  | "code"
  | "activity";

export type WorkspacePagePalette = "primary" | "secondary" | "hidden";
export type WorkspaceStatusContext = "persistent" | "contextual" | "hidden";

export type WorkspacePageDefinition = {
  readonly id: WorkspacePageId;
  readonly title: string;
  readonly canonicalId: WorkspacePageId;
  readonly variant: WorkspacePageVariant;
  readonly nav: "daily" | "quiet" | "hidden" | "footer" | "companion" | "dynamic";
  readonly palette: WorkspacePagePalette;
  readonly statusContext: WorkspaceStatusContext;
  readonly split: "always" | "contextual";
  readonly landmark: string;
  /**
   * Who names the page with its h1. "shell": the workspace renders a visually
   * hidden h1 with the title. "surface": the surface draws its own visible h1
   * and claims the page heading while it does (useOwnPageHeading), so the
   * shell skips its hidden copy and a screen reader finds one h1, not two.
   * Until the surface claims it (loading, a view without its title), the
   * shell's h1 stays (#6781).
   */
  readonly heading: "shell" | "surface";
};

function freezePageMap<const Pages extends Record<string, WorkspacePageDefinition>>(
  pages: Pages,
): Readonly<Pages> {
  for (const definition of Object.values(pages)) Object.freeze(definition);
  return Object.freeze(pages);
}

const CODE_ROLE_SURFACE_MODE: RoleSurfaceMode = "surface:code";

const WORKSPACE_MODE_PAGES = freezePageMap({
  agents: {
    id: "agents",
    title: "Familiars",
    canonicalId: "agents",
    variant: "default",
    nav: "hidden",
    palette: "hidden",
    statusContext: "contextual",
    split: "contextual",
    landmark: "Familiars",
    heading: "shell",
  },
  home: {
    id: "home",
    title: "Chat",
    canonicalId: resolveWorkspaceModeAlias("home"),
    variant: "default",
    nav: "hidden",
    palette: "hidden",
    statusContext: "persistent",
    split: "contextual",
    landmark: "Chat",
    heading: "surface",
  },
  chat: {
    id: "chat",
    title: "Chat",
    canonicalId: "chat",
    variant: "default",
    nav: "daily",
    palette: "primary",
    statusContext: "persistent",
    split: "contextual",
    landmark: "Chat",
    heading: "surface",
  },
  familiar: {
    id: "familiar",
    title: "Familiar",
    canonicalId: "familiar",
    variant: "default",
    nav: "daily",
    palette: "primary",
    statusContext: "contextual",
    split: "contextual",
    landmark: "Familiar",
    heading: "shell",
  },
  projects: {
    id: "projects",
    title: "Projects",
    canonicalId: "projects",
    variant: "default",
    nav: "daily",
    palette: "primary",
    statusContext: "contextual",
    split: "contextual",
    landmark: "Projects",
    heading: "shell",
  },
  groupchat: {
    id: "groupchat",
    title: "Group chat",
    canonicalId: "chat",
    variant: "group",
    nav: "hidden",
    palette: "hidden",
    statusContext: "contextual",
    split: "contextual",
    landmark: "Group chat",
    heading: "shell",
  },
  board: {
    id: "board",
    title: "Tasks",
    canonicalId: "board",
    variant: "default",
    nav: "daily",
    palette: "primary",
    statusContext: "persistent",
    split: "always",
    landmark: "Tasks",
    heading: "shell",
  },
  calendar: {
    id: "calendar",
    title: "Calendar",
    canonicalId: "calendar",
    variant: "default",
    nav: "daily",
    palette: "primary",
    statusContext: "contextual",
    split: "always",
    landmark: "Calendar",
    heading: "shell",
  },
  inbox: {
    id: "inbox",
    title: "Routines",
    canonicalId: "inbox",
    variant: "default",
    nav: "daily",
    palette: "primary",
    statusContext: "persistent",
    split: "always",
    landmark: "Routines",
    heading: "surface",
  },
  browser: {
    id: "browser",
    title: "Browser",
    canonicalId: "browser",
    variant: "default",
    nav: "daily",
    palette: "primary",
    statusContext: "contextual",
    split: "contextual",
    landmark: "Browser",
    heading: "shell",
  },
  github: {
    id: "github",
    title: "GitHub activity",
    canonicalId: CODE_ROLE_SURFACE_MODE,
    variant: "activity",
    nav: "hidden",
    palette: "hidden",
    statusContext: "contextual",
    split: "contextual",
    landmark: "Coding Desk / GitHub activity",
    heading: "shell",
  },
  code: {
    id: "code",
    title: "Code",
    canonicalId: CODE_ROLE_SURFACE_MODE,
    variant: "code",
    nav: "hidden",
    palette: "hidden",
    statusContext: "contextual",
    split: "contextual",
    landmark: "Coding Desk",
    heading: "shell",
  },
  roles: {
    id: "roles",
    title: "Roles",
    canonicalId: "marketplace",
    variant: "roles",
    nav: "hidden",
    palette: "hidden",
    statusContext: "contextual",
    split: "always",
    landmark: "Marketplace / Roles",
    heading: "shell",
  },
  canvas: {
    id: "canvas",
    title: "Canvas",
    canonicalId: "canvas",
    variant: "default",
    nav: "quiet",
    palette: "secondary",
    statusContext: "contextual",
    split: "always",
    landmark: "Canvas",
    heading: "shell",
  },
  marketplace: {
    id: "marketplace",
    title: "Marketplace",
    canonicalId: "marketplace",
    variant: "default",
    nav: "hidden",
    palette: "secondary",
    statusContext: "contextual",
    split: "always",
    landmark: "Marketplace",
    heading: "shell",
  },
  flow: {
    id: "flow",
    title: "Flow",
    canonicalId: "inbox",
    variant: "flow",
    nav: "hidden",
    palette: "hidden",
    statusContext: "contextual",
    split: "always",
    landmark: "Routines / Flow",
    heading: "shell",
  },
  submissions: {
    id: "submissions",
    title: "Submissions",
    canonicalId: "submissions",
    variant: "default",
    nav: "hidden",
    palette: "hidden",
    statusContext: "contextual",
    split: "contextual",
    landmark: "Submissions",
    heading: "shell",
  },
  capabilities: {
    id: "capabilities",
    title: "Capabilities",
    canonicalId: "marketplace",
    variant: "capabilities",
    nav: "hidden",
    palette: "hidden",
    statusContext: "contextual",
    split: "always",
    landmark: "Marketplace / Capabilities",
    heading: "shell",
  },
  "familiar-work-queue": {
    id: "familiar-work-queue",
    title: "Work queue",
    canonicalId: "board",
    variant: "queue",
    nav: "hidden",
    palette: "hidden",
    statusContext: "contextual",
    split: "contextual",
    landmark: "Tasks / Work queue",
    heading: "shell",
  },
  journal: {
    id: "journal",
    title: "Journal",
    canonicalId: "grimoire",
    variant: "journal",
    nav: "quiet",
    palette: "hidden",
    statusContext: "contextual",
    split: "contextual",
    landmark: "Memories / Journal",
    heading: "shell",
  },
  grimoire: {
    id: "grimoire",
    title: "Memories",
    canonicalId: "grimoire",
    variant: "default",
    nav: "quiet",
    palette: "secondary",
    statusContext: "contextual",
    split: "contextual",
    landmark: "Memories",
    heading: "surface",
  },
  salem: {
    id: "salem",
    title: "Ask Salem retired",
    canonicalId: "salem",
    variant: "default",
    nav: "hidden",
    palette: "hidden",
    statusContext: "contextual",
    split: "contextual",
    landmark: "Ask Salem retired",
    heading: "shell",
  },
} satisfies Record<WorkspaceMode, WorkspacePageDefinition>);

const SUPPLEMENTAL_PAGES = freezePageMap({
  settings: {
    id: "settings",
    title: "Settings",
    canonicalId: "settings",
    variant: "default",
    nav: "footer",
    palette: "hidden",
    statusContext: "contextual",
    split: "always",
    landmark: "Settings",
    heading: "shell",
  },
  dashboard: {
    id: "dashboard",
    title: "Dashboard",
    canonicalId: "dashboard",
    variant: "default",
    nav: "footer",
    palette: "hidden",
    statusContext: "contextual",
    split: "always",
    landmark: "Dashboard",
    heading: "shell",
  },
  memory: {
    id: "memory",
    title: "Memory",
    canonicalId: "memory",
    variant: "default",
    nav: "companion",
    palette: "hidden",
    statusContext: "hidden",
    split: "contextual",
    landmark: "Memory",
    heading: "shell",
  },
  terminal: {
    id: "terminal",
    title: "Terminal",
    canonicalId: "terminal",
    variant: "default",
    nav: "companion",
    palette: "hidden",
    statusContext: "hidden",
    split: "contextual",
    landmark: "Terminal",
    heading: "shell",
  },
} satisfies Record<SupplementalWorkspacePageId, WorkspacePageDefinition>);

type StaticWorkspacePageId = WorkspaceMode | SupplementalWorkspacePageId;

const STATIC_PAGE_DEFINITIONS = freezePageMap({
  ...WORKSPACE_MODE_PAGES,
  ...SUPPLEMENTAL_PAGES,
} satisfies Record<StaticWorkspacePageId, WorkspacePageDefinition>);

export const BUILT_IN_WORKSPACE_PAGE_IDS: readonly StaticWorkspacePageId[] = Object.freeze([
  ...(Object.keys(WORKSPACE_MODE_PAGES) as WorkspaceMode[]),
  ...(Object.keys(SUPPLEMENTAL_PAGES) as SupplementalWorkspacePageId[]),
]);

const BUILT_IN_PAGE_DEFINITIONS = Object.freeze(
  BUILT_IN_WORKSPACE_PAGE_IDS.map((id) => STATIC_PAGE_DEFINITIONS[id]),
);

export const WORKSPACE_CANONICAL_PAGE_DEFINITIONS = Object.freeze(
  BUILT_IN_PAGE_DEFINITIONS.filter(({ id, canonicalId }) => id === canonicalId),
);

export const WORKSPACE_DAILY_PAGE_DEFINITIONS = Object.freeze(
  WORKSPACE_CANONICAL_PAGE_DEFINITIONS.filter(({ nav }) => nav === "daily"),
);

export const WORKSPACE_NAVIGATION_PAGE_DEFINITIONS = Object.freeze(
  WORKSPACE_CANONICAL_PAGE_DEFINITIONS.filter(({ nav }) => nav === "daily" || nav === "quiet"),
);

export const WORKSPACE_PALETTE_PAGE_DEFINITIONS = Object.freeze(
  WORKSPACE_CANONICAL_PAGE_DEFINITIONS.filter(({ palette }) => palette !== "hidden"),
);

export const WORKSPACE_FOOTER_PAGE_DEFINITIONS = Object.freeze(
  WORKSPACE_CANONICAL_PAGE_DEFINITIONS.filter(({ nav }) => nav === "footer"),
);

export const WORKSPACE_COMPANION_PAGE_DEFINITIONS = Object.freeze(
  WORKSPACE_CANONICAL_PAGE_DEFINITIONS.filter(({ nav }) => nav === "companion"),
);

function roleSurfaceTitle(id: RoleSurfaceMode): string {
  const title = id
    .slice(ROLE_SURFACE_MODE_PREFIX.length)
    .replace(/[-_]+/g, " ")
    .trim()
    .replace(/(^|\s)\p{L}/gu, (wordStart) => wordStart.toUpperCase());
  return /[\p{L}\p{N}]/u.test(title) ? title : "Role surface";
}

export function workspacePageDefinition(id: string): WorkspacePageDefinition | null {
  if (Object.hasOwn(STATIC_PAGE_DEFINITIONS, id)) {
    return STATIC_PAGE_DEFINITIONS[id as StaticWorkspacePageId];
  }
  if (!isRoleSurfaceMode(id)) return null;

  const title = roleSurfaceTitle(id);
  return Object.freeze({
    id,
    title,
    canonicalId: id,
    variant: "default",
    nav: "dynamic",
    palette: "hidden",
    statusContext: "contextual",
    split: "contextual",
    landmark: title,
    heading: "shell",
  });
}

export function workspacePageKey(
  definition: Pick<WorkspacePageDefinition, "canonicalId" | "variant">,
): `${WorkspacePageId}:${WorkspacePageVariant}` {
  return `${definition.canonicalId}:${definition.variant}`;
}

export function isWorkspacePageId(value: string): value is WorkspacePageId {
  return workspacePageDefinition(value) !== null;
}
