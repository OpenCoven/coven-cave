// @ts-expect-error -- react-test-renderer has no declarations in this repository.
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import type { ComponentProps } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { ChatErrorStrip } from "./chat-view-error-strip";

vi.mock("@/styles/chat-error-card.css", () => ({}));
vi.mock("@/components/ui/live-region", () => ({ useAnnouncer: () => ({ announce() {} }) }));
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

type Node = { type: unknown; props: Record<string, unknown> & { onClick(event: unknown): void }; children: Array<Node | string>; findAll(match: (node: Node) => boolean): Node[] };
type CardProps = ComponentProps<typeof ChatErrorStrip>;

let renderer: ReactTestRenderer | undefined;
afterEach(async () => {
  if (renderer) await act(async () => renderer.unmount());
  renderer = undefined;
});

const CRASH = "Codex CLI exited with an error (exit code 1) before returning a response. The runtime emitted diagnostic output, which Cave withheld to protect local data. Check the local runtime configuration, then try again.";
const base: CardProps = {
  message: CRASH, code: "runtime_process_failed", errorSeq: 1, failingTurn: null, canRetry: true, busy: false, retryPending: false,
  failedHarness: "codex", currentHarness: "codex", onRetry() {}, onOpenDebug() {}, onDismiss() {},
};
async function show(props: Partial<CardProps> = {}) {
  await act(async () => { renderer = create(<ChatErrorStrip {...base} {...props} />); });
}
const all = (match: (node: Node) => boolean) => (renderer!.root.findAll(match) as Node[]).filter((node) => typeof node.type === "string");
const label = (node: Node | string): string => typeof node === "string" ? node : node.children.map(label).join("");
/** What the card announces: its words, never its buttons. */
const words = () => all((node) => node.props.role === "alert")[0].children.map(label);
/** As much of a click as the block's buttons read. */
const pressed = () => ({ type: "click", nativeEvent: new Event("click"), currentTarget: { focus() {} }, preventDefault() {}, stopPropagation() {} });
const press = (name: string) => act(async () => { all((node) => node.type === "button" && label(node) === name)[0].props.onClick(pressed()); });
/** Details as [label, text] pairs, in reading order. */
const facts = () => {
  const terms = all((node) => node.type === "dt").map(label);
  return all((node) => node.type === "dd").map((node, index) => [terms[index], label(node)]);
};

test("Details is labelled facts, with no line saying there is nothing more (#7205)", async () => {
  await show();
  expect(facts()).toEqual([]);
  await press("Details");
  expect(facts()).toEqual([
    ["Why", "It reported a problem. Cave keeps that text private because it can contain file paths or keys."],
    ["Try", "Retry. A one-off problem often clears on its own. Run Codex once in a terminal. It shows sign-in and setup problems there. Pick another runtime below the message box."],
    ["Code", "runtime_process_failed"],
  ]);
  expect(JSON.stringify(renderer!.toJSON())).not.toContain("no more detail");
});

test("nothing a failed step read, wrote or was called reaches the card, open or closed", async () => {
  await show({
    failingTurn: {
      tools: [{ id: "t1", name: "secret-tool", input: "cat /Users/me/.ssh/id", output: "sk-live-output", status: "error", durationMs: 1200 }],
      progress: [
        { id: "p1", label: "secret-label", detail: "sk-live-detail", status: "error" },
        { id: "runtime-process", label: "Runtime", detail: "Exit code 1; the runtime did not emit an error message.", status: "error" },
      ],
    },
  });
  const secrets = /secret-tool|\.ssh|sk-live|secret-label/;
  expect(JSON.stringify(renderer!.toJSON())).not.toMatch(secrets);
  await press("Details");
  expect(JSON.stringify(renderer!.toJSON())).not.toMatch(secrets);
  expect(Object.fromEntries(facts())).toMatchObject({
    Runtime: "It closed with exit code 1 and gave no reason.",
    Steps: "2 steps failed. Cave hides what failed steps read and wrote because it can contain project files or keys.",
  });
});

test("the card's words are a title and at most two sentences (#7205)", async () => {
  await show();
  expect(words()).toEqual(["The reply stopped early", "Codex closed before it finished. Your message is ready to send again."]);
});

test("Retry's note is kept for a chat that moved to another runtime, or a waiting draft", async () => {
  await show({ currentHarness: "claude", draftWaiting: true });
  expect(words()).toEqual([
    "The reply stopped early",
    "Codex closed before it finished.",
    "This chat now uses Claude Code, so Retry will use that. What you’re typing now stays here.",
  ]);
});

test("a long server message stays whole, so its instruction is never hidden", async () => {
  const message = "Nova is not set up here. Its folder moved. In Projects, pick the new folder, then retry.";
  await show({ code: "familiar_unavailable", message });
  expect(words()[1]).toBe(message);
});

/** The shared Button, and the two the block draws with it. */
const SHARED = new Set<unknown>(["button", "recovery-card-dismiss", "recovery-card-details-trigger"]);
const row = () => all((node) => /\bcave-chat-error-card__actions\b/.test(String(node.props.className)));
const buttons = () => row().map((group) => group.findAll((node) => node.type === "button").map(label));

test("a signed-out runtime says so once, with every way on in one row (#7205)", async () => {
  await show({ code: "runtime_signed_out", message: "Codex CLI is signed out. Run `codex login` in a terminal to sign in, then retry.", harnessId: "codex" });
  expect(words()).toEqual(["Sign in to continue", "Codex isn’t signed in. Sign in, then retry."]);
  expect(buttons()).toEqual([["Sign in to Codex", "Copy command", "Retry", "Details"]]);
  await press("Details");
  expect(Object.fromEntries(facts()).Command).toBe("codex login");
});

test("a command in the card's words is set as code, not in backticks", async () => {
  await show({ code: "harness_auth_remote_required", message: "authentication required", harnessId: "codex" });
  expect(words()[1]).toBe("Codex isn’t signed in on this chat’s remote computer. Run codex login there, then retry.");
  expect(all((node) => node.type === "code").map(label)).toEqual(["codex login"]);
});

test("a spent limit offers its ways on in the same row, and no Retry", async () => {
  await show({ code: "harness_usage_limit", message: "limit", harnessId: "claude", failedHarness: "claude", currentHarness: "claude", usageLimitModel: "anthropic/claude-opus-5-6", modelOptions: [], onRetryWithModel() {}, onManageUsage() {} });
  expect(words()[1]).toMatch(/^You’ve used up the quota for .+\. Pick another model for this message, or try again after the limit resets\.$/);
  expect(buttons()).toEqual([["Use another model…", "Use Harness default", "Manage usage", "Details"]]);
});

/** The buttons drawn as the card's main action, by the shared Button's variant. */
const main = () => row()[0].findAll((node) => node.type === "button" && /ui-btn--primary/.test(String(node.props.className))).map(label);

test("one main button leads, and the rest are quiet (#7205)", async () => {
  await show();
  expect(main()).toEqual(["Retry"]);
  await show({ code: "runtime_signed_out", message: "signed out", harnessId: "codex" });
  expect(main()).toEqual(["Sign in to Codex"]);
  await show({ code: "harness_usage_limit", message: "limit", harnessId: "claude", modelOptions: [], onRetryWithModel() {}, onManageUsage() {} });
  expect(main()).toEqual(["Use another model…"]);
  await show({ code: "runtime_missing", message: "Codex isn’t installed.", onOpenSetup() {} });
  expect(main()).toEqual(["Open Setup"]);
  expect(row()[0].findAll((node) => node.type === "button" && /ui-btn--secondary/.test(String(node.props.className))).map(label)).toEqual([]);
});

test("an access refusal leads with its grant, and the question opens below the row", async () => {
  const granted = vi.fn();
  await show({
    code: "action_refused", message: "Claude Code couldn’t change a file in Ledger.",
    accessFix: {
      actions: ["grant-write-retry", "continue-without", "open-project-access"], familiarName: "Nova", projectName: "Ledger", busy: false, replacesRetry: true,
      copy: { title: "Claude Code couldn’t change a file in Ledger", body: "Ledger is read only for Nova. Give Nova write access and retry, or continue without it.", facts: [] },
      onGrantWriteAndRetry: granted, onRetryExplore() {}, onRetryBuild() {}, onOpenProjectAccess() {}, onContinueWithout() {},
    },
  });
  const grant = "Give Nova write access to Ledger and retry";
  expect(buttons()).toEqual([[grant, "Continue without it", "Review project access", "Details"]]);
  expect(main()).toEqual([grant]);
  await press(grant);
  expect(granted).not.toHaveBeenCalled();
  // Details stays last in its row, and the question comes after the row.
  expect(buttons()[0].at(-1)).toBe("Details");
  const order = all((node) => node.type === "button").map(label);
  expect(order.indexOf("Confirm write access")).toBeGreaterThan(order.indexOf("Details"));
  await press("Confirm write access");
  expect(granted).toHaveBeenCalledTimes(1);
});

test("every button on the card is the shared Button, so one look and one size apply", async () => {
  const bare = () => all((node) => node.type === "button" && !SHARED.has(node.props["data-slot"])).map(label);
  await show({ code: "runtime_signed_out", message: "signed out", harnessId: "codex" });
  expect(bare()).toEqual([]);
  await show({ code: "harness_auth_configuration_required", message: "api key missing", harnessId: "codex", authFamiliarId: "nova" });
  expect(buttons()[0][0]).toBe("Open familiar Vault");
  expect(bare()).toEqual([]);
  await show({ code: "harness_usage_limit", message: "limit", harnessId: "claude", modelOptions: [], onRetryWithModel() {}, onManageUsage() {} });
  expect(bare()).toEqual([]);
});

test("an unsupported runtime's fixes are shared Buttons too, and the first one leads", async () => {
  await show({ code: "runtime_unsupported", message: "harness `hermes` is not supported. Run `coven adapter install hermes`, or use codex or claude.", onUseHarness() {} });
  expect(buttons()[0].length).toBeGreaterThan(2);
  expect(all((node) => node.type === "button" && !SHARED.has(node.props["data-slot"])).map(label)).toEqual([]);
  expect(main()).toEqual([buttons()[0][0]]);
});
