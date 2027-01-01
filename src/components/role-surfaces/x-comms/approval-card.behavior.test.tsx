import type { ComponentProps } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import type { XArticleDraft, XDraft, XPostDraft } from "@/lib/x-comms-model";
import { textContent } from "../../../../tests/fixtures/react-rendered-text.ts";
import { ApprovalCard } from "./approval-card";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 9, 20); // noon in the room's time zone
const common = { id: "a", tone: "neutral", notes: "", createdAt: NOW, revisions: [] } as const;
const post = (over: Partial<XPostDraft> = {}): XPostDraft => ({
  ...common, status: "draft", kind: "post", type: "post", target: "", posts: [], replyPermission: "everyone", revisions: [], ...over,
});
const article: XArticleDraft = { ...common, status: "draft", kind: "article", title: "Notes", body: "", inline: [], revisions: [] };

function show(draft: XDraft, over: Partial<ComponentProps<typeof ApprovalCard>> = {}) {
  const calls = {
    onToggle: vi.fn(), onRequestApproval: vi.fn(), onApprove: vi.fn(), onDecline: vi.fn(),
    onOpenSlotPicker: vi.fn(), onRetry: vi.fn(), onAskConfirm: vi.fn(), onResolveConfirm: vi.fn(),
  };
  act(() => {
    renderer = create(<ApprovalCard draft={draft} now={NOW} open blocker="" confirm={null} nextSlotAt={NOW + 6 * HOUR} primaryRef={{ current: null }} {...calls} {...over} />);
  });
  return calls;
}
const button = (label: string) => renderer.root.findAllByType("button").filter((node) => textContent(node) === label || node.props["aria-label"] === label)[0];
const press = (label: string) => act(() => button(label).props.onClick());
const rows = () => Object.fromEntries(renderer.root.findAllByType("dt").map((name) => [textContent(name), textContent(name.parent?.findByType("dd"))]));

const failed = post({ status: "failed", failedAt: NOW - HOUR, failReason: "X timed out" });
test.each([
  ["draft", post(), "Request approval", "onRequestApproval"],
  ["revoked post", post({ status: "revoked", revokedAt: NOW - HOUR }), "Request approval", "onRequestApproval"],
  ["waiting post", post({ status: "needs-approval" }), "Approve & queue", "onApprove"],
  ["waiting post", post({ status: "needs-approval" }), "Decline", "onDecline"],
  ["scheduled post", post({ status: "approved", scheduledAt: NOW + HOUR }), "Change slot", "onOpenSlotPicker"],
  ["failed post", failed, "Retry at next slot", "onRetry"],
  ["failed post", failed, "Back to draft", "onDecline"],
] as const)("on a %s, %s %s does only that", (_state, draft, label, action) => {
  const calls = show(draft);
  press(label);
  expect(Object.entries(calls).filter(([, call]) => call.mock.calls.length).map(([name]) => name)).toEqual([action]);
});

test("a blocked draft can't go on and says why, but a posted one isn't called a problem", () => {
  const blocker = "room rule · no hashtags";
  show(post({ status: "needs-approval" }), { blocker });
  expect(button("Approve & queue").props.disabled).toBe(true);
  expect(textContent(renderer.root.findByProps({ role: "status" }))).toBe(blocker);
  act(() => renderer.unmount());
  show(post({ status: "posted", postedAt: NOW - HOUR }), { blocker });
  expect(renderer.root.findAllByProps({ role: "status" })).toHaveLength(0);
});

test("revoking and discarding ask first, and the answer is passed on", () => {
  const scheduled = post({ status: "approved", scheduledAt: NOW + HOUR });
  const asked = show(scheduled);
  press("Revoke & unqueue");
  press("Discard draft");
  expect(asked.onAskConfirm.mock.calls).toEqual([["revoke"], ["discard"]]);
  act(() => renderer.unmount());
  const { onResolveConfirm } = show(scheduled, { confirm: "revoke" });
  expect(renderer.root.findAllByProps({ role: "alertdialog", "aria-label": "Revoke and unqueue?" }).length).toBeGreaterThan(0);
  press("Keep");
  press("Revoke");
  expect(onResolveConfirm.mock.calls).toEqual([[false], [true]]);
});

test("the slot, who approved it and the countdown are spelled out", () => {
  show(post({ status: "approved", scheduledAt: NOW + HOUR, approvedBy: "you", approvedAt: NOW - 2 * HOUR }));
  expect(rows()).toMatchObject({ Slot: "Today 1:00 PM PTposts in 1h 00m", Approved: "you · Today 10:00 AM PT · 2h ago" });
  expect(renderer.root.findAllByProps({ "data-soon": "true" })).toHaveLength(1);
  act(() => renderer.unmount());
  show(post({ status: "needs-approval", slotPassed: true }));
  expect(rows()).toMatchObject({ State: "awaiting approval · slot passed", Slot: "next · Today 6:00 PM PT" });
  expect(textContent(renderer.root)).toContain("Approving picks the next 6:10 PM slot.");
});

test.each([
  ["a post", post({ replyPermission: "verified" }), "followers · replies: verified"],
  ["a reply", post({ type: "reply", target: "https://x.com/nova/status/1" }), "thread of @nova"],
  ["a quote with no post yet", post({ type: "quote" }), "followers · quotes @…"],
  ["a direct message", post({ type: "dm", target: "@cody" }), "private · @cody"],
  ["an article", article, "article · followers"],
])("the card says who will see %s", (_kind, draft, reach) => {
  show(draft);
  expect(rows().Reach).toBe(reach);
});

test("a posted draft shows its link and can no longer be discarded", () => {
  show(post({
    status: "posted", postedAt: NOW - 3 * HOUR, permalink: "x.com/echo/status/9",
    metrics: { impressions: 1500, engagementRate: 2.5, likes: 0, reposts: 0, replies: 0, bookmarks: 0, profileVisits: 0, linkClicks: 0 },
  }));
  expect(textContent(renderer.root)).toContain("x.com/echo/status/9posted 3h ago · 1.5K impressions · 2.5% eng");
  expect(button("Discard draft")).toBeUndefined();
});
