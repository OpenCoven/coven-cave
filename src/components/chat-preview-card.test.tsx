import type { ComponentProps } from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import { expect, test, vi } from "vitest";

vi.mock("@/lib/icon", () => ({
  Icon: () => <span aria-hidden="true" />,
}));

vi.mock("@/lib/research-mission-client", () => ({
  getResearchMission: vi.fn(async () => ({
    ok: true,
    mission: {
      id: "run-live",
      familiarId: "sage",
      title: "Live research",
      mode: "paper",
      status: "running",
      sources: [],
      artifacts: [],
      iterations: [{ summary: "Gathering", steps: [] }],
      createdAt: "2026-08-22T10:00:00.000Z",
      updatedAt: "2026-08-22T10:01:00.000Z",
    },
  })),
  actOnResearchMission: vi.fn(),
}));

import { ChatPreviewCard } from "./chat-preview-card";
import { ResearchRunInlineCard, ResearchRunSurface } from "./research-run-surface";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

test("local preview card opens the Browser split callback", async () => {
  const onOpenPreview = vi.fn();
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      <ChatPreviewCard
        preview={{ url: "http://127.0.0.1:3000/demo", title: "Demo" }}
        onOpenPreview={onOpenPreview}
      />,
    );
  });

  const button = renderer.root.findByType("button");
  expect(textContent(button.children)).toContain("Open beside chat");
  await act(async () => button.props.onClick());
  expect(onOpenPreview).toHaveBeenCalledWith("http://127.0.0.1:3000/demo");
  expect(textContent(renderer.root)).toContain("127.0.0.1:3000/demo");
});

async function renderCard(props: Partial<ComponentProps<typeof ChatPreviewCard>>) {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<ChatPreviewCard preview={{ url: "http://127.0.0.1:41761/", title: "Coven House" }} {...props} />);
  });
  return renderer.root;
}

test("the card has one button, described by the page it opens (issue 7123)", async () => {
  const root = await renderCard({ onOpenPreview: vi.fn() });
  const buttons = root.findAllByType("button");
  expect(buttons).toHaveLength(1);
  expect(textContent(buttons[0].children).trim()).toBe("Open beside chat");
  const title = root.findByProps({ id: buttons[0].props["aria-describedby"] });
  expect(textContent(title.children)).toBe("Coven House");
  // The address alone explains nothing to most people.
  expect(textContent(root)).toContain("Local page");
  expect(textContent(root)).toContain("127.0.0.1:41761");
});

test("the drawing shows a split only when the page opens beside the chat", async () => {
  const scene = (root: ReactTestInstance) => root.findByProps({ className: "cave-page-card__scene" });
  const beside = scene(await renderCard({ onOpenPreview: vi.fn() }));
  expect(beside.props["aria-hidden"]).toBe(true);
  expect(beside.props["data-beside"]).toBe(true);
  const alone = scene(await renderCard({ onOpenUrl: vi.fn() }));
  expect(alone.props["data-beside"]).toBeUndefined();
});

test("a card with nowhere to open says so by being off", async () => {
  const root = await renderCard({});
  expect(root.findByType("button").props.disabled).toBe(true);
});

test("canonical live runs expose only the backend-supported cancel action", async () => {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      <ResearchRunInlineCard snapshot={{
        runId: "run-live",
        title: "Live research",
        status: "running",
        steps: [],
        evidence: {},
      }} />,
    );
  });

  const labels = renderer.root.findAllByType("button").map((button) => textContent(button.children));
  expect(labels).toContain("Stop");
  expect(labels).not.toContain("Pause");
  await act(async () => renderer.unmount());
});

test("step status is exposed to assistive technology as text", async () => {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      <ResearchRunSurface run={{
        runId: "run-status",
        title: "Status research",
        status: "running",
        activity: "Gathering",
        steps: [{ id: "gather", label: "Gather sources", status: "blocked" }],
        evidence: {},
      }} />,
    );
  });

  expect(textContent(renderer.root)).toContain("Blocked");
  await act(async () => renderer.unmount());
});

test("aggregate progress describes skipped stages as resolved", async () => {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      <ResearchRunSurface run={{
        runId: "run-skipped",
        title: "Skipped-stage research",
        status: "running",
        activity: "Gathering",
        steps: [{ id: "optional", label: "Optional source", status: "skipped" }],
        evidence: {},
      }} />,
    );
  });

  expect(textContent(renderer.root)).toContain("1 of 1 stages resolved");
  expect(textContent(renderer.root)).not.toContain("stages complete");
  await act(async () => renderer.unmount());
});
