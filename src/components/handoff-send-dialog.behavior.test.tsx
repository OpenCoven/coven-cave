import type { ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { textContent as text } from "../../tests/fixtures/react-rendered-text.ts";

const mocks = vi.hoisted(() => ({
  fetchProjects: vi.fn(),
  requestAgentsNewChat: vi.fn(),
}));

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("@/components/ui/modal", () => ({
  Modal: ({ title, children, footerActions }: { title: string; children: ReactNode; footerActions: ReactNode }) => (
    <div role="dialog" aria-label={title}>
      {children}
      <footer>{footerActions}</footer>
    </div>
  ),
}));
vi.mock("@/components/ui/select", () => ({
  StandardSelect: ({ label, value, options, onChange, disabled }: {
    label: string; value: string; options: { value: string; label: string }[]; onChange: (value: string) => void; disabled?: boolean;
  }) => (
    <select aria-label={label} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  ),
}));
vi.mock("@/components/ui/disclosure", () => ({
  Disclosure: ({ summary, preview, children }: { summary: string; preview?: string; children: ReactNode }) => <section aria-label={summary} data-preview={preview}>{children}</section>,
  DisclosureSection: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  disclosureCount: (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`,
}));
vi.mock("@/lib/use-projects-cache", () => ({ fetchProjectsFromCache: mocks.fetchProjects }));
vi.mock("@/lib/agents-new-chat", async (importOriginal) => ({
  ...(await importOriginal()),
  requestAgentsNewChat: mocks.requestAgentsNewChat,
}));

import { AGENTS_NEW_CHAT_RESULT_EVENT, type AgentsNewChatResult } from "@/lib/agents-new-chat";
import type { CaveProject } from "@/lib/cave-projects-types";
import { HANDOFF_DELIVERIES_KEY } from "@/lib/handoff-deliveries";
import { HandoffSendDialog, type HandoffSendDialogProps } from "./handoff-send-dialog";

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
const savedAt = { createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" };
const projects: CaveProject[] = [
  { id: "docs", name: "Docs", root: "/work/docs", access: "read", ...savedAt },
  { id: "cave", name: "Cave", root: "/work/cave", access: "write", ...savedAt },
  { id: "secret", name: "Secret", root: "/work/secret", ...savedAt },
];

let renderer: ReactTestRenderer | null = null;
let store: Map<string, string>;

beforeEach(() => {
  store = new Map();
  const target = new EventTarget();
  vi.stubGlobal("window", {
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
    setTimeout: (fn: () => void, ms: number | undefined) => setTimeout(fn, ms),
    clearTimeout: (id: string | number | NodeJS.Timeout | undefined) => clearTimeout(id),
    localStorage: {
      getItem: (key: string) => (store.has(key) ? store.get(key) : null),
      setItem: (key: string, value: string) => store.set(key, String(value)),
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

async function render(props: Partial<HandoffSendDialogProps> = {}) {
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

const select = (label: string) => renderer!.root.find((node) => node.type === "select" && node.props["aria-label"] === label);
const sendButton = () => renderer!.root.findAll((node) => node.type === "button").find((node) => /Send|Starting/.test(text(node)))!;
const message = () => renderer!.root.find((node) => node.type === "pre").props.children;

function settle(detail: AgentsNewChatResult) {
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
  expect(request).toMatchObject({ familiarId: "echo", projectRoot: "/work/cave", initialPrompt: brief });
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
  const ledger = JSON.parse(store.get(HANDOFF_DELIVERIES_KEY)!);
  expect(ledger.d1).toHaveLength(1);
  expect(ledger.d1[0].familiarId).toBe("echo");
});

test("a refused launch is reported in the dialog and never recorded as sent", async () => {
  const { onSent } = await render();
  await act(async () => sendButton().props.onClick());
  const { requestId } = mocks.requestAgentsNewChat.mock.calls[0][0];
  await act(async () => settle({ requestId, ok: false, error: "This familiar cannot access the fix thread's project." }));
  expect(onSent).not.toHaveBeenCalled();
  expect(store.has(HANDOFF_DELIVERIES_KEY)).toBe(false);
  const alerts = renderer!.root.findAll((node) => node.props.role === "alert").map(text);
  expect(alerts).toContain("This familiar cannot access the fix thread's project.");
  expect(sendButton().props.disabled).toBe(false);
});

test("an immediate dispatch failure is shown and nothing is pending", async () => {
  mocks.requestAgentsNewChat.mockReturnValue({ ok: false, error: "Chat is still loading. Try again." });
  await render();
  await act(async () => sendButton().props.onClick());
  expect(renderer!.root.findAll((node) => node.props.role === "alert").map(text)).toContain("Chat is still loading. Try again.");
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
  expect(renderer!.root.findAll((node) => node.type === "select" && node.props["aria-label"] === "Project")).toHaveLength(0);
  expect(renderer!.root.findAll((node) => node.props.role === "status").map(text).join(" ")).toMatch(/can’t use any project yet/);
  expect(sendButton().props.disabled).toBe(true);
});

test("a repeat send to the same familiar and project is called out", async () => {
  await render({
    deliveries: [{ familiarId: "echo", familiarName: "Echo", projectRoot: "/work/cave", projectName: "Cave", sentAt: "2026-12-13T16:42:00.000Z" }],
  });
  expect(text(sendButton())).toBe("Send again to Echo");
  expect(text(renderer!.root)).toMatch(/Already sent to Echo in Cave on .+ Sending again starts a second chat\./);
});

test("a handoff missing required sections can still be sent, with a note", async () => {
  await render({ markdown: "# Notes\n\nJust some context." });
  expect(text(renderer!.root)).toMatch(/no Current state or Next action section/);
  expect(sendButton().props.disabled).toBe(false);
});

test("a message over the chat limit is blocked with the reason", async () => {
  await render({ markdown: `# Big\n\n## Current state\n${"x".repeat(70_000)}\n\n## Next action\nGo.` });
  expect(sendButton().props.disabled).toBe(true);
  expect(renderer!.root.findAll((node) => node.props.role === "alert").map(text).join(" ")).toMatch(/a chat message can hold 65,536/);
});

test("an offline chat cannot send", async () => {
  await render({ context: { ...context, canSend: false } });
  expect(sendButton().props.disabled).toBe(true);
});
