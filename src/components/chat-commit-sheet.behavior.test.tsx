import type { ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { StagedFile, StagedView } from "@/lib/staged-changes";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import { ChatCommitSheet } from "./chat-commit-sheet";

vi.mock("react-dom", async (original) => ({ ...await original<typeof import("react-dom")>(), createPortal: (children: ReactNode) => children }));
vi.mock("@/components/ui/live-region", () => ({ useAnnouncer: () => ({ announce: () => {} }) }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const file = (path: string, side: "staged" | "unstaged", more: Partial<StagedFile> = {}): StagedFile =>
  ({ path, staged: null, unstaged: null, [side]: "modified", ...more });
const clean: StagedView = {
  repoRoot: "/work/cave", branch: "fix/login", detached: false, onDefaultBranch: false, identity: true, operation: null,
  files: [file("src/app.ts", "staged")], truncated: false, token: "token-1",
};

let repository: StagedView;
let answerWrite: () => Response | Promise<Response>;
const writes: Record<string, unknown>[] = [];
const onClose = vi.fn();
let keydown: ((event: unknown) => void) | undefined;
let projects = 0;
let root: string;
let renderer: ReactTestRenderer;

beforeEach(() => {
  repository = clean;
  answerWrite = () => Response.json({ ok: true, branch: "fix/login", sha: "abc1234", files: [] });
  writes.length = 0;
  onClose.mockClear();
  root = `/work/cave-${++projects}`;
  vi.stubGlobal("document", { body: {}, activeElement: null });
  vi.stubGlobal("window", {
    addEventListener: (name: string, listener: (event: unknown) => void) => { if (name === "keydown") keydown = listener; },
    removeEventListener() {}, dispatchEvent: () => true,
  });
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    if (init.method !== "POST") return Response.json({ ok: true, ...repository });
    writes.push(JSON.parse(String(init.body)));
    return answerWrite();
  });
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.unstubAllGlobals();
});

const show = () => act(async () => {
  renderer = create(<ChatCommitSheet open onClose={onClose} projectRoot={root} familiarId="nova" />, {
    createNodeMock: ({ type }) => (type === "div" ? { focus() {}, contains: () => false, querySelector: () => null, querySelectorAll: () => [] } : null),
  });
});
const shown = () => textContent(renderer.toJSON());
const button = (label: string) =>
  renderer.root.find((node) => node.type === "button" && (node.props["aria-label"] === label || textContent(node) === label));
const press = (label: string) => act(async () => { await button(label).props.onClick(); });
const write = (value: string) => act(() => renderer.root.findByType("textarea").props.onChange({ target: { value } }));
const title = () => textContent(renderer.root.findByType("h2"));

test("a commit needs a staged file and a message, and the sheet says which is missing", async () => {
  repository = { ...clean, files: [file("src/app.ts", "unstaged")] };
  await show();
  expect(shown()).toContain("Stage at least one file to commit.");
  repository = clean;
  await press("Stage src/app.ts");
  expect(writes).toEqual([{ projectRoot: root, familiarId: "nova", action: "stage", paths: ["src/app.ts"] }]);
  expect(shown()).toContain("Write a message to commit.");
  expect(button("Review commit").props.disabled).toBe(true);
  write("Fix login");
  expect(button("Review commit").props.disabled).toBe(false);
});

test("the commit is checked first, and is exactly what was checked", async () => {
  repository = { ...clean, onDefaultBranch: true, files: [file(".env.local", "staged", { unstaged: "modified" }), file("notes.md", "unstaged")] };
  await show();
  write("Fix login");
  await press("Review commit");
  for (const part of ["/work/cave", "fix/login", "default branch", ".env.local", "newer edits that aren't staged", "passwords or keys"]) expect(shown()).toContain(part);
  expect(shown()).not.toContain("notes.md");
  expect(writes).toEqual([]);
  await press("Commit 1 file");
  expect(writes).toEqual([{ projectRoot: root, familiarId: "nova", action: "commit-staged", message: "Fix login", token: "token-1", expectedBranch: "fix/login" }]);
  expect(title()).toBe("Committed");
  expect(shown()).toContain("1 file to fix/login as abc1234");
  await press("Commit more");
  expect(renderer.root.findByType("textarea").props.value).toBe("");
});

test("a commit under way can't be sent twice or closed", async () => {
  let finish!: (response: Response) => void;
  answerWrite = () => new Promise((resolve) => { finish = resolve; });
  await show();
  write("Fix login");
  await press("Review commit");
  const send = button("Commit 1 file").props.onClick;
  act(() => { send(); send(); });
  await press("Close");
  act(() => keydown?.({ key: "Escape", stopImmediatePropagation() {} }));
  expect(onClose).not.toHaveBeenCalled();
  expect(writes).toHaveLength(1);
  await act(async () => { finish(Response.json({ ok: true, branch: "fix/login", sha: null, files: [] })); });
  await press("Done");
  expect(onClose).toHaveBeenCalledOnce();
});

test("when a hook refuses, what it said is shown and the message is kept, even after closing", async () => {
  answerWrite = () => Response.json({ ok: false, error: "A hook stopped this commit.", code: "hook", detail: "lint: 2 problems" }, { status: 409 });
  await show();
  write("Fix login");
  await press("Review commit");
  await press("Commit 1 file");
  expect(title()).toBe("Commit changes");
  expect(textContent(renderer.root.findAllByProps({ role: "alert" }))).toContain("lint: 2 problems");
  act(() => renderer.unmount());
  await show();
  expect(renderer.root.findByType("textarea").props.value).toBe("Fix login");
});

test("what stands in the way of a commit is named, with a way on", async () => {
  const blockers: [Partial<StagedView>, string][] = [
    [{ operation: { name: "rebase", finish: "git rebase --continue", stop: "git rebase --abort" } }, "git rebase --abort"],
    [{ files: [file("it's here.ts", "unstaged", { conflicted: true }), file("b.ts", "staged")] }, "git add -- 'it'\\''s here.ts'"],
    [{ detached: true, branch: null }, "You aren't on a branch"],
    [{ files: [file("../other.ts", "staged", { outside: true })] }, "outside this chat's project folder"],
    [{ identity: false }, "Git doesn't know who is committing."],
  ];
  await show();
  write("Fix login");
  for (const [blocker, said] of blockers) {
    repository = { ...clean, ...blocker };
    await press("Check again");
    expect(shown()).toContain(said);
    expect(button("Review commit").props.disabled).toBe(true);
  }
});

test("Stage all leaves out files that can't be staged from here", async () => {
  repository = { ...clean, files: [file("a.ts", "unstaged"), file("b.ts", "unstaged"), file("vendor/lib/", "unstaged"), file("../c.ts", "unstaged", { outside: true })] };
  await show();
  await press("Stage all");
  expect(writes[0].paths).toEqual(["a.ts", "b.ts"]);
});

test("a list that can be read again drops the failed read, but not what a hook said", async () => {
  const listeners = new Map<string, () => void>();
  vi.stubGlobal("window", { addEventListener: (name: string, listener: () => void) => listeners.set(name, listener), removeEventListener() {}, dispatchEvent: () => true });
  const focus = () => act(async () => { listeners.get("focus")?.(); });
  const read = globalThis.fetch;
  vi.stubGlobal("fetch", async () => { throw new TypeError("offline"); });
  await show();
  expect(shown()).toContain("Cave couldn't read this repository's changes.");
  vi.stubGlobal("fetch", read);
  await focus();
  expect(shown()).toContain("app.ts");
  expect(shown()).not.toContain("Cave couldn't read this repository's changes.");

  answerWrite = () => Response.json({ ok: false, error: "A hook stopped this commit.", code: "hook" }, { status: 409 });
  write("Fix login");
  await press("Review commit");
  await press("Commit 1 file");
  await focus();
  expect(shown()).toContain("A hook stopped this commit.");
});
