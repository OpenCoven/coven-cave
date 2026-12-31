import type { ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test } from "vitest";

import { WorkspacePageHeading, useOwnPageHeading } from "./page-heading";

// One h1 per page (#6781, decision 3A). The workspace shell names the active
// surface with a visually hidden h1; a surface that draws its own visible h1
// claims the page heading, and the shell drops its copy while the claim holds.

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer | null = null;

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
});

function TitledSurface({ title, shown = true }: { title: string; shown?: boolean }) {
  useOwnPageHeading(shown);
  return shown ? <h1 className="surface-compact-title">{title}</h1> : <p>{title} without its title</p>;
}

function render(node: ReactNode) {
  act(() => {
    renderer = create(node);
  });
}

function update(node: ReactNode) {
  act(() => renderer!.update(node));
}

const headings = () => renderer!.root.findAllByType("h1").map((h1) => `${h1.props.className}:${h1.props.children}`);

test("a surface the registry leaves to the shell keeps the shell's hidden h1", () => {
  render(
    <WorkspacePageHeading title="Tasks" surfaceOwnsHeading={false}>
      <p>board</p>
    </WorkspacePageHeading>,
  );
  expect(headings()).toEqual(["sr-only:Tasks"]);
});

test("a surface that draws its own h1 replaces the shell's hidden one", () => {
  render(
    <WorkspacePageHeading title="Memories" surfaceOwnsHeading>
      <TitledSurface title="Memories" />
    </WorkspacePageHeading>,
  );
  expect(headings()).toEqual(["surface-compact-title:Memories"]);
});

test("the shell's h1 stays until the surface mounts, and returns when it leaves", () => {
  // A lazily loaded surface has not mounted yet: the page still has its h1.
  render(<WorkspacePageHeading title="Routines" surfaceOwnsHeading>{null}</WorkspacePageHeading>);
  expect(headings()).toEqual(["sr-only:Routines"]);

  update(
    <WorkspacePageHeading title="Routines" surfaceOwnsHeading>
      <TitledSurface title="Routines" />
    </WorkspacePageHeading>,
  );
  expect(headings()).toEqual(["surface-compact-title:Routines"]);

  // An error boundary fallback or another view replaces it.
  update(
    <WorkspacePageHeading title="Routines" surfaceOwnsHeading>
      <p>Something went wrong</p>
    </WorkspacePageHeading>,
  );
  expect(headings()).toEqual(["sr-only:Routines"]);
});

test("the Chats list claims the heading only while it shows its title", () => {
  render(
    <WorkspacePageHeading title="Chat" surfaceOwnsHeading>
      <TitledSurface title="Chats" shown />
    </WorkspacePageHeading>,
  );
  expect(headings()).toEqual(["surface-compact-title:Chats"]);

  // Compact list, or an open conversation: no visible title, so the shell names the page.
  update(
    <WorkspacePageHeading title="Chat" surfaceOwnsHeading>
      <TitledSurface title="Chats" shown={false} />
    </WorkspacePageHeading>,
  );
  expect(headings()).toEqual(["sr-only:Chat"]);

  update(
    <WorkspacePageHeading title="Chat" surfaceOwnsHeading>
      <TitledSurface title="Chats" shown />
    </WorkspacePageHeading>,
  );
  expect(headings()).toEqual(["surface-compact-title:Chats"]);
});

test("a claim does not hide the shell's h1 on a page the registry leaves to the shell", () => {
  // A titled surface rendered on a shell-named page (or switching to one)
  // cannot take the page heading away: the claim only counts where allowed.
  render(
    <WorkspacePageHeading title="Memories" surfaceOwnsHeading>
      <TitledSurface title="Memories" />
    </WorkspacePageHeading>,
  );
  update(
    <WorkspacePageHeading title="Tasks" surfaceOwnsHeading={false}>
      <TitledSurface title="Memories" />
    </WorkspacePageHeading>,
  );
  expect(headings()).toEqual(["sr-only:Tasks", "surface-compact-title:Memories"]);

  // Back on an owning page, the still-mounted surface claims it again.
  update(
    <WorkspacePageHeading title="Memories" surfaceOwnsHeading>
      <TitledSurface title="Memories" />
    </WorkspacePageHeading>,
  );
  expect(headings()).toEqual(["surface-compact-title:Memories"]);
});

test("outside the workspace shell the hook is inert", () => {
  // Split panes and standalone pages render surfaces with no shell heading.
  render(<TitledSurface title="Memories" />);
  expect(headings()).toEqual(["surface-compact-title:Memories"]);
});
