import type { ReactNode } from "react";
import { vi } from "vitest";

export const mockProjects = {
  state: {
    projects: [],
    loading: false,
    error: null,
    loadedSuccessfully: true,
    reload: () => undefined,
    createProject: async () => null,
    createProjectOrThrow: async () => {
      throw new Error("unexpected createProjectOrThrow call");
    },
    renameProject: async () => false,
    updateRoot: async () => false,
    updateColor: async () => false,
    updateRepoUrl: async () => false,
    deleteProject: async () => false,
  },
};

export const sidebarPrefs = { pinnedIds: [] as string[] };

vi.mock("@/lib/use-focus-trap", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/use-focus-trap")>()),
  useFocusTrap: () => undefined,
}));
vi.mock("@/lib/use-projects", () => ({ useProjects: () => mockProjects.state }));
vi.mock("@/lib/use-project-overrides", () => ({ useProjectOverrides: () => ({}) }));
vi.mock("@/lib/use-pinned-sessions", () => ({ usePinnedSessions: () => sidebarPrefs.pinnedIds }));
vi.mock("@/components/familiar-switcher", async () => {
  const { createElement } = await import("react");
  return { FamiliarSwitcher: () => createElement("div", { "data-testid": "familiar-switcher" }) };
});
vi.mock("@/components/sidebar-footer", async () => {
  const { createElement } = await import("react");
  return { SidebarFooter: () => createElement("div", { "data-testid": "sidebar-footer" }) };
});
vi.mock("@/components/project-avatar", async () => {
  const { createElement } = await import("react");
  return {
    ProjectAvatar: ({ name }: { name: string }) => createElement("span", { "data-project-avatar": name }),
  };
});
vi.mock("@/components/ui/popover", async () => {
  const { Fragment, createElement } = await import("react");
  return {
    Popover: ({ children }: { children?: ReactNode }) => createElement(Fragment, null, children),
    PopoverBody: ({ children, ...props }: { children?: ReactNode }) => createElement("div", props, children),
    PopoverItem: ({ children, ...props }: { children?: ReactNode }) => createElement("div", props, children),
    PopoverLabel: ({ children }: { children?: ReactNode }) => createElement("div", null, children),
    PopoverSeparator: () => createElement("hr"),
  };
});
vi.mock("@/components/ui/tabs", async () => {
  const { createElement } = await import("react");
  return {
    Tabs: () => createElement("div", { "data-testid": "tabs" }),
  };
});
/** Resolve a titled row within a section or the whole rail renderer. */
type RenderedNode = {
  type: unknown;
  props: { className?: string; title?: string };
  parent: RenderedNode | null;
};

export function rowContainerFor(
  scope: { find(predicate: (node: RenderedNode) => boolean): RenderedNode },
  title: string,
) {
  const titleNode = scope.find(
    (node) => typeof node.type === "string" && node.props.className?.split(" ").includes("cnav__thread-title") === true && node.props.title === title,
  );
  let node: RenderedNode | null = titleNode;
  while (
    node &&
    !(typeof node.type === "string" && typeof node.props.className === "string" && node.props.className.split(" ").includes("cnav__thread"))
  ) {
    node = node.parent;
  }
  return node;
}
