// @ts-expect-error -- react-test-renderer has no declarations in this repository.
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import type { ComponentProps } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { ChatErrorStrip } from "./chat-view-error-strip";

vi.mock("@/styles/chat-error-card.css", () => ({}));
vi.mock("@/components/ui/live-region", () => ({ useAnnouncer: () => ({ announce() {} }) }));
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

type Node = { type: unknown; props: Record<string, unknown> & { onClick(): void }; children: Array<Node | string> };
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
const press = (name: string) => act(async () => { all((node) => node.type === "button" && label(node) === name)[0].props.onClick(); });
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
    "Codex closed before it finished. Your message is ready to send again.",
    "This chat now uses Claude Code, so Retry will use that. What you’re typing now stays here.",
  ]);
});

test("a long server message keeps its first two sentences, and Details has the rest", async () => {
  await show({ code: "familiar_unavailable", message: "Nova is not set up here. Pick another familiar. Settings lists them all. Nova returns after a sync." });
  expect(words()[1]).toBe("Nova is not set up here. Pick another familiar.");
  await press("Details");
  expect(Object.fromEntries(facts()).More).toBe("Settings lists them all. Nova returns after a sync.");
});
