import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import type { XDraftStatus, XGroupLabel, XPostDraft } from "@/lib/x-comms-model";
import { textContent } from "../../../../tests/fixtures/react-rendered-text.ts";
import { QueueRail } from "./queue-rail";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

const NOW = Date.UTC(2026, 11, 9, 20);
const draft = (id: string, status: XDraftStatus, text = id): XPostDraft => ({
  id, status, kind: "post", type: "post", target: "", posts: [{ text, media: [], poll: null }], replyPermission: "everyone",
  tone: "neutral", notes: "", createdAt: NOW, revisions: [],
});

function show(drafts: XPostDraft[], options: { selectedId?: string; collapsed?: XGroupLabel; blocker?: string } = {}) {
  const calls = { onToggleGroup: vi.fn(), onSelect: vi.fn(), onApprove: vi.fn(), onDecline: vi.fn() };
  act(() => {
    renderer = create(
      <QueueRail id="queue" drafts={drafts} selectedId={options.selectedId ?? null} now={NOW}
        collapsedGroups={options.collapsed ? { [options.collapsed]: true } : {}} connectionLabel="X connected" connectionTone="green"
        blockerFor={() => options.blocker ?? ""} onNewPost={() => {}} onNewArticle={() => {}}
        onResizeStart={() => {}} onResizeKey={() => {}} {...calls} />,
    );
  });
  return calls;
}
const buttons = (text: string) => renderer.root.findAll((node) => node.type === "button" && textContent(node).includes(text));
const sections = () => renderer.root.findAllByType("section").map((section) => ({
  heading: textContent(section.findAllByType("button")[0]),
  rows: section.findAllByType("li").length,
}));

test("drafts are grouped by what they need, with decisions first", () => {
  show([draft("a", "posted"), draft("b", "revoked"), draft("c", "failed"), draft("d", "needs-approval"), draft("e", "draft")]);
  expect(sections()).toEqual([
    { heading: "Needs you2", rows: 2 },
    { heading: "Drafts2", rows: 2 },
    { heading: "Scheduled0", rows: 0 },
    { heading: "Posted1", rows: 1 },
  ]);
  expect(textContent(renderer.toJSON())).toContain("Nothing scheduled.");
});

test("only a draft awaiting approval can be approved or declined in place", () => {
  const calls = show([draft("failed-one", "failed"), draft("waiting", "needs-approval")]);
  expect(buttons("approve")).toHaveLength(1);
  act(() => buttons("approve")[0].props.onClick());
  act(() => buttons("decline")[0].props.onClick());
  expect(calls.onApprove).toHaveBeenCalledExactlyOnceWith("waiting");
  expect(calls.onDecline).toHaveBeenCalledExactlyOnceWith("waiting");
  expect(calls.onSelect).not.toHaveBeenCalled();
});

test("a draft that breaks a rule cannot be approved and says why, but can be declined", () => {
  show([draft("waiting", "needs-approval")], { blocker: "room rule · no hashtags" });
  expect(buttons("approve")[0].props).toMatchObject({ disabled: true, title: "blocked · room rule · no hashtags" });
  expect(buttons("decline")[0].props.disabled).toBeFalsy();
});

test("a row opens its draft, marks the open one and keeps the full text on hover", () => {
  const calls = show([draft("one", "draft", "First idea"), draft("two", "draft", "Second idea")], { selectedId: "two" });
  const [first] = buttons("First idea");
  const [second] = buttons("Second idea");
  expect([first.props["aria-current"], second.props["aria-current"]]).toEqual([undefined, "true"]);
  expect(first.props.title).toBe("First idea\npost · draft");
  act(() => first.props.onClick());
  expect(calls.onSelect).toHaveBeenCalledExactlyOnceWith("one");
});

test("a folded group keeps its count and hides its rows; no drafts at all offers a start", () => {
  const calls = show([draft("one", "draft", "First idea")], { collapsed: "Drafts" });
  const [heading] = buttons("Drafts");
  expect(textContent(heading)).toBe("Drafts1");
  expect(heading.props["aria-expanded"]).toBe(false);
  expect(buttons("First idea")).toHaveLength(0);
  act(() => heading.props.onClick());
  expect(calls.onToggleGroup).toHaveBeenCalledExactlyOnceWith("Drafts");
  act(() => renderer.unmount());

  show([]);
  expect(textContent(renderer.toJSON())).toContain("Nothing drafted.");
  expect(sections()).toEqual([]);
});
