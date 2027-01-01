import { createElement, useRef, useState } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Turn } from "@/lib/chat-turn-state";
import { useChatMentions, type UseChatMentionsParams } from "./use-chat-mentions";

const enhance = vi.hoisted(() => vi.fn());
vi.mock("@/lib/use-prompt-enhance", () => ({ usePromptEnhance: enhance }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let projects: Record<string, string[] | "down">;
let familiarId = "";
let started = 0;
let draft = "";
let chat: ReturnType<typeof useChatMentions>;
let type: (text: string, caret?: number) => void;
let renderer: ReactTestRenderer | null = null;

function Probe(over: Partial<UseChatMentionsParams>) {
  const [input, setInput] = useState("");
  const [composerCaret, setComposerCaret] = useState(0);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  draft = input;
  type = (text, caret = text.length) => { setInput(text); setComposerCaret(caret); };
  chat = useChatMentions({
    familiarId, session: null, projectRoot: "/work/cave", activeProjectRoot: "/work/cave", selectedProjectName: "Cave",
    input, setInput, composerCaret, setComposerCaret, inputRef, attachments: [], turns: [], modelState: null,
    composerModelValue: "", linkedContext: null, busy: false, ...over,
  });
  return createElement("textarea", { ref: inputRef });
}
const box = { get value() { return draft; }, focus: vi.fn(), setSelectionRange: vi.fn() };
const show = (over: Partial<UseChatMentionsParams> = {}) => act(async () => {
  const shown = createElement(Probe, over);
  if (renderer) renderer.update(shown);
  else renderer = create(shown, { createNodeMock: () => box });
});
const write = (text: string, caret?: number) => act(async () => type(text, caret));
const pick = (path: string) => act(async () => chat.selectMention(path));
const close = () => act(async () => { renderer?.unmount(); renderer = null; });

beforeEach(() => {
  // A project's file list is remembered per familiar, so each test has its own.
  familiarId = `nova-${started += 1}`;
  projects = { "/work/cave": ["src/chat.ts", "docs/plan.md", "README.md"], "/work/site": ["README.md"] };
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("requestAnimationFrame", (done: FrameRequestCallback) => { done(0); return 0; });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const files = projects[new URL(url, "http://cave").searchParams.get("root") ?? ""];
    return files === "down" ? Response.json({ ok: false }, { status: 500 }) : Response.json({ ok: true, repo: true, files });
  }));
});
afterEach(async () => {
  await close();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

test("typing @ in the middle of a message offers files, and picking one replaces only what was typed", async () => {
  await show();
  await write("Read @pla then stop", 9);
  expect(chat.mentionMatches).toEqual(["docs/plan.md"]);
  expect(chat.mentionAriaOverrides["aria-expanded"]).toBe(true);
  await pick("docs/plan.md");
  expect(draft).toBe("Read @docs/plan.md  then stop");
  expect(chat.mentionedFiles).toEqual(["docs/plan.md"]);
  expect(chat.mentionOpen).toBe(false);
  expect(box.setSelectionRange).toHaveBeenCalledWith(19, 19);
});

test("the same file is attached once, ten files at most, and none without a project", async () => {
  projects["/work/cave"] = Array.from({ length: 12 }, (_, at) => `f${at}.ts`);
  await show();
  for (const path of ["f0.ts", ...projects["/work/cave"]]) {
    await write(`${draft}@`);
    await pick(path);
  }
  expect(chat.mentionedFiles).toEqual(projects["/work/cave"].slice(0, 10));
  await show({ activeProjectRoot: "" });
  await write("@");
  expect(chat.mentionOpen).toBe(false);
});

test("changing project keeps the files it also has and names the ones it lacks", async () => {
  await show();
  await write("@");
  await pick("docs/plan.md");
  await write(`${draft}@`);
  await pick("README.md");
  await show({ activeProjectRoot: "/work/site", selectedProjectName: "Site" });
  expect(chat).toMatchObject({ mentionedFiles: ["README.md"], mentionsPending: false });
  expect(chat.mentionNotice).toBe("docs/plan.md isn’t in Site, so it will be sent as plain text.");
  act(() => chat.clearDraftNotices());
  expect(chat.mentionNotice).toBeNull();
});

test("files that cannot be checked are not attached, and the message says how to add them again", async () => {
  projects["/work/site"] = "down";
  await show();
  await write("@");
  await pick("docs/plan.md");
  await write(`${draft}@`);
  await pick("README.md");
  await show({ activeProjectRoot: "/work/site", selectedProjectName: "Site" });
  expect(chat.mentionedFiles).toEqual([]);
  expect(chat.mentionNotice).toBe("Couldn’t check docs/plan.md and README.md in Site, so they will be sent as plain text. Pick them again with @ to attach them.");
});

test("a file already taken out of the message goes without a notice", async () => {
  await show();
  await write("@");
  await pick("docs/plan.md");
  await write("Never mind");
  await show({ activeProjectRoot: "/work/site", selectedProjectName: "Site" });
  expect(chat).toMatchObject({ mentionedFiles: [], mentionNotice: null });
});

test("only files the project has become links in the conversation", async () => {
  await show();
  expect(chat.fileLinkResolver({ path: "src/chat.ts", line: 4 })).toBe(true);
  expect(chat.fileLinkResolver({ path: "src/gone.ts" })).toBe(false);
  await show({ projectRoot: undefined });
  expect(chat.fileLinkResolver({ path: "src/chat.ts" })).toBe(false);
});

test("one chat opens a clicked file, unsafe or taken clicks are left alone, and a closed chat stops listening", async () => {
  await show();
  const click = (detail: unknown, taken = false) => {
    const event = new CustomEvent("cave:open-chat-file", { detail, cancelable: true });
    if (taken) event.preventDefault();
    act(() => { window.dispatchEvent(event); });
    return event.defaultPrevented;
  };
  expect(click({ path: "../secret" })).toBe(false);
  expect(click({})).toBe(false);
  click({ path: "README.md" }, true);
  expect(chat.documentTarget).toBeNull();
  expect(click({ path: "src/chat.ts", line: 4, view: "changes" })).toBe(true);
  expect(chat.documentTarget).toEqual({ path: "src/chat.ts", absPath: "/work/cave/src/chat.ts", root: "/work/cave", line: 4, view: "changes" });
  await close();
  expect(click({ path: "README.md" })).toBe(false);
});

test("a rewrite is told the last settled messages and how tools ended, never what they returned", async () => {
  const turn = (id: string, over: Partial<Turn> = {}): Turn => ({ id, role: "user", text: `text ${id}`, createdAt: "2026-12-08T12:00:00Z", ...over });
  await show({
    turns: [
      turn("1"), turn("2"), turn("3", { role: "system" }), turn("4", { error: true }), turn("5"), turn("6"),
      turn("7", { role: "assistant", tools: [{ id: "a", name: "Read", status: "ok", output: "private words" }, { id: "b", name: "Bash", status: "running" }] }),
      turn("8", { pending: true }),
    ],
  });
  const { context } = enhance.mock.lastCall![0];
  expect(context.recentMessages.map((message: Turn) => message.id)).toEqual(["2", "5", "6", "7"]);
  expect(context.recentToolOutcomes).toEqual([{ id: "a", name: "Read", status: "ok" }]);
});
