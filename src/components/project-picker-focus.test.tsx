import { createElement, type ReactNode } from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, test, vi } from "vitest";

vi.mock("@/components/ui/popover", () => ({
  Popover: ({ children }: { children: ReactNode }) => <>{children}</>,
  PopoverBody: ({ children }: { children: ReactNode }) => <>{children}</>,
  PopoverItem: ({ children, onSelect }: { children: ReactNode; onSelect: () => void }) => (
    <button type="button" data-popover-item onClick={onSelect}>{children}</button>
  ),
  PopoverLabel: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  PopoverSeparator: () => <hr />,
}));
vi.mock("@/components/ui/button", () => ({
  Button: ({ children, ...props }: { children: ReactNode }) => createElement("button", props, children),
}));
vi.mock("@/components/directory-picker-modal", () => ({ DirectoryPickerModal: () => null }));
vi.mock("@/components/project-avatar", () => ({ ProjectAvatar: () => <span /> }));
vi.mock("@/lib/icon", () => ({ Icon: () => <span /> }));
vi.mock("@/lib/project-frecency", () => ({
  RECENT_SECTION_SIZE: 4,
  loadFrecencyStore: () => ({}),
  rankProjectsByFrecency: () => ({ recent: [] }),
  rememberProjectPick: vi.fn(),
}));
vi.mock("@/lib/chat-add-project", () => ({ addChatProject: vi.fn() }));
vi.mock("@/lib/tauri-platform", () => ({ isTauri: () => false }));

import { LiveRegionProvider } from "./ui/live-region";
import { ProjectPickerPopover } from "./project-picker";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function itemWithText(renderer: ReactTestRenderer, text: string): ReactTestInstance {
  const renderedText = (value: ReactTestInstance | string): string => (
    typeof value === "string"
      ? value
      : value.children.map((child) => renderedText(child)).join("")
  );
  return renderer.root.findAllByType("button").find((button) => renderedText(button).includes(text))!;
}

describe("ProjectPickerPopover expansion focus", () => {
  afterEach(() => vi.unstubAllGlobals());

  test("keeps the expansion control mounted after revealing every project", async () => {
    vi.stubGlobal("window", new EventTarget());
    const projects = Array.from({ length: 10 }, (_, index) => ({
      id: `project-${index}`,
      name: `Project ${index}`,
      root: `/projects/${index}`,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    }));
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <LiveRegionProvider>
          <ProjectPickerPopover
            open
            onOpenChange={vi.fn()}
            anchorRef={{ current: null }}
            projects={projects}
            value="project-0"
            onChange={vi.fn()}
            ariaLabel="Choose project"
          />
        </LiveRegionProvider>,
      );
    });
    const expansionControl = itemWithText(renderer, "Show 2 more projects");

    await act(async () => expansionControl.props.onClick());

    const collapseControl = itemWithText(renderer, "Show fewer projects");
    expect(collapseControl).toBe(expansionControl);
  });
});
