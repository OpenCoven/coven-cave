import type { IconName } from "@/lib/icon";
import type { WorkspaceMode } from "@/lib/workspace-mode";

export type WorkspaceNavMode = WorkspaceMode;

export type WorkspaceNavItem = {
  id: WorkspaceNavMode;
  label: string;
  iconName: IconName;
  group: "work" | "explore";
  kbd?: string;
  description: string;
  quiet?: boolean;
  navHidden?: boolean;
};

export const WORKSPACE_NAV_ITEMS: readonly WorkspaceNavItem[] = [
  { id: "chat", label: "Chat", iconName: "ph:chats", kbd: "⌘1", description: "Talk with your familiars — 1:1 or a Group tab for a whole coven", group: "work" },
  { id: "familiar", label: "Familiar", iconName: "ph:sparkle", description: "Identity, skills, connections, and settings for your familiar", group: "work" },
  // Quiet keeps Projects off the phone tab bar, which is already full; the
  // registry lists it as a daily page, so the desktop sidebar and the phone
  // drawer show it beside Familiar (#6811).
  { id: "projects", label: "Projects", iconName: "ph:folders-bold", description: "Every project, who can work in it, and what is happening there", group: "work", quiet: true },
  { id: "board", label: "Tasks", iconName: "ph:kanban", kbd: "⌘2", description: "Track tasks across projects", group: "work" },
  { id: "calendar", label: "Calendar", iconName: "ph:calendar-blank", description: "View reminders, deadlines, and scheduled runs", group: "work" },
  { id: "inbox", label: "Routines", iconName: "ph:calendar-check", kbd: "⌘3", description: "Manage reminders and scheduled jobs", group: "work" },
  { id: "journal", label: "Journal", iconName: "ph:book-open", description: "Your familiars' daily reflections — a tab in Memories", group: "explore", quiet: true, navHidden: true },
  { id: "grimoire", label: "Memories", iconName: "ph:books", description: "Edit memory, knowledge, and journal markdown as living documents", group: "explore", quiet: true },
  { id: "browser", label: "Browser", iconName: "ph:globe", kbd: "⌘4", description: "Built-in web browser", group: "work" },
  { id: "canvas", label: "Canvas", iconName: "ph:squares-four", description: "Browse and edit saved sketches", group: "explore", quiet: true },
  { id: "marketplace", label: "Marketplace", iconName: "ph:storefront-bold", description: "Manage installed items and author local skills", group: "explore", quiet: true, navHidden: true },
];

export const VISIBLE_WORKSPACE_NAV_ITEMS = WORKSPACE_NAV_ITEMS.filter((item) => !item.navHidden);

export const PRIMARY_WORKSPACE_NAV_ITEMS = VISIBLE_WORKSPACE_NAV_ITEMS.filter((item) => !item.quiet);

/** Shortcut labels and keyboard navigation read the same destination entries. */
export const WORKSPACE_SHORTCUT_ITEMS = WORKSPACE_NAV_ITEMS.filter(
  (item): item is WorkspaceNavItem & { kbd: string } => Boolean(item.kbd),
);

/** Sections shared by the workspace and standalone desktop navigation. */
export function sidebarSectionFor(id: string, quiet: boolean) {
  if (id === "board" || id === "calendar" || id === "inbox") return "planning";
  return quiet || id === "browser" ? "explore" : "workspace";
}
