// @ts-nocheck — react-test-renderer ships no types; matches the repository convention.
import { Children, isValidElement, useState, type ReactNode } from "react";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { shouldUseEmptySuccessfulFallback, type MeaningfulAssistantOutputInput } from "@/lib/chat-assistant-output";
import type { ChatResponseMetadata } from "@/lib/chat-response-metadata";
import { partitionStreamingMarkdown } from "@/lib/streaming-markdown-blocks";
import type { StreamingTurnViewModel } from "@/lib/streaming-turn-view-model";
import { OverflowMenu } from "./ui/overflow-menu";
import { MessageBubble, ProgressiveMarkdownBlock } from "./message-bubble";
import { QuickChatThread } from "./quick-chat-thread";
import { SettlingMarkdownBlock, StreamingMarkdownBlocks } from "./streaming-markdown-blocks";
import { StreamingTurnResponse } from "./streaming-turn-response";

const markdownRenderer = vi.hoisted(() => ({
  blocked: false,
  renderAsync: vi.fn((blocks: unknown[]) => {
    if (markdownRenderer.blocked) return new Promise<string>(() => {});
    const text = blocks
      .flatMap((block) => {
        if (!block || typeof block !== "object" || !("content" in block)) return [];
        const content = (block as { content?: Array<{ text?: string }> }).content;
        return content?.map((span) => span.text ?? "") ?? [];
      })
      .join("");
    return Promise.resolve(`<div class="cm-preview"><p>${text}</p></div>`);
  }),
}));

const clipboard = vi.hoisted(() => ({
  copyText: vi.fn(async () => true),
}));

const markdownDomWiring = vi.hoisted(() => ({
  calls: [] as Array<[string | null, ((url: string) => void) | undefined]>,
}));

const responseDecorator = vi.hoisted(() => ({
  decorate: vi.fn((html: string) =>
    html.replace(
      "[DONE]",
      '<span class="cave-response-status" aria-label="Status: done">[DONE]</span>',
    ),
  ),
}));

vi.mock("@/lib/markdown-preview", () => ({
  loadMarkdownPreview: async () => ({ renderAsync: markdownRenderer.renderAsync }),
}));

vi.mock("@/lib/html-sanitize", () => ({
  sanitizeHtml: (html: string) => html,
}));

vi.mock("@/lib/response-status-tokens", () => ({
  decorateResponseHtml: responseDecorator.decorate,
}));

vi.mock("@/lib/clipboard", () => ({
  copyText: clipboard.copyText,
}));

vi.mock("./message-dom-wiring", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./message-dom-wiring")>();
  return {
    ...actual,
    useWireCopyButtons: (
      html: string | null,
      onOpenUrl?: (url: string) => void,
    ) => {
      markdownDomWiring.calls.push([html, onOpenUrl]);
      return { current: null };
    },
  };
});

vi.mock("@/components/ui/citation", () => ({
  InlineCitationPreviews: ({
    citations,
  }: {
    citations: Array<{ title: string; url?: string }>;
  }) => (
    <span
      data-inline-citations={citations.length}
      data-citation-title={citations[0]?.title}
      data-citation-url={citations[0]?.url}
    />
  ),
}));

vi.mock("@/components/github-card", () => ({
  GitHubCard: () => <div data-quick-github-card={true}>GitHub card</div>,
}));

vi.mock("@/components/github-action-card", () => ({
  GitHubActionCard: () => <div data-quick-github-action={true}>GitHub action</div>,
}));

vi.mock("@/lib/use-stick-to-bottom", () => ({
  useStickToBottom: () => ({
    schedulePin: vi.fn(),
    stick: vi.fn(),
    stuckRef: { current: true },
  }),
}));

vi.mock("next/dynamic", () => ({
  default: () =>
    function MockDynamicMessageReader({ text }: { text: string }) {
      return <div data-message-reader={true} data-reader-text={text} />;
    },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  markdownRenderer.blocked = false;
  markdownRenderer.renderAsync.mockClear();
  clipboard.copyText.mockClear();
  markdownDomWiring.calls.length = 0;
  responseDecorator.decorate.mockClear();
});

const firstActivity = {
  id: "tool:1",
  label: "Running focused tests…",
  state: "running" as const,
  source: "tool" as const,
};

function model(overrides: Partial<StreamingTurnViewModel> = {}): StreamingTurnViewModel {
  return {
    committedBlocks: [
      {
        id: "t:0-5",
        kind: "markdown",
        source: "Done\n\n",
        renderMode: "markdown",
      },
    ],
    activeBlock: {
      id: "t:6-10",
      kind: "markdown",
      source: "More",
      renderMode: "markdown",
    },
    committedText: "Done\n\n",
    activity: [firstActivity],
    currentActivity: firstActivity,
    results: [],
    status: "answering",
    emptySuccessful: false,
    ...overrides,
  };
}

async function render(
  element: React.ReactElement,
): Promise<ReactTestRenderer> {
  let renderer: ReactTestRenderer | null = null;
  await act(async () => {
    renderer = create(element);
  });
  return renderer!;
}

function response(
  props: Partial<React.ComponentProps<typeof StreamingTurnResponse>> = {},
) {
  return (
    <StreamingTurnResponse
      turnId="t"
      familiarName="Nova"
      model={model()}
      density="full"
      {...props}
    />
  );
}

function chatSurfaceResponse(
  options: {
    content?: string;
    model?: StreamingTurnViewModel;
    proseContent?: ReactNode;
    supplementaryContent?: ReactNode;
    activityDetails?: ReactNode;
    responseMetadata?: ChatResponseMetadata;
    guard?: Partial<MeaningfulAssistantOutputInput>;
  } = {},
) {
  const surfaceModel = options.model ?? model({ status: "complete", activeBlock: null, emptySuccessful: true, committedText: "" });
  const showEmptySuccessfulFallback = shouldUseEmptySuccessfulFallback({
    emptySuccessful: surfaceModel.emptySuccessful,
    visibleProse: options.guard?.visibleProse ?? options.content ?? "",
    hasRichBlocks: options.guard?.hasRichBlocks ?? false,
    resultCount: options.guard?.resultCount ?? surfaceModel.results.length,
    attachmentCount: options.guard?.attachmentCount ?? 0,
    skillUpdateCount: options.guard?.skillUpdateCount ?? 0,
    hasAutoStatusUpdate: options.guard?.hasAutoStatusUpdate ?? false,
    editCardCount: options.guard?.editCardCount ?? 0,
    followUpCount: options.guard?.followUpCount ?? 0,
    hasAttentionRequest: options.guard?.hasAttentionRequest ?? Boolean(options.responseMetadata?.attentionRequest),
  });

  return (
    <MessageBubble
      role="assistant"
      content={options.content ?? ""}
      isError={showEmptySuccessfulFallback}
      assistantBody={
        showEmptySuccessfulFallback ? (
          <>
            {options.supplementaryContent}
            {options.activityDetails}
          </>
        ) : (
          <StreamingTurnResponse
            turnId="t"
            familiarName="Nova"
            model={surfaceModel}
            density="full"
            proseContent={options.proseContent}
            supplementaryContent={options.supplementaryContent}
            activityDetails={options.activityDetails}
          />
        )
      }
    />
  );
}

function buttons(renderer: ReactTestRenderer, ariaLabel?: string): ReactTestInstance[] {
  return renderer.root.findAll(
    (node) =>
      node.type === "button" &&
      (ariaLabel === undefined || node.props["aria-label"] === ariaLabel),
  );
}

function routineResponseMetadata(
  overrides: Partial<ChatResponseMetadata> = {},
): ChatResponseMetadata {
  return {
    familiarId: "nova",
    harness: "openclaw",
    model: "anthropic/claude-sonnet-4-6",
    runtime: "local:/Users/buns/Documents/GitHub/OpenCoven/coven-cave",
    requestedModel: "anthropic/claude-sonnet-4-6",
    desiredModel: "anthropic/claude-sonnet-4-6",
    confirmedModel: "anthropic/claude-sonnet-4-6",
    modelSource: "runtime-default",
    requestedControls: { reasoning: "medium" },
    forwardedControls: { reasoning: "medium" },
    appliedControls: { reasoning: "medium" },
    ...overrides,
  };
}

function renderedMarkdown(node: ReactTestInstance): string {
  return node
    .findAll((child) => child.props.dangerouslySetInnerHTML !== undefined)
    .map((child) => child.props.dangerouslySetInnerHTML.__html)
    .join("");
}

async function flushMarkdown(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => setImmediate(resolve));
    await new Promise<void>((resolve) => setImmediate(resolve));
  });
}

describe("StreamingTurnResponse", () => {
  it("keeps committed block identity when the active block changes and renders one live caret", async () => {
    const renderer = await render(response());
    const before = renderer.root.findByProps({ "data-stream-block-id": "t:0-5" });
    const activeBefore = renderer.root.findByProps({ "data-stream-block-id": "t:6-10" });

    await act(async () => {
      renderer.update(
        response({
          model: model({
            activeBlock: {
              id: "t:6-14",
              kind: "markdown",
              source: "More words",
              renderMode: "markdown",
            },
          }),
        }),
      );
    });

    expect(renderer.root.findByProps({ "data-stream-block-id": "t:0-5" })).toBe(before);
    expect(renderer.root.findByProps({ "data-stream-block-id": "t:6-14" })).toBe(activeBefore);
    expect(renderer.root.findAllByProps({ "data-stream-caret": true })).toHaveLength(1);
  });

  it("does not rerender an unchanged committed block when fresh partitions update the active block", async () => {
    markdownRenderer.blocked = true;
    const renderer = await render(response());
    markdownDomWiring.calls.length = 0;

    await act(async () => {
      renderer.update(
        response({
          model: model({
            committedBlocks: [
              {
                id: "t:0-5",
                kind: "markdown",
                source: "Done\n\n",
                renderMode: "markdown",
              },
            ],
            activeBlock: {
              id: "t:6-15",
              kind: "markdown",
              source: "More words",
              renderMode: "markdown",
            },
          }),
        }),
      );
    });

    expect(markdownDomWiring.calls).toHaveLength(1);
  });

  it("rerenders each list item once for value changes and the live-to-committed transition", async () => {
    markdownRenderer.blocked = true;
    const activeList = {
      id: "t:0-list",
      kind: "list" as const,
      ordered: false,
      committedItems: [{ id: "t:0-item-0", source: "- one\n" }],
      activeItem: { id: "t:0-item-1", source: "- two" },
      source: "- one\n- two",
    };
    const renderer = await render(
      response({
        model: model({
          committedBlocks: [],
          activeBlock: activeList,
          committedText: "- one\n",
        }),
      }),
    );
    markdownDomWiring.calls.length = 0;

    const updatedList = {
      ...activeList,
      activeItem: { ...activeList.activeItem, source: "- two updated" },
      source: "- one\n- two updated",
    };
    await act(async () => {
      renderer.update(
        response({
          model: model({
            committedBlocks: [],
            activeBlock: updatedList,
            committedText: "- one\n",
          }),
        }),
      );
    });
    expect(markdownDomWiring.calls).toHaveLength(2);

    markdownDomWiring.calls.length = 0;
    const committedList = {
      ...updatedList,
      committedItems: [
        ...updatedList.committedItems,
        { id: updatedList.activeItem.id, source: "- two updated" },
      ],
      activeItem: undefined,
    };
    await act(async () => {
      renderer.update(
        response({
          model: model({
            status: "complete",
            committedBlocks: [committedList],
            activeBlock: null,
            committedText: updatedList.source,
          }),
        }),
      );
    });

    expect(markdownDomWiring.calls).toHaveLength(2);
    expect(renderer.root.findAllByProps({ "data-stream-caret": true })).toHaveLength(0);

    markdownDomWiring.calls.length = 0;
    await act(async () => {
      renderer.update(
        response({
          model: model({
            status: "complete",
            committedBlocks: [{
              ...committedList,
              committedItems: committedList.committedItems.map((item) => ({ ...item })),
            }],
            activeBlock: null,
            committedText: updatedList.source,
          }),
        }),
      );
    });
    expect(markdownDomWiring.calls).toHaveLength(0);
  });

  it("keeps an active list and item host mounted when the item settles", async () => {
    markdownRenderer.blocked = true;
    const activeList = {
      id: "t:0-list",
      kind: "list" as const,
      ordered: false,
      committedItems: [{ id: "t:0-item-0", source: "- one\n" }],
      activeItem: { id: "t:0-item-1", source: "- two" },
      source: "- one\n- two",
    };
    const renderer = await render(
      response({
        model: model({
          committedBlocks: [],
          activeBlock: activeList,
          committedText: "- one\n",
        }),
      }),
    );
    const listBefore = renderer.root.findByProps({ "data-stream-block-id": activeList.id });
    const itemBefore = renderer.root.findByProps({
      "data-stream-list-item-id": activeList.activeItem.id,
    });

    await act(async () => {
      renderer.update(
        response({
          model: model({
            status: "complete",
            committedBlocks: [
              {
                ...activeList,
                committedItems: [
                  ...activeList.committedItems,
                  { id: activeList.activeItem.id, source: "- two\n" },
                ],
                activeItem: undefined,
                source: "- one\n- two\n",
              },
            ],
            activeBlock: null,
            committedText: "- one\n- two\n",
          }),
        }),
      );
    });

    const listAfter = renderer.root.findByProps({ "data-stream-block-id": activeList.id });
    const itemAfter = renderer.root.findByProps({
      "data-stream-list-item-id": activeList.activeItem.id,
    });
    expect(listAfter).toBe(listBefore);
    expect(itemAfter).toBe(itemBefore);
    expect(textContent(itemAfter)).toBe("two");
  });

  it("removes the marker and trailing separator from committed list-item text", async () => {
    markdownRenderer.blocked = true;
    const renderer = await render(
      response({
        model: model({
          status: "complete",
          committedBlocks: [
            {
              id: "t:0-list",
              kind: "list",
              ordered: false,
              committedItems: [{ id: "t:0-item-0", source: "- committed item\n" }],
              source: "- committed item\n",
            },
          ],
          activeBlock: null,
          committedText: "- committed item\n",
        }),
      }),
    );

    expect(
      textContent(
        renderer.root.findByProps({ "data-stream-list-item-id": "t:0-item-0" }),
      ),
    ).toBe("committed item");
  });

  it("preserves checked and unchecked task-list semantics for committed and active items", async () => {
    markdownRenderer.blocked = true;
    const renderer = await render(
      response({
        model: model({
          committedBlocks: [],
          activeBlock: {
            id: "t:0-list",
            kind: "list",
            ordered: false,
            committedItems: [{ id: "t:0-item-0", source: "- [x] done\n" }],
            activeItem: { id: "t:0-item-1", source: "- [ ] todo" },
            source: "- [x] done\n- [ ] todo",
          },
          committedText: "- [x] done\n",
        }),
      }),
    );

    const checked = renderer.root.findByProps({
      "data-stream-list-item-id": "t:0-item-0",
    });
    const unchecked = renderer.root.findByProps({
      "data-stream-list-item-id": "t:0-item-1",
    });
    const checkedInput = checked.findByType("input");
    const uncheckedInput = unchecked.findByType("input");

    expect(checked.props.className).toContain("task-list-item");
    expect(checkedInput.props).toMatchObject({
      type: "checkbox",
      checked: true,
      disabled: true,
      "aria-label": "Completed task: done",
    });
    expect(uncheckedInput.props).toMatchObject({
      type: "checkbox",
      checked: false,
      disabled: true,
      "aria-label": "Incomplete task: todo",
    });
    expect(textContent(checked)).toBe("done");
    expect(textContent(unchecked)).toBe("todo");
    expect(checked.findAllByType("ul")).toHaveLength(0);
    expect(unchecked.findAllByType("ul")).toHaveLength(0);
  });

  it("keeps streamed paragraphs readable until the complete document renders", async () => {
    const text = "First streamed paragraph.\n\nSecond streamed paragraph.";
    const stream = <SettlingMarkdownBlock text={text} turnId="settling" />;
    const renderer = await render(stream);
    await flushMarkdown();
    const streamedHtml = renderedMarkdown(renderer.root);
    expect(streamedHtml).toContain("First streamed paragraph.");
    expect(streamedHtml).toContain("Second streamed paragraph.");

    let finish: (html: string) => void;
    markdownRenderer.renderAsync.mockImplementationOnce(() => new Promise<string>((resolve) => { finish = resolve; }));
    await act(async () => {
      renderer.update(<ProgressiveMarkdownBlock text={text} renderingFallback={stream} />);
    });
    expect(renderedMarkdown(renderer.root)).toBe(streamedHtml);
    expect(renderer.root.findAllByType(StreamingMarkdownBlocks)).toHaveLength(1);

    await act(async () => { finish('<div class="cm-preview"><p>First streamed paragraph.</p><p>Second streamed paragraph.</p></div>'); });
    await flushMarkdown();
    expect(renderer.root.findAllByType(StreamingMarkdownBlocks)).toHaveLength(0);
    expect(renderedMarkdown(renderer.root)).toContain("Second streamed paragraph.");
  });

  it("uses the real progressive Markdown path to gate fallback and rendered cursors", async () => {
    markdownRenderer.blocked = true;
    const fallback = await render(
      <div>
        <div data-caret-case="fallback-default">
          <ProgressiveMarkdownBlock text="Fallback default" pending />
        </div>
        <div data-caret-case="fallback-suppressed">
          <ProgressiveMarkdownBlock text="Fallback suppressed" pending showCaret={false} />
        </div>
      </div>,
    );
    expect(
      textContent(fallback.root.findByProps({ "data-caret-case": "fallback-default" })),
    ).toBe("Fallback default▌");
    expect(
      textContent(fallback.root.findByProps({ "data-caret-case": "fallback-suppressed" })),
    ).toBe("Fallback suppressed");

    markdownRenderer.blocked = false;
    const rendered = await render(
      <div>
        <div data-caret-case="rendered-default">
          <ProgressiveMarkdownBlock text="Rendered default" pending />
        </div>
        <div data-caret-case="rendered-suppressed">
          <ProgressiveMarkdownBlock text="Rendered suppressed" pending showCaret={false} />
        </div>
      </div>,
    );
    await flushMarkdown();

    expect(
      rendered.root
        .findByProps({ "data-caret-case": "rendered-default" })
        .findAllByProps({ "aria-label": "Familiar is writing" }),
    ).toHaveLength(1);
    expect(
      rendered.root
        .findByProps({ "data-caret-case": "rendered-suppressed" })
        .findAllByProps({ "aria-label": "Familiar is writing" }),
    ).toHaveLength(0);
  });

  it("keeps unsafe live markdown as plain React text outside the Markdown parser", async () => {
    const unsafeSource = "<script>alert('no')</script>\n| incomplete";
    const renderer = await render(
      response({
        model: model({
          activeBlock: {
            id: "t:unsafe",
            kind: "markdown",
            source: unsafeSource,
            renderMode: "plain",
          },
        }),
      }),
    );

    const active = renderer.root.findByProps({ "data-stream-block-id": "t:unsafe" });
    expect(active.props.className).toContain("whitespace-pre-wrap");
    expect(active.findAllByProps({ "data-progressive-markdown": true })).toHaveLength(0);
    expect(active.children).toContain(unsafeSource);
    expect(active.findAllByProps({ "data-stream-caret": true })).toHaveLength(1);
  });

  it("renders Results only when nonempty and names every row with its state word", async () => {
    const empty = await render(response());
    expect(empty.root.findAllByProps({ "data-turn-results": true })).toHaveLength(0);

    const results = [
      { id: "queued", label: "Queued check", state: "pending", source: "familiar" },
      { id: "running", label: "Focused tests", state: "running", source: "verified-event" },
      { id: "passed", label: "Typecheck", state: "passed", source: "verified-event" },
      { id: "attention", label: "Visual check", state: "attention", source: "familiar" },
      { id: "failed", label: "Production build", state: "failed", source: "verified-event" },
    ] as const;
    const renderer = await render(response({ model: model({ results: [...results] }) }));

    expect(renderer.root.findAllByProps({ "data-turn-results": true })).toHaveLength(1);
    for (const [label, word] of [
      ["Queued check", "pending"],
      ["Focused tests", "running"],
      ["Typecheck", "passed"],
      ["Visual check", "needs attention"],
      ["Production build", "failed"],
    ]) {
      expect(renderer.root.findByProps({ "aria-label": `${label} — ${word}` })).toBeTruthy();
    }
  });

  it("preserves the open activity panel and tool state across working to complete", async () => {
    function ToolDetail({ label }: { label: string }) {
      const [open, setOpen] = useState(false);
      return (
        <button data-tool-detail={true} aria-expanded={open} onClick={() => setOpen(true)}>
          {label}
        </button>
      );
    }
    const renderer = await render(
      response({
        model: model({ status: "working" }),
        activityDetails: <ToolDetail label="Activity detail" />,
      }),
    );
    let disclosure = renderer.root.findByProps({ "data-turn-activity": true });
    expect(disclosure.props.open).toBe(false);
    expect(textContent(disclosure.findByType("button"))).toContain("1 activity update");

    await act(async () => {
      disclosure.findByType("button").props.onClick({ defaultPrevented: false });
    });
    expect(renderer.root.findByProps({ "data-turn-activity": true }).props.open).toBe(true);
    await act(async () => {
      renderer.root.findByProps({ "data-tool-detail": true }).props.onClick();
    });

    const secondActivity = {
      id: "progress:2",
      label: "Reviewing the final changes…",
      state: "complete" as const,
      source: "progress" as const,
    };
    await act(async () => {
      renderer.update(
        response({
          model: model({
            status: "complete",
            activeBlock: null,
            activity: [firstActivity, secondActivity],
            currentActivity: secondActivity,
          }),
          activityDetails: <ToolDetail label="Updated activity detail" />,
        }),
      );
    });

    disclosure = renderer.root.findByProps({ "data-turn-activity": true });
    expect(disclosure.props.open).toBe(true);
    expect(textContent(disclosure)).toContain("2 activity updates");
    const tool = disclosure.findByProps({ "data-tool-detail": true });
    expect(tool.props["aria-expanded"]).toBe(true);
    expect(textContent(tool)).toBe("Updated activity detail");
  });

  // #6588 (c): Run details and the activity used to be two disclosures under
  // one reply. They are one block; neither loses a line.
  it("puts the activity and the run's details behind one disclosure", async () => {
    const metadata = { harness: "codex", runtime: "local", runtimeIdentity: { schemaVersion: 1 as const, harness: "codex" } };
    const names = (view: ReactTestRenderer) => view.root
      .findAll((node) => node.type === "button" && String(node.props.className).includes("ui-disclosure__trigger"))
      .map((node) => textContent(node));

    const both = await render(response({
      model: model({ status: "complete" }), activityDetails: <div>Tool payload</div>, runDetails: metadata,
    }));
    expect(names(both)).toHaveLength(1);
    expect(names(both)[0]).toMatch(/^Run details\s*1 activity update · codex · not confirmed: /);
    const block = both.root.find((node) => node.type === "div" && node.props["data-turn-run-details"] === true);
    expect(block.props["data-turn-activity"]).toBe(true);
    expect(textContent(both.root)).not.toContain("Tool payload");
    await act(async () => { block.findByType("button").props.onClick({ defaultPrevented: false }); });
    const opened = textContent(both.root);
    expect(opened).toContain("Tool payload");
    expect(opened.indexOf("Tool payload")).toBeLessThan(opened.indexOf("Runtime"));

    const detailsOnly = await render(response({ model: model({ status: "complete" }), runDetails: metadata }));
    expect(names(detailsOnly)).toHaveLength(1);
    expect(names(detailsOnly)[0]).toMatch(/^Run details\s*codex · not confirmed: /);
    expect(detailsOnly.root.findAll((node) => node.props["data-turn-activity"] === true)).toHaveLength(0);

    const activityOnly = await render(response({ model: model({ status: "complete" }), activityDetails: <div>Tool payload</div> }));
    expect(names(activityOnly)).toHaveLength(1);
    expect(names(activityOnly)[0]).toMatch(/^Run details\s*1 activity update/);
  });

  it("keeps reasoning mounted while tools stay lazy in live, completed, and reloaded turns", async () => {
    const props = {
      reasoningContent: <details open><summary>Reasoning summary</summary>Inspect the marker.</details>,
      activityDetails: <div>Tool payload</div>,
    };
    const renderer = await render(response({ ...props, model: model({ status: "working" }) }));
    const verify = (view: ReactTestRenderer) => {
      expect(textContent(view.root)).toContain("Inspect the marker.");
      const activity = view.root.findByProps({ "data-turn-activity": true });
      expect(activity.props.open).toBe(false);
      expect(textContent(activity)).not.toContain("Inspect the marker.");
      expect(textContent(view.root)).not.toContain("Tool payload");
    };
    verify(renderer);
    await act(async () => {
      renderer.update(response({ ...props, model: model({ status: "complete", activeBlock: null }) }));
    });
    verify(renderer);
    verify(await render(response({ ...props, model: model({ status: "complete", activeBlock: null }) })));
  });

  it("closes on the first completion transition when the disclosure was untouched", async () => {
    const renderer = await render(
      response({
        model: model({ status: "working" }),
        activityDetails: <div>Activity detail</div>,
      }),
    );
    expect(renderer.root.findByProps({ "data-turn-activity": true }).props.open).toBe(false);

    await act(async () => {
      renderer.update(
        response({
          model: model({ status: "complete", activeBlock: null }),
          activityDetails: <div>Activity detail</div>,
        }),
      );
    });

    expect(renderer.root.findByProps({ "data-turn-activity": true }).props.open).toBe(false);
  });

  it("opens retained tool activity when a response is cancelled", async () => {
    const renderer = await render(
      response({
        model: model({ status: "interrupted", activeBlock: null }),
        activityDetails: <div>Retained tool activity</div>,
      }),
    );

    const disclosure = renderer.root.findByProps({ "data-turn-activity": true });
    expect(disclosure.props.open).toBe(true);
    expect(textContent(disclosure)).toContain("Retained tool activity");
  });

  it("starts compact activity collapsed while working", async () => {
    const renderer = await render(
      response({
        density: "compact",
        model: model({ status: "working" }),
        activityDetails: <div>Activity detail</div>,
      }),
    );

    expect(renderer.root.findByProps({ "data-turn-activity": true }).props.open).toBe(false);
  });

  it("gates Stop, streaming Copy, Continue, and Retry by lifecycle and capability", async () => {
    const live = await render(
      response({
        onStop: vi.fn(),
        onCopyCompleted: vi.fn(),
      }),
    );
    expect(buttons(live, "Stop response")).toHaveLength(1);
    expect(buttons(live, "Copy current response")).toHaveLength(1);
    expect(buttons(live, "Continue response")).toHaveLength(0);
    expect(buttons(live, "Retry response")).toHaveLength(0);

    const liveWithoutCallbacks = await render(response({ onStop: undefined, onCopyCompleted: undefined }));
    expect(buttons(liveWithoutCallbacks)).toHaveLength(0);

    const completed = await render(
      response({
        model: model({ status: "complete", activeBlock: null }),
        onStop: vi.fn(),
        onCopyCompleted: vi.fn(),
        canContinue: true,
        onContinue: vi.fn(),
        onRetry: vi.fn(),
      }),
    );
    expect(buttons(completed, "Copy completed response")).toHaveLength(1);
    expect(buttons(completed, "Stop response")).toHaveLength(0);

    const interruptedWithoutCapability = await render(
      response({
        model: model({ status: "interrupted", activeBlock: null }),
        canContinue: false,
        onContinue: vi.fn(),
      }),
    );
    expect(buttons(interruptedWithoutCapability, "Continue response")).toHaveLength(0);

    const interrupted = await render(
      response({
        model: model({ status: "interrupted", activeBlock: null }),
        canContinue: true,
        onContinue: vi.fn(),
      }),
    );
    expect(buttons(interrupted, "Continue response")).toHaveLength(1);

    const failedWithoutHandler = await render(
      response({ model: model({ status: "failed", activeBlock: null }) }),
    );
    expect(buttons(failedWithoutHandler, "Retry response")).toHaveLength(0);

    const failed = await render(
      response({
        model: model({ status: "failed", activeBlock: null }),
        onRetry: vi.fn(),
      }),
    );
    expect(buttons(failed, "Retry response")).toHaveLength(1);

    for (const button of [
      ...buttons(live),
      ...buttons(interrupted),
      ...buttons(failed),
    ]) {
      expect(button.props.className).toContain("focus-ring");
    }
  });

  it("confirms a successful unified Copy action and resets its label", async () => {
    vi.useFakeTimers();
    const onCopyCompleted = vi.fn().mockResolvedValue(true);
    const renderer = await render(response({ onCopyCompleted }));

    await act(async () => {
      buttons(renderer, "Copy current response")[0]!.props.onClick();
      await Promise.resolve();
    });
    expect(onCopyCompleted).toHaveBeenCalledTimes(1);
    expect(buttons(renderer, "Copied")).toHaveLength(1);

    await act(async () => {
      vi.advanceTimersByTime(1_500);
    });
    expect(buttons(renderer, "Copy current response")).toHaveLength(1);
    vi.useRealTimers();
  });

  it("distinguishes failed and interrupted state copy from completed responses", async () => {
    const failed = await render(
      response({
        model: model({ status: "failed", activeBlock: null }),
        onCopyCompleted: vi.fn(),
      }),
    );
    expect(textContent(failed.root)).toContain("Nova · Failed");
    expect(textContent(failed.root)).not.toContain("Nova · Stopped");
    expect(buttons(failed, "Copy partial response")).toHaveLength(1);

    const interrupted = await render(
      response({
        model: model({ status: "interrupted", activeBlock: null }),
        onCopyCompleted: vi.fn(),
      }),
    );
    expect(textContent(interrupted.root)).toContain("Nova · Stopped");
    expect(textContent(interrupted.root)).not.toContain("Nova · Failed");
    expect(buttons(interrupted, "Copy partial response")).toHaveLength(1);
    const interruptedRegions = interrupted.root.findAll(
      (node) => node.props.role === "status" || node.props["aria-live"] !== undefined,
    );
    expect(interruptedRegions).toHaveLength(1);
    expect(interruptedRegions[0].props.className).toBe("streaming-turn-current__phase");

    const completed = await render(
      response({ model: model({ status: "complete", activeBlock: null }) }),
    );
    expect(completed.root.findAllByProps({ "data-turn-state": true })).toHaveLength(0);
    expect(JSON.stringify(completed.toJSON())).not.toContain("Response failed");
    expect(JSON.stringify(completed.toJSON())).not.toContain("Response stopped");
  });

  it("uses the supplied familiar name with working and responding phase copy", async () => {
    const working = await render(
      response({ familiarName: "Sage", model: model({ status: "working" }) }),
    );
    expect(textContent(working.root)).toContain("Sage · Using tools");
    expect(working.root.findAllByProps({ role: "status" })).toHaveLength(1);
    expect(working.root.findByProps({ role: "status" }).props.className).toBe(
      "streaming-turn-current__phase",
    );

    // Nothing has been called yet, so the row doesn't claim a tool.
    const waiting = await render(
      response({ familiarName: "Sage", model: model({ status: "working", activity: [], currentActivity: null }) }),
    );
    expect(textContent(waiting.root)).toContain("Sage · Thinking");

    const answering = await render(
      response({ familiarName: "Echo", model: model({ status: "answering" }) }),
    );
    expect(textContent(answering.root)).toContain("Echo · Responding");
    expect(answering.root.findAllByProps({ role: "status" })).toHaveLength(1);
  });

  it("lets Main Chat state the author once on the status row, with Copy waiting for hover", async () => {
    // #5954: Main Chat used to print "Cody · 09:30" above the bubble and then
    // "Cody · Completed in 3m 01s … Copy" inside it. The row is now the author
    // line; Quick Chat (no author prop) keeps its own row.
    const renderer = await render(response({
      author: {
        name: <span className="cave-linear-turn-name">Cody</span>,
        meta: <time dateTime="2026-10-11T14:30:00Z">09:30</time>,
      },
      copyReveal: "hover",
      onCopyCompleted: vi.fn(),
      durationMs: 181_000,
      model: model({ status: "complete", activeBlock: null }),
    }));
    const phase = renderer.root.findByProps({ className: "streaming-turn-current__phase" });
    expect(textContent(phase)).toBe("Cody · Completed in 3m 01s");
    expect(phase.findAllByType("strong")).toHaveLength(0);
    expect(textContent(renderer.root.findByProps({ className: "streaming-turn-current__author-meta" }))).toBe("09:30");
    expect(renderer.root.findByProps({ "data-streaming-turn-response": true }).props["data-copy-reveal"]).toBe("hover");
    const copy = buttons(renderer, "Copy completed response")[0]!;
    expect(String(copy.props.className)).toContain("streaming-turn-current__copy");

    const quick = await render(response({ onCopyCompleted: vi.fn(), model: model({ status: "complete", activeBlock: null }) }));
    expect(quick.root.findByProps({ "data-streaming-turn-response": true }).props["data-copy-reveal"]).toBeUndefined();
    expect(textContent(quick.root.findByProps({ className: "streaming-turn-current__phase" }))).toContain("Nova · Completed");
  });

  it("keeps the ticking elapsed time outside the live status region", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-23T12:00:18Z"));
    const renderer = await render(response({
      startedAt: "2026-08-23T12:00:00Z",
      model: model({ status: "working" }),
    }));
    const liveRegion = renderer.root.findByProps({ role: "status" });
    expect(textContent(liveRegion)).toBe("Nova · Using tools");

    await act(async () => {
      vi.advanceTimersByTime(2_000);
    });

    expect(textContent(renderer.root.findByProps({ role: "status" }))).toBe("Nova · Using tools");
    expect(textContent(renderer.root.findByType("time"))).toBe("20s");
    expect(renderer.root.findByType("time").props["aria-hidden"]).toBe(true);
    vi.useRealTimers();
  });

  it("announces a live-to-failed transition once without making failed history live", async () => {
    const renderer = await render(response({
      announceLifecycle: true,
      model: model({ status: "answering" }),
    }));

    await act(async () => {
      renderer.update(response({
        announceLifecycle: true,
        model: model({ status: "failed", activeBlock: null, currentActivity: null }),
      }));
    });

    const alerts = renderer.root.findAllByProps({ role: "alert" });
    expect(alerts).toHaveLength(1);
    expect(textContent(alerts[0])).toBe("Nova response failed");

    const failedHistory = await render(response({
      announceLifecycle: true,
      model: model({ status: "failed", activeBlock: null, currentActivity: null }),
    }));
    expect(failedHistory.root.findAllByProps({ role: "alert" })).toHaveLength(0);
  });

  it("shows elapsed and completed timing in the same status row", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-23T12:00:18Z"));
    const renderer = await render(response({
      startedAt: "2026-08-23T12:00:00Z",
      model: model({ status: "working" }),
    }));
    expect(textContent(renderer.root)).toContain("Nova · Using tools18s");
    expect(renderer.root.findByType("time").props["aria-hidden"]).toBe(true);

    await act(async () => {
      renderer.update(response({
        startedAt: "2026-08-23T12:00:00Z",
        durationMs: 24_000,
        model: model({ status: "complete", activeBlock: null, currentActivity: null }),
      }));
    });
    expect(textContent(renderer.root)).toContain("Nova · Completed in 24s");
    vi.useRealTimers();
  });

  it("rounds a nonzero sub-second completed duration up instead of showing 0s", async () => {
    const renderer = await render(response({
      durationMs: 200,
      model: model({ status: "complete", activeBlock: null, currentActivity: null }),
    }));

    expect(textContent(renderer.root)).toContain("Nova · Completed in 1s");
    expect(textContent(renderer.root)).not.toContain("Completed in 0s");
  });

  it("moves a short process preamble into the live detail and restores it when settled", async () => {
    const preamble = "Let me look at the attached reference first.";
    const renderer = await render(response({
      model: model({
        status: "answering",
        committedText: preamble,
        currentActivity: null,
        activity: [],
      }),
      proseContent: <p data-prose={true}>{preamble}</p>,
    }));
    expect(renderer.root.findByProps({ "data-turn-current-activity": true }).children.join("")).toBe(preamble);
    expect(renderer.root.findAllByProps({ "data-prose": true })).toHaveLength(0);

    await act(async () => {
      renderer.update(response({
        model: model({
          status: "complete",
          committedText: preamble,
          activeBlock: null,
          currentActivity: null,
          activity: [],
        }),
        proseContent: <p data-prose={true}>{preamble}</p>,
      }));
    });
    expect(renderer.root.findAllByProps({ "data-prose": true })).toHaveLength(1);
  });

  it.each([
    "I'll review the code. The bug is in the retry path.",
    "Let me inspect the logs! The timeout is upstream.",
    "I'll check the request? The response is malformed.",
  ])("never hides substantive multi-sentence prose as transient activity: %s", async (prose) => {
    const renderer = await render(response({
      model: model({
        status: "answering",
        committedText: prose,
        currentActivity: null,
        activity: [],
      }),
      proseContent: <p data-prose={true}>{prose}</p>,
    }));

    expect(renderer.root.findAllByProps({ "data-turn-current-activity": true })).toHaveLength(0);
    expect(renderer.root.findAllByProps({ "data-prose": true })).toHaveLength(1);
  });

  it("renders one current activity line before prose, results, state, supplementary content, and disclosure", async () => {
    const renderer = await render(
      response({
        model: model({
          results: [
            {
              id: "tests",
              label: "Focused tests",
              state: "running",
              source: "verified-event",
            },
          ],
        }),
        supplementaryContent: <aside data-supplementary={true}>Supplementary</aside>,
        activityDetails: <div>Activity detail</div>,
      }),
    );

    expect(renderer.root.findAllByProps({ "data-turn-current-activity": true })).toHaveLength(1);
    expect(
      renderer.root.findByProps({ "data-turn-current-activity": true }).children.join(""),
    ).toBe("Running focused tests…");

    const root = renderer.toJSON();
    const directChildren = root.children.filter((child) => typeof child !== "string");
    expect(
      directChildren.map(
        (child) =>
          child.props.className ??
          (child.props["data-supplementary"] ? "supplementary" : undefined),
      ),
    ).toEqual([
      "streaming-turn-current",
      "streaming-turn-prose",
      "streaming-turn-results",
      "supplementary",
      "ui-disclosure streaming-turn-activity",
    ]);
  });

  it("renders ordered rich prose once before Results instead of the raw fallback source", async () => {
    const rawSource = [
      "Opening prose",
      '<coven:github kind="issue" repo="OpenCoven/coven-cave" number="42" />',
      "Middle prose",
      "```coven-spec",
      "raw-spec-source-should-not-render",
      "```",
      "Closing prose",
    ].join("\n");
    const orderedProse = [
      <ProgressiveMarkdownBlock key="opening" text="Opening prose" />,
      <div key="github" className="my-2" data-ordered-step="github-card">
        GitHub card
      </div>,
      <ProgressiveMarkdownBlock key="middle" text="Middle prose" />,
      <div key="spec" className="my-2" data-ordered-step="spec-card">
        Spec card
      </div>,
      <ProgressiveMarkdownBlock key="closing" text="Closing prose" />,
    ];
    const settledModel = model({
      status: "complete",
      committedBlocks: [{
        id: "t:raw",
        kind: "markdown",
        source: rawSource,
        renderMode: "markdown",
      }],
      activeBlock: null,
      committedText: rawSource,
      results: [{
        id: "tests",
        label: "Focused tests",
        state: "passed",
        source: "verified-event",
      }],
    });
    const renderer = await render(
      <MessageBubble
        role="assistant"
        content={rawSource}
        assistantBody={
          <StreamingTurnResponse
            turnId="t"
            familiarName="Nova"
            model={settledModel}
            density="full"
            proseContent={orderedProse}
          />
        }
      />,
    );
    await flushMarkdown();

    expect(renderer.root.findAllByType(StreamingMarkdownBlocks)).toHaveLength(0);
    const serialized = JSON.stringify(renderer.toJSON());
    const orderedTokens = [
      "Opening prose",
      "GitHub card",
      "Middle prose",
      "Spec card",
      "Closing prose",
    ];
    for (const token of orderedTokens) {
      expect(serialized.split(token)).toHaveLength(2);
    }
    for (let index = 1; index < orderedTokens.length; index += 1) {
      expect(serialized.indexOf(orderedTokens[index - 1])).toBeLessThan(
        serialized.indexOf(orderedTokens[index]),
      );
    }
    expect(serialized).not.toContain("raw-spec-source-should-not-render");
    expect(serialized.indexOf("Closing prose")).toBeLessThan(
      serialized.indexOf("streaming-turn-results"),
    );
  });

  it("keeps settled Quick Chat text, cards, and actions ordered before Results", async () => {
    const renderer = await render(
      <QuickChatThread
        familiar={null}
        messages={[
          {
            id: "quick-rich",
            role: "assistant",
            lifecycle: "complete",
            text: [
              "Opening prose",
              '<coven:github kind="issue" repo="OpenCoven/coven-cave" number="42" />',
              "Middle prose",
              '<coven:github-action kind="comment" repo="OpenCoven/coven-cave" number="42" body="Looks good" />',
              "Closing prose",
              '<coven:result id="tests" state="passed" label="Focused tests" />',
            ].join("\n"),
          },
        ]}
      />,
    );
    await flushMarkdown();

    expect(renderer.root.findAllByType(StreamingMarkdownBlocks)).toHaveLength(0);
    expect(renderer.root.findAllByProps({ "data-quick-github-card": true })).toHaveLength(1);
    expect(renderer.root.findAllByProps({ "data-quick-github-action": true })).toHaveLength(1);
    const serialized = JSON.stringify(renderer.toJSON());
    const orderedTokens = [
      "Opening prose",
      "GitHub card",
      "Middle prose",
      "GitHub action",
      "Closing prose",
    ];
    for (const token of orderedTokens) {
      expect(serialized.split(token)).toHaveLength(2);
    }
    for (let index = 1; index < orderedTokens.length; index += 1) {
      expect(serialized.indexOf(orderedTokens[index - 1])).toBeLessThan(
        serialized.indexOf(orderedTokens[index]),
      );
    }
    expect(serialized).not.toContain("coven:github");
    expect(serialized).not.toContain("coven:result");
    expect(serialized.indexOf("Closing prose")).toBeLessThan(
      serialized.indexOf("streaming-turn-results"),
    );
  });

  it("shows a settled coven:ui block in Quick Chat as readable lines, and copies them (#6060)", async () => {
    const text = [
      "Here is the status.",
      "",
      "```coven:ui",
      '<Card title="Service status"><Badge tone="success">4 healthy</Badge><Button prefill="Restart exports">Restart</Button></Card>',
      "```",
      "",
      "Closing prose",
    ].join("\n");
    const renderer = await render(
      <QuickChatThread
        familiar={null}
        messages={[{ id: "quick-ui", role: "assistant", lifecycle: "complete", text }]}
      />,
    );
    await flushMarkdown();

    const readable = renderer.root.findAllByProps({ "data-ui-block-readable": "" });
    expect(readable).toHaveLength(1);
    expect(readable[0].findAllByType("p").map((line) => line.children.join(""))).toEqual([
      "Service status",
      "4 healthy",
      "[Restart]",
    ]);
    expect(readable[0].findAll((node) => node.type === "button")).toHaveLength(0);
    const serialized = JSON.stringify(renderer.toJSON());
    expect(serialized).not.toContain("coven:ui");
    expect(serialized).not.toContain("<Card");
    expect(serialized.indexOf("Here is the status.")).toBeLessThan(serialized.indexOf("Service status"));
    expect(serialized.indexOf("[Restart]")).toBeLessThan(serialized.indexOf("Closing prose"));

    await act(async () => buttons(renderer, "Copy completed response")[0]!.props.onClick());
    expect(clipboard.copyText).toHaveBeenCalledWith(
      "Here is the status.\n\nService status\n4 healthy\n[Restart]\n\nClosing prose",
    );
  });

  it("gives Quick Chat exactly one live region across failed history and a new stream", async () => {
    const renderer = await render(
      <QuickChatThread
        familiar={null}
        messages={[
          {
            id: "quick-cancelled",
            role: "assistant",
            lifecycle: "cancelled",
            text: "Earlier stopped response",
            responseMetadata: routineResponseMetadata(),
          },
          {
            id: "quick-failed",
            role: "assistant",
            lifecycle: "failed",
            text: "Earlier failed response",
            error: "Generation failed.",
            responseMetadata: routineResponseMetadata(),
          },
          {
            id: "quick-empty",
            role: "assistant",
            lifecycle: "complete",
            text: "",
            responseMetadata: routineResponseMetadata(),
          },
          {
            id: "quick-current",
            role: "assistant",
            lifecycle: "streaming",
            pending: true,
            text: "",
            responseMetadata: routineResponseMetadata({
              requestedControls: { reasoning: "high" },
              forwardedControls: { reasoning: "high" },
              appliedControls: {},
            }),
          },
        ]}
        onStop={vi.fn()}
      />,
    );

    const liveRegions = renderer.root.findAll(
      (node) =>
        node.props.role === "status" ||
        node.props.role === "alert" ||
        node.props["aria-live"] !== undefined,
    );
    expect(liveRegions).toHaveLength(1);
    expect(liveRegions[0].props.className).toBe("streaming-turn-current__phase");
    expect(textContent(renderer.root)).toContain("Unknown familiar · Stopped");
    expect(textContent(renderer.root)).toContain("Unknown familiar · Failed");
    expect(textContent(renderer.root)).toContain("No response.");
    expect(
      renderer.root.findAll(
        (node) => node.type === "div" && node.props["data-turn-run-details"] === true,
      ),
    ).toHaveLength(4);
  });

  it("keeps lifecycle announcements on a streaming familiar reply when a local help note follows", async () => {
    const renderer = await render(
      <QuickChatThread
        familiar={{ id: "nova", display_name: "Nova", role: "generalist" }}
        messages={[
          {
            id: "quick-streaming-familiar",
            role: "assistant",
            lifecycle: "streaming",
            pending: true,
            text: "Working on the answer",
          },
          {
            id: "quick-local-help",
            role: "assistant",
            local: true,
            text: "/help\nUse /clear to clear this quick chat.",
          },
        ]}
        onStop={vi.fn()}
      />,
    );
    await flushMarkdown();

    const responses = renderer.root.findAllByType(StreamingTurnResponse);
    expect(
      responses.map((response) => ({
        turnId: response.props.turnId,
        announceLifecycle: response.props.announceLifecycle,
      })),
    ).toEqual([
      { turnId: "quick-streaming-familiar", announceLifecycle: true },
      { turnId: "quick-local-help", announceLifecycle: false },
    ]);
    const liveRegions = renderer.root.findAll(
      (node) =>
        node.props.role === "status" ||
        node.props.role === "alert" ||
        node.props["aria-live"] !== undefined,
    );
    expect(liveRegions).toHaveLength(1);
    expect(liveRegions[0].props.className).toBe("streaming-turn-current__phase");
    expect(textContent(renderer.root)).not.toContain("Nova completed response");
  });

  it("announces only the latest completed Quick reply without making prose live", async () => {
    const renderer = await render(
      <QuickChatThread
        familiar={{ id: "nova", display_name: "Nova", role: "generalist" }}
        messages={[
          {
            id: "quick-history",
            role: "assistant",
            lifecycle: "complete",
            text: "Earlier completed prose",
          },
          {
            id: "quick-latest",
            role: "assistant",
            lifecycle: "complete",
            text: "Latest completed prose",
          },
        ]}
      />,
    );
    await flushMarkdown();

    const liveRegions = renderer.root.findAll(
      (node) =>
        node.props.role === "status" ||
        node.props.role === "alert" ||
        node.props["aria-live"] !== undefined,
    );
    expect(liveRegions).toHaveLength(1);
    expect(textContent(liveRegions[0])).toBe("Nova completed response");
    expect(liveRegions[0].props["aria-live"]).toBe("polite");
    expect(textContent(renderer.root).match(/Nova completed response/g)).toHaveLength(1);
    expect(
      renderer.root.findAll(
        (node) =>
          node.props.className === "streaming-turn-prose" &&
          (node.props.role !== undefined || node.props["aria-live"] !== undefined),
      ),
    ).toHaveLength(0);
  });

  it("replaces the live phase status with one completion announcement", async () => {
    const renderer = await render(response({
      familiarName: "Nova",
      announceLifecycle: true,
      model: model({ status: "answering" }),
    }));
    expect(
      renderer.root.findAll((node) => node.props.role === "status"),
    ).toHaveLength(1);
    expect(textContent(renderer.root)).not.toContain("completed response");

    await act(async () => {
      renderer.update(response({
        familiarName: "Nova",
        announceLifecycle: true,
        model: model({
          status: "complete",
          activeBlock: null,
          currentActivity: null,
        }),
      }));
    });

    const statuses = renderer.root.findAll((node) => node.props.role === "status");
    expect(statuses).toHaveLength(1);
    expect(textContent(statuses[0])).toBe("Nova completed response");
    expect(textContent(renderer.root).match(/Nova completed response/g)).toHaveLength(1);
    expect(
      renderer.root.findAll(
        (node) =>
          node.props.className === "streaming-turn-prose" &&
          node.props["aria-live"] !== undefined,
      ),
    ).toHaveLength(0);
  });

  it("shows No response and Retry when routine metadata accompanies an otherwise empty Quick reply", async () => {
    const renderer = await render(
      <QuickChatThread
        familiar={null}
        messages={[
          {
            id: "quick-empty-with-metadata",
            role: "assistant",
            lifecycle: "complete",
            text: "",
            responseMetadata: routineResponseMetadata({
              requestedModel: "anthropic/claude-sonnet-4-6",
              desiredModel: "anthropic/claude-sonnet-4-6",
              confirmedModel: undefined,
              modelApplicationState: "pending",
              modelApplicationReason: "The runtime did not confirm the selected model.",
              requestedControls: { reasoning: "medium" },
              forwardedControls: { reasoning: "medium" },
              appliedControls: {},
            }),
          },
        ]}
        onRegenerate={vi.fn()}
      />,
    );

    expect(renderer.root.findAllByType(StreamingTurnResponse)).toHaveLength(0);
    expect(textContent(renderer.root)).toContain("No response.");
    expect(textContent(renderer.root)).toContain("Retry");
    // #6039: one Model row carries the selection and its state; the pending reason sentence no longer restates it.
    expect(textContent(renderer.root)).toContain("anthropic/claude-sonnet-4-6 · not confirmed by the runtime");
    expect(
      renderer.root.findAll(
        (node) => node.type === "div" && node.props["data-turn-run-details"] === true,
      ),
    ).toHaveLength(1);
  });

  it("mounts streamed Quick Chat prose straight into the markdown node that keeps the selection", async () => {
    // #5840: without the assistant response context, a newly committed Quick
    // Chat block first painted its raw source in a throwaway fallback span and
    // swapped it for the rendered markdown once mdToHtml landed, dropping any
    // selection inside it. Main Chat's MessageBubble supplies this context, so
    // its blocks only ever show text in the node that stays.
    const streamingMessage = (text: string) => ({
      id: "quick-selection",
      role: "assistant" as const,
      lifecycle: "streaming" as const,
      pending: true,
      text,
    });
    const settledText = "Settled paragraph keeps its selection.";
    const settledBlockId = partitionStreamingMarkdown(`${settledText}\n\nLive`, {
      turnId: "quick-selection",
      settled: false,
    }).committedBlocks[0]?.id;
    expect(settledBlockId).toBeTruthy();

    markdownRenderer.blocked = true;
    const pendingRender = await render(
      <QuickChatThread familiar={null} messages={[streamingMessage(`${settledText}\n\nLive`)]} />,
    );
    const unrendered = pendingRender.root.findByProps({ "data-stream-block-id": settledBlockId });
    expect(textContent(unrendered)).not.toContain(settledText);
    expect(textContent(unrendered)).toContain("Rendering response");
    await act(async () => pendingRender.unmount());

    markdownRenderer.blocked = false;
    const renderer = await render(
      <QuickChatThread familiar={null} messages={[streamingMessage(`${settledText}\n\nLive`)]} />,
    );
    await flushMarkdown();
    const markdownNode = () =>
      renderer.root
        .findByProps({ "data-stream-block-id": settledBlockId })
        .find((node) => node.props.dangerouslySetInnerHTML !== undefined);
    const before = markdownNode();
    expect(before.props.dangerouslySetInnerHTML.__html).toContain(settledText);

    await act(async () => {
      renderer.update(
        <QuickChatThread
          familiar={null}
          messages={[streamingMessage(`${settledText}\n\nLive text grows`)]}
        />,
      );
    });
    await flushMarkdown();

    expect(markdownNode()).toBe(before);
    expect(responseDecorator.decorate).toHaveBeenCalled();
    // The presentation buffer keeps revealing the new tokens on timers; stop
    // it and drain in-flight renders so none land in a later test.
    await act(async () => renderer.unmount());
    await flushMarkdown();
  });

  it("renders a settled bare GitHub URL only as a card without duplicate URL prose", async () => {
    const url = "https://github.com/OpenCoven/coven-cave/issues/42";
    const renderer = await render(
      <QuickChatThread
        familiar={null}
        messages={[
          {
            id: "quick-bare-url",
            role: "assistant",
            lifecycle: "complete",
            text: url,
          },
        ]}
      />,
    );
    await flushMarkdown();

    expect(renderer.root.findAllByProps({ "data-quick-github-card": true })).toHaveLength(1);
    expect(renderer.root.findAllByType(StreamingMarkdownBlocks)).toHaveLength(0);
    expect(JSON.stringify(renderer.toJSON())).not.toContain(url);
  });

  it("keeps StreamingMarkdownBlocks when no ordered prose override is supplied", async () => {
    const renderer = await render(
      response({ model: model({ status: "complete", activeBlock: null }) }),
    );

    expect(renderer.root.findAllByType(StreamingMarkdownBlocks)).toHaveLength(1);
  });

  it("lets assistantBody replace only prose while preserving MessageBubble sources and actions", async () => {
    const content = "Original **answer** for copy and reader";
    const onRegenerate = vi.fn();
    const renderer = await render(
      <MessageBubble
        role="assistant"
        content={content}
        assistantBody={<section data-assistant-body={true}>Projected assistant body</section>}
        onRegenerate={onRegenerate}
      />,
    );
    const body = renderer.root.find(
      (node) => node.props.className === "cave-response-body",
    );
    expect(body.findAllByProps({ "data-assistant-body": true })).toHaveLength(1);
    expect(textContent(body)).toBe("Projected assistant body");

    const actions = renderer.root.findByProps({
      role: "group",
      "aria-label": "Response actions",
    });
    expect(actions.findAll((node) => node.type === "button" && node.props["aria-label"] === "Retry response")).toHaveLength(1);
    expect(actions.findAll((node) => node.type === "button" && node.props["aria-expanded"] === true)).toHaveLength(1);
    expect(
      actions.findAll(
        (node) =>
          node.type === "button" && node.props["aria-label"] === "More response actions",
      ),
    ).toHaveLength(1);
    const copyButton = actions
      .findAllByType("button")
      .find((button) => textContent(button) === "Copy");
    expect(copyButton).toBeTruthy();
    await act(async () => {
      await copyButton!.props.onClick();
    });
    expect(clipboard.copyText).toHaveBeenCalledWith(content);

    const overflow = renderer.root.findByType(OverflowMenu);
    const openReader = Children.toArray(overflow.props.children).find(
      (child) => isValidElement(child) && child.props.children === "Open reader",
    );
    expect(openReader).toBeTruthy();
    await act(async () => {
      openReader!.props.onSelect();
    });
    expect(renderer.root.findByProps({ "data-message-reader": true }).props).toMatchObject({
      "data-reader-text": content,
    });

    const segmented = await render(
      <MessageBubble
        role="assistant"
        content="Segment prose"
        segments={[
          { kind: "text", text: "Segment prose" },
          {
            kind: "block",
            key: "settled-action",
            node: <aside data-segment-block={true}>Settled action</aside>,
          },
        ]}
      />,
    );
    await flushMarkdown();
    const segmentedBody = segmented.root.find(
      (node) => node.props.className === "cave-response-body",
    );
    expect(renderedMarkdown(segmentedBody)).toContain("Segment prose");
    expect(segmentedBody.findAllByProps({ "data-segment-block": true })).toHaveLength(1);

    const legacy = await render(
      <MessageBubble role="assistant" content="Legacy Markdown body" />,
    );
    await flushMarkdown();
    const legacyBody = legacy.root.find(
      (node) => node.props.className === "cave-response-body",
    );
    expect(renderedMarkdown(legacyBody)).toContain("Legacy Markdown body");
  });

  it("keeps the shared response for settled card-only turns instead of showing Response interrupted", async () => {
    const renderer = await render(chatSurfaceResponse({
      proseContent: <div data-shared-card={true}>GitHub card only</div>,
      guard: { hasRichBlocks: true },
    }));

    expect(renderer.root.findAllByType(StreamingTurnResponse)).toHaveLength(1);
    expect(renderer.root.findAllByProps({ "data-shared-card": true })).toHaveLength(1);
    expect(JSON.stringify(renderer.toJSON())).not.toContain("Response interrupted");
  });

  it("keeps the shared response for settled result-only turns instead of showing Response interrupted", async () => {
    const renderer = await render(chatSurfaceResponse({
      model: model({
        status: "complete",
        activeBlock: null,
        committedText: "",
        emptySuccessful: true,
        results: [{
          id: "tests",
          label: "Focused tests",
          state: "passed",
          source: "verified-event",
        }],
      }),
      guard: { resultCount: 1 },
    }));

    expect(renderer.root.findAllByType(StreamingTurnResponse)).toHaveLength(1);
    expect(renderer.root.findAllByProps({ "data-turn-results": true })).toHaveLength(1);
    expect(textContent(renderer.root)).toContain("Focused tests");
    expect(JSON.stringify(renderer.toJSON())).not.toContain("Response interrupted");
  });

  it("keeps the shared response for settled attachment-only turns instead of showing Response interrupted", async () => {
    const renderer = await render(chatSurfaceResponse({
      supplementaryContent: <div data-attachment-output={true}>Attachment list</div>,
      guard: { attachmentCount: 1 },
    }));

    expect(renderer.root.findAllByType(StreamingTurnResponse)).toHaveLength(1);
    expect(renderer.root.findAllByProps({ "data-attachment-output": true })).toHaveLength(1);
    expect(JSON.stringify(renderer.toJSON())).not.toContain("Response interrupted");
  });

  it("keeps the shared response for restored durable attention-only turns instead of showing Response interrupted", async () => {
    const renderer = await render(chatSurfaceResponse({
      responseMetadata: routineResponseMetadata({
        attentionRequest: {
          sessionId: "session-1",
          turnId: "turn-1",
          requestedAt: "2026-08-17T13:00:00.000Z",
          reason: "approval",
        },
      }),
      supplementaryContent: <div data-durable-attention={true}>Awaiting approval</div>,
    }));

    expect(renderer.root.findAllByType(StreamingTurnResponse)).toHaveLength(1);
    expect(renderer.root.findAllByProps({ "data-durable-attention": true })).toHaveLength(1);
    expect(JSON.stringify(renderer.toJSON())).not.toContain("Response interrupted");
  });

  it("preserves the explicit empty-success fallback for truly empty completed turns with routine response metadata", async () => {
    const renderer = await render(chatSurfaceResponse({
      responseMetadata: routineResponseMetadata(),
      supplementaryContent: <div data-routine-metadata={true}>Effective model: sonnet-4-6</div>,
    }));

    expect(renderer.root.findAllByType(StreamingTurnResponse)).toHaveLength(0);
    expect(renderer.root.findAllByProps({ "data-routine-metadata": true })).toHaveLength(1);
    expect(textContent(renderer.root)).toContain("Response interrupted");
  });

  it("preserves the explicit empty-success fallback for truly empty settled turns", async () => {
    const renderer = await render(chatSurfaceResponse());

    expect(renderer.root.findAllByType(StreamingTurnResponse)).toHaveLength(0);
    expect(textContent(renderer.root)).toContain("Response interrupted");
  });

  it("inherits assistant Markdown URL, citation, and response-decoration integrations", async () => {
    const onOpenUrl = vi.fn();
    const content = [
      "Read [the guide](https://example.com/guide), then [DONE][^source].",
      "",
      '[^source]: https://example.com/source "Source title" — Preview excerpt',
    ].join("\n");
    const renderer = await render(
      <div>
        <div data-render-case="fallback">
          <MessageBubble role="assistant" content={content} pending onOpenUrl={onOpenUrl} />
        </div>
        <div data-render-case="assistant-body">
          <MessageBubble
            role="assistant"
            content={content}
            pending
            onOpenUrl={onOpenUrl}
            assistantBody={<ProgressiveMarkdownBlock text={content} pending />}
          />
        </div>
      </div>,
    );
    await flushMarkdown();

    const fallback = renderer.root.findByProps({ "data-render-case": "fallback" });
    const assistantBody = renderer.root.findByProps({ "data-render-case": "assistant-body" });
    expect(renderedMarkdown(assistantBody)).toBe(renderedMarkdown(fallback));
    expect(renderedMarkdown(assistantBody)).toContain('aria-label="Status: done"');
    expect(renderedMarkdown(assistantBody)).not.toContain("[^source]");
    expect(renderedMarkdown(assistantBody)).not.toContain("https://example.com/source");
    expect(JSON.stringify(markdownRenderer.renderAsync.mock.calls)).toContain("#cite-1");

    const citation = assistantBody.findByProps({ "data-inline-citations": 1 });
    expect(citation.props).toMatchObject({
      "data-citation-title": "Source title",
      "data-citation-url": "https://example.com/source",
    });

    const inheritedOpenUrl = markdownDomWiring.calls
      .map(([, handler]) => handler)
      .find((handler) => handler === onOpenUrl);
    expect(inheritedOpenUrl).toBe(onOpenUrl);
    inheritedOpenUrl!("https://example.com/guide");
    expect(onOpenUrl).toHaveBeenCalledWith("https://example.com/guide");
  });

  it("omits settled citation-only blocks while keeping citation previews on the prose block", async () => {
    const content = [
      "Read [the guide](https://example.com/guide), then [DONE][^source].",
      "",
      '[^source]: https://example.com/source "Source title" — Preview excerpt',
    ].join("\n");
    const partition = partitionStreamingMarkdown(content, { turnId: "t", settled: true });
    const citationOnlyBlockId = partition.committedBlocks.at(-1)?.id;

    expect(partition.committedBlocks).toHaveLength(2);
    expect(citationOnlyBlockId).toBeTruthy();

    const renderer = await render(
      <MessageBubble
        role="assistant"
        content={content}
        assistantBody={
          <StreamingMarkdownBlocks
            committedBlocks={partition.committedBlocks}
            activeBlock={partition.activeBlock}
            live={false}
          />
        }
      />,
    );
    await flushMarkdown();

    expect(textContent(renderer.root)).not.toContain("Rendering response");
    expect(renderedMarkdown(renderer.root)).toContain('aria-label="Status: done"');
    expect(renderedMarkdown(renderer.root)).not.toContain("[^source]");
    expect(renderedMarkdown(renderer.root)).not.toContain("https://example.com/source");
    expect(renderer.root.findAllByProps({ "data-inline-citations": 1 })).toHaveLength(1);
    expect(renderer.root.findByProps({ "data-inline-citations": 1 }).props).toMatchObject({
      "data-citation-title": "Source title",
      "data-citation-url": "https://example.com/source",
    });

    const citationOnlyBlock = renderer.root.findByProps({
      "data-stream-block-id": citationOnlyBlockId,
    });
    expect(renderedMarkdown(citationOnlyBlock)).toBe("");
    expect(textContent(citationOnlyBlock)).toBe("");
  });

  it("lets explicit ProgressiveMarkdownBlock props override assistant context", async () => {
    const inheritedOpenUrl = vi.fn();
    const explicitOpenUrl = vi.fn();
    const renderer = await render(
      <MessageBubble
        role="assistant"
        content={'Context[^source]\n\n[^source]: https://example.com/source "Context source"'}
        onOpenUrl={inheritedOpenUrl}
        assistantBody={
          <ProgressiveMarkdownBlock
            text="Explicit [DONE]"
            onOpenUrl={explicitOpenUrl}
            citations={[]}
            decorateResponse={false}
          />
        }
      />,
    );
    await flushMarkdown();

    expect(renderedMarkdown(renderer.root)).toContain("[DONE]");
    expect(renderedMarkdown(renderer.root)).not.toContain("Status: done");
    expect(renderer.root.findAllByProps({ "data-inline-citations": 0 })).toHaveLength(1);
    const handler = markdownDomWiring.calls
      .map(([, candidate]) => candidate)
      .find((candidate) => candidate === explicitOpenUrl);
    expect(handler).toBe(explicitOpenUrl);
    expect(responseDecorator.decorate).not.toHaveBeenCalled();
  });
});


it("keeps an ordered transcript visible during a transient preamble", async () => {
  const tree = await render(response({
    model: model({ committedText: "I'll check.", currentActivity: null, activity: [] }),
    transcriptContent: <div data-ordered-transcript>Summary, tool and answer</div>,
    reasoningContent: <div data-legacy-summary>Legacy summary</div>,
  }));
  expect(tree.root.findAll((node) => node.props["data-ordered-transcript"] !== undefined)).toHaveLength(1);
  expect(tree.root.findAll((node) => node.props["data-legacy-summary"] !== undefined)).toHaveLength(0);
  await act(async () => tree.unmount());
});
