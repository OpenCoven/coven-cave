// @ts-nocheck — react-test-renderer has no declarations in this repository.
import { act, create } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchProjects: vi.fn(),
  requestAgentsNewChat: vi.fn(),
}));

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("@/components/ui/modal", () => ({
  Modal: ({ title, children, footerActions }) => (
    <div role="dialog" aria-label={title}>
      {children}
      <footer>{footerActions}</footer>
    </div>
  ),
}));
vi.mock("@/components/ui/select", () => ({
  StandardSelect: ({ label, value, options, onChange, disabled }) => (
    <select aria-label={label} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  ),
}));
vi.mock("@/components/ui/disclosure", () => ({
  Disclosure: ({ summary, preview, children }) => <section aria-label={summary} data-preview={preview}>{children}</section>,
  DisclosureSection: ({ children }) => <div>{children}</div>,
  disclosureCount: (count, noun) => `${count} ${noun}${count === 1 ? "" : "s"}`,
}));
vi.mock("@/lib/use-projects-cache", () => ({ fetchProjectsFromCache: mocks.fetchProjects }));
vi.mock("@/lib/agents-new-chat", async (importOriginal) => ({
  ...(await importOriginal()),
  requestAgentsNewChat: mocks.requestAgentsNewChat,
}));

import { AGENTS_NEW_CHAT_RESULT_EVENT } from "@/lib/agents-new-chat";
import { HandoffSendDialog } from "./handoff-send-dialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MARKDOWN = "# Auth handoff\n\nOwner: Nova\nScope: tokens\n\n## Current state\nDone.\n\n## Next action\nRun the tests.";
const familiars = [
  { id: "nova", display_name: "Nova", role: "Builder" },
  { id: "echo", display_name: "Echo", role: "Reviewer" },
  { id: "sage", display_name: "Sage", role: "Researcher" },
];
const context = {
  sourceSessionId: "s-1",
  sourceFamiliar: { id: "nova", name: "Nova" },
  familiars,
  projectRoot: "/work/cave",
  canSend: true,
};
const projects = [
  { id: "docs", name: "Docs", root: "/work/docs", access: "read" },
  { id: "cave", name: "Cave", root: "/work/cave", access: "write" },
  { id: "secret", name: "Secret", root: "/work/secret" },
];

let renderer;
let store;

beforeEach(() => {
  store = new Map();
  const target = new EventTarget();
  vi.stubGlobal("window", {
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id),
    localStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
    },
  });
  mocks.fetchProjects.mockReset();
  mocks.fetchProjects.mockResolvedValue({ ok: true, projects });
  mocks.requestAgentsNewChat.mockReset();
  mocks.requestAgentsNewChat.mockReturnValue({ ok: true, destination: "workspace" });
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  vi.unstubAllGlobals();
});

async function render(props = {}) {
  const onClose = vi.fn();
  const onSent = vi.fn();
  await act(async () => {
    renderer = create(
      <HandoffSendDialog
        title="Auth handoff"
        markdown={MARKDOWN}
        digest="d1"
        deliveries={[]}
        context={context}
        onClose={onClose}
        onSent={onSent}
        {...props}
      />,
    );
  });
  return { onClose, onSent };
}

const select = (label) => renderer.root.find((node) => node.type === "select" && node.props["aria-label"] === label);
const sendButton = () => renderer.root.findAll((node) => node.type === "button").find((node) => /Send|Starting/.test(text(node)));
const text = (node) => (typeof node === "string" ? node : (node.children ?? []).map(text).join(""));
const message = () => renderer.root.find((node) => node.type === "pre").props.children;

function settle(detail) {
  window.dispatchEvent(Object.assign(new Event(AGENTS_NEW_CHAT_RESULT_EVENT), { detail }));
}

test("offers every other familiar and only projects the chosen one can use", async () => {
  await render();
  const familiarOptions = select("Familiar").findAllByType("option").map((option) => option.props.value);
  expect(familiarOptions).toEqual(["echo", "sage"]);
  expect(mocks.fetchProjects).toHaveBeenCalledWith("echo", { force: true });
  const projectOptions = select("Project").findAllByType("option").map((option) => option.props.value);
  expect(projectOptions).toEqual(["/work/docs", "/work/cave"]);
  // The source chat's project is preselected when the destination can use it.
  expect(select("Project").props.value).toBe("/work/cave");
  expect(text(sendButton())).toBe("Send to Echo");
});

test("the exact message is shown before sending and is what gets sent", async () => {
  const { onSent } = await render();
  const brief = message();
  expect(brief).toMatch(/^You're receiving a handoff from Nova in Coven Cave\.\nHandoff: Auth handoff · Project: Cave/);
  expect(brief).toContain(MARKDOWN);

  await act(async () => sendButton().props.onClick());
  expect(mocks.requestAgentsNewChat).toHaveBeenCalledTimes(1);
  const request = mocks.requestAgentsNewChat.mock.calls[0][0];
  // The digest is what lets the server refuse the same handoff twice.
  expect(request).toMatchObject({ familiarId: "echo", projectRoot: "/work/cave", initialPrompt: brief, handoffDigest: "d1" });
  expect(request.requestId).toMatch(/^handoff-d1-/);
  expect(text(sendButton())).toBe("Starting chat…");
  expect(sendButton().props.disabled).toBe(true);
  expect(onSent).not.toHaveBeenCalled();

  // A result for some other request is ignored.
  await act(async () => settle({ requestId: "other", ok: true }));
  expect(onSent).not.toHaveBeenCalled();

  await act(async () => settle({ requestId: request.requestId, ok: true }));
  expect(onSent).toHaveBeenCalledWith(expect.objectContaining({
    familiarId: "echo", familiarName: "Echo", projectRoot: "/work/cave", projectName: "Cave",
  }));
  // A started launch isn't a delivery yet: the server can still refuse it, so
  // this device keeps no record of its own.
  expect(store.size).toBe(0);
});

test("a refused launch is reported in the dialog and never recorded as sent", async () => {
  const { onSent } = await render();
  await act(async () => sendButton().props.onClick());
  const { requestId } = mocks.requestAgentsNewChat.mock.calls[0][0];
  await act(async () => settle({ requestId, ok: false, error: "This familiar cannot access the fix thread's project." }));
  expect(onSent).not.toHaveBeenCalled();
  expect(store.size).toBe(0);
  const alerts = renderer.root.findAll((node) => node.props.role === "alert").map(text);
  expect(alerts).toContain("This familiar cannot access the fix thread's project.");
  expect(sendButton().props.disabled).toBe(false);
});

test("an immediate dispatch failure is shown and nothing is pending", async () => {
  mocks.requestAgentsNewChat.mockReturnValue({ ok: false, error: "Chat is still loading. Try again." });
  await render();
  await act(async () => sendButton().props.onClick());
  expect(renderer.root.findAll((node) => node.props.role === "alert").map(text)).toContain("Chat is still loading. Try again.");
  expect(text(sendButton())).toBe("Send to Echo");
});

test("switching familiar reloads that familiar's projects", async () => {
  mocks.fetchProjects.mockImplementation(async (id) => ({
    ok: true,
    projects: id === "sage" ? [{ id: "lab", name: "Lab", root: "/work/lab", access: "write" }] : projects,
  }));
  await render();
  await act(async () => select("Familiar").props.onChange({ target: { value: "sage" } }));
  expect(mocks.fetchProjects).toHaveBeenLastCalledWith("sage", { force: true });
  expect(select("Project").props.value).toBe("/work/lab");
  expect(text(sendButton())).toBe("Send to Sage");
});

test("a familiar without project access cannot be sent to", async () => {
  mocks.fetchProjects.mockResolvedValue({ ok: true, projects: [{ id: "secret", name: "Secret", root: "/work/secret" }] });
  await render();
  expect(renderer.root.findAll((node) => node.type === "select" && node.props["aria-label"] === "Project")).toHaveLength(0);
  expect(renderer.root.findAll((node) => node.props.role === "status").map(text).join(" ")).toMatch(/can’t use any project yet/);
  expect(sendButton().props.disabled).toBe(true);
});

test("a repeat send to the same familiar and project is called out", async () => {
  await render({
    deliveries: [{ familiarId: "echo", familiarName: "Echo", projectRoot: "/work/cave", projectName: "Cave", sentAt: "2026-12-13T16:42:00.000Z" }],
  });
  expect(text(sendButton())).toBe("Send again to Echo");
  expect(text(renderer.root)).toMatch(/Already sent to Echo in Cave on .+ Sending again starts a second chat\./);
});

test("a handoff the server already delivered opens its chat instead of sending", async () => {
  const opened = [];
  window.addEventListener("cave:agents-open-session", (event) => opened.push(event.detail));
  const { onClose } = await render({
    deliveries: [{ familiarId: "echo", familiarName: "Echo", projectRoot: "/work/cave/", projectName: "cave", sentAt: "2026-12-13T16:42:00.000Z", sessionId: "chat-1" }],
  });
  expect(text(renderer.root)).toMatch(/Already sent to Echo in Cave on .+ The same handoff is only sent once\./);
  expect(text(renderer.root)).not.toMatch(/starts a second chat|Cave opens a new chat/);
  const open = renderer.root.findAll((node) => node.type === "button").find((node) => text(node) === "Open chat with Echo");
  await act(async () => open.props.onClick());
  expect(opened).toEqual([{ sessionId: "chat-1", familiarId: "echo" }]);
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(mocks.requestAgentsNewChat).not.toHaveBeenCalled();

  // Someone it hasn't gone to can still receive it.
  await act(async () => select("Familiar").props.onChange({ target: { value: "sage" } }));
  expect(text(sendButton())).toBe("Send to Sage");
  expect(sendButton().props.disabled).toBe(false);
});

test("a delivered handoff whose chat was deleted can't be sent again", async () => {
  await render({
    deliveries: [{ familiarId: "echo", familiarName: "Echo", projectRoot: "/work/cave", projectName: "cave", sentAt: "2026-12-13T16:42:00.000Z", sessionId: null }],
  });
  expect(text(renderer.root)).toMatch(/Already sent to Echo in Cave on .+, and that chat was deleted\. The same handoff is only sent once\./);
  expect(sendButton().props.disabled).toBe(true);
});

test("a handoff missing required sections can still be sent, with a note", async () => {
  await render({ markdown: "# Notes\n\nJust some context." });
  expect(text(renderer.root)).toMatch(/no Current state or Next action section/);
  expect(sendButton().props.disabled).toBe(false);
});

test("a message over the chat limit is blocked with the reason", async () => {
  await render({ markdown: `# Big\n\n## Current state\n${"x".repeat(70_000)}\n\n## Next action\nGo.` });
  expect(sendButton().props.disabled).toBe(true);
  expect(renderer.root.findAll((node) => node.props.role === "alert").map(text).join(" ")).toMatch(/a chat message can hold 65,536/);
});

test("an offline chat cannot send", async () => {
  await render({ context: { ...context, canSend: false } });
  expect(sendButton().props.disabled).toBe(true);
});
