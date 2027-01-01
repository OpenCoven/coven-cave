import { useEffect, useState } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatTurnTimeline } from "./chat-turn-timeline";
import { ChatReasoningDisclosure } from "./chat-reasoning-disclosure";
import { writeShowThinking } from "@/lib/reasoning-visibility";
import type { ChatTimelineEntry } from "@/lib/chat-activity-timeline";
import type { ToolEvent } from "@/lib/chat-turn-state";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let storage: Map<string, string>;
beforeEach(() => {
  storage = new Map();
  const events = new EventTarget();
  vi.stubGlobal("window", {
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
    addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events), dispatchEvent: events.dispatchEvent.bind(events),
  });
});
afterEach(() => vi.unstubAllGlobals());

const reasoningButton = (tree: ReactTestRenderer) => tree.root.find(node => node.type === "button" && node.props["aria-controls"]);

describe("chronological transcript disclosures", () => {
  it.each([undefined, "0", "1"])("honors saved preference %s even while a summary is pending", async (value) => {
    if (value !== undefined) storage.set("cave:chat:show-thinking", value);
    let tree!: ReactTestRenderer;
    await act(async () => { tree = create(<ChatReasoningDisclosure pending summary="Summary">Safe summary</ChatReasoningDisclosure>); });
    expect(reasoningButton(tree).props["aria-expanded"]).toBe(value !== "0");
    await act(async () => tree.unmount());
  });

  it("keeps a user's expansion through text growth and completion, while global changes still apply", async () => {
    storage.set("cave:chat:show-thinking", "0");
    let tree!: ReactTestRenderer;
    const view = (pending: boolean, text: string) => <ChatReasoningDisclosure pending={pending} summary="Summary">{text}</ChatReasoningDisclosure>;
    await act(async () => { tree = create(view(true, "Pending")); });
    await act(async () => reasoningButton(tree).props.onClick({ defaultPrevented: false }));
    await act(async () => tree.update(view(false, "Complete safe summary")));
    expect(reasoningButton(tree).props["aria-expanded"]).toBe(true);
    await act(async () => writeShowThinking(true));
    await act(async () => writeShowThinking(false));
    expect(reasoningButton(tree).props["aria-expanded"]).toBe(false);
    await act(async () => tree.unmount());
  });

  it("preserves tool and summary instances when prose is inserted and calls settle", async () => {
    const mounts = new Map();
    function Tool({ tool }: { tool: ToolEvent }) {
      const [open, setOpen] = useState(false);
      useEffect(() => { mounts.set(tool.id, (mounts.get(tool.id) ?? 0) + 1); }, []);
      return <button data-tool={tool.id} aria-expanded={open} onClick={() => setOpen(!open)}>{tool.status}</button>;
    }
    const summary: ChatTimelineEntry = { kind: "reasoning", key: "reasoning:a", textOffset: 0, sequence: 0, block: {
      schemaVersion: 1, id: "a", representation: "provider-summary", phase: "running", disclosure: "display-safe",
      observation: {
        runId: "run", attemptId: "attempt", source: "runtime-report", binding: "unavailable",
        firstObservedAt: 0, updatedAt: 0, completedAt: null,
        producer: { harness: "codex", version: null, protocol: null },
      },
    } };
    const tool: ToolEvent = { id: "a", name: "Bash", status: "running" };
    const call = { kind: "tool" as const, key: "tool:a", textOffset: 0, sequence: 1, tool };
    const view = (entries: ChatTimelineEntry[], pending: boolean) => <ChatTurnTimeline entries={entries}
      renderText={(text) => <p>{text}</p>}
      renderTool={(tool) => <Tool tool={tool} />}
      renderReasoning={() => <ChatReasoningDisclosure pending={pending} summary="Summary">Safe summary</ChatReasoningDisclosure>} />;
    let tree!: ReactTestRenderer;
    await act(async () => { tree = create(view([summary, call], true)); });
    await act(async () => tree.root.findByProps({ "data-tool": "a" }).props.onClick());
    await act(async () => reasoningButton(tree).props.onClick({ defaultPrevented: false }));
    await act(async () => tree.update(view([summary, { kind: "text", key: "prose:reasoning:a", text: "Before tool" }, { ...call, tool: { ...tool, status: "error" } }, { kind: "text", key: "prose:tool:a", text: "After tool" }], false)));
    expect(mounts.get("a")).toBe(1);
    expect(tree.root.findByProps({ "data-tool": "a" }).props["aria-expanded"]).toBe(true);
    expect(reasoningButton(tree).props["aria-expanded"]).toBe(false);
    expect(tree.root.findAll((node) => node.props["data-timeline-kind"]).map((node) => node.props["data-timeline-kind"])).toEqual(["reasoning", "text", "tool", "text"]);
    await act(async () => tree.unmount());
  });
});
