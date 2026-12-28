// @ts-nocheck
import { act, create } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { ToolCardBody, toolStatusIcon } from "./chat-tool-card";

const spies = vi.hoisted(() => ({ announce: vi.fn(), copy: vi.fn(), openUrl: vi.fn(), openFile: vi.fn() }));
vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("@/components/ui/live-region", () => ({ useAnnouncer: () => ({ announce: spies.announce }) }));
vi.mock("@/components/message-bubble", () => ({ SyntaxBlock: ({ text, lang, bare }) => <pre data-lang={lang} data-bare={bare}>{text}</pre> }));
vi.mock("@/lib/use-copy", () => ({ useCopy: () => ({ copied: false, copy: spies.copy }) }));
vi.mock("@/lib/open-external", () => ({ openExternalUrl: spies.openUrl }));
vi.mock("@/lib/file-ref-open", () => ({ openToolFile: spies.openFile, dispatchFileRefEvent: () => true }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const renderers = [];
afterEach(async () => {
  for (const renderer of renderers.splice(0)) await act(async () => renderer.unmount());
  vi.clearAllMocks();
});

const REPLY = JSON.stringify({ content: [{ type: "text", text: "Completion summary received." }], _meta: "[withheld provider state]" });
async function mount(tool = {}, props = {}) {
  let renderer;
  const call = { id: "t", name: "cua_repl:js", status: "ok", input: JSON.stringify({ completion_summary: "Still blocked" }), output: REPLY, ...tool };
  await act(async () => {
    renderer = create(<ToolCardBody tool={call} category="mcp" output={call.output} pending={null} projectRoot="/repo" {...props} />);
  });
  renderers.push(renderer);
  return renderer.root;
}
const text = (node) => node.children.map((child) => (typeof child === "string" ? child : text(child))).join("");
const sections = (root) => root.findAllByType("section").map((node) => node.props["aria-label"]);
const buttons = (root) => root.findAll((node) => node.type === "button");
const button = (root, label) => buttons(root).find((node) => node.props["aria-label"] === label || text(node).includes(label));

test("the reply comes first, in words, and the details stay closed", async () => {
  const root = await mount();
  expect(sections(root)).toEqual(["Result", "Request"]);
  expect(text(root.findAllByType("section")[0])).toContain("Completion summary received.");
  expect(root.findAllByType("pre")).toHaveLength(0);
  const details = button(root, "Details");
  expect(details.props["aria-expanded"]).toBe(false);
  await act(async () => details.props.onClick({ defaultPrevented: false }));
  expect(details.props["aria-expanded"]).toBe(true);
  const all = text(root);
  for (const line of ["Tool name: cua_repl:js", "Cave hid some of the provider’s own data", "can’t show who approved this call"]) expect(all).toContain(line);
});

test("hidden data is mentioned only when some was hidden", async () => {
  expect(text(await mount({ output: "Done." }))).not.toContain("Cave hid");
});

test("Raw shows the saved text for both sides, and Readable brings the card back", async () => {
  const root = await mount();
  await act(async () => button(root, "Raw").props.onClick({}));
  const raw = root.findAllByType("pre").map(text);
  expect(raw.map((value) => JSON.parse(value))).toEqual([JSON.parse(REPLY), { completion_summary: "Still blocked" }]);
  await act(async () => button(root, "Readable").props.onClick({}));
  expect(root.findAllByType("pre")).toHaveLength(0);
});

test("Raw isn't offered when it would show the same thing", async () => {
  const root = await mount({ input: "ls", output: "a\n  b" });
  expect(button(root, "Raw")).toBeUndefined();
});

test("Copy takes the reply, not its wrapper, and says so", async () => {
  const root = await mount();
  await act(async () => button(root, "Copy result").props.onClick());
  expect(spies.copy).toHaveBeenCalledWith("Completion summary received.");
  expect(spies.announce).toHaveBeenCalledWith("Copied result.");
});

test("a few lines of code lose the header and keep one Copy; longer code uses its own", async () => {
  const short = await mount({ output: "Exit code 128\n  fatal: no" });
  expect(short.findByType("pre").props["data-bare"]).toBe(true);
  expect(button(short, "Copy result")).toBeDefined();
  const long = await mount({ output: "a\n  b\nc\nd" });
  expect(long.findByType("pre").props["data-bare"]).toBe(false);
  expect(button(long, "Copy result")).toBeUndefined();
});

test("links and project files open; other paths stay text", async () => {
  const root = await mount({ input: JSON.stringify({ url: "https://example.com/a", file_path: "/repo/a.ts", cwd: "/repo/src", path: "src/b.ts" }), output: "Done." });
  await act(async () => button(root, "https://example.com/a").props.onClick());
  expect(spies.openUrl).toHaveBeenCalledWith("https://example.com/a");
  await act(async () => button(root, "/repo/a.ts").props.onClick());
  expect(spies.openFile.mock.calls[0].slice(0, 2)).toEqual(["/repo/a.ts", false]);
  expect(button(root, "/repo/src")).toBeUndefined();
  expect(button(root, "src/b.ts")).toBeUndefined();
  const noProject = await mount({ input: JSON.stringify({ file_path: "/repo/a.ts" }), output: "Done." }, { projectRoot: null });
  expect(button(noProject, "/repo/a.ts")).toBeUndefined();
});

test("a missing, loading or failed output says which it is", async () => {
  expect(text(await mount({ status: "rejected", output: undefined }))).toContain("This action was refused, so it has no output.");
  expect(text(await mount({ output: JSON.stringify({ content: [] }) }))).toContain("The tool returned an empty result.");
  const loading = await mount({ output: undefined }, { pending: { status: "loading" } });
  expect(loading.findByProps({ role: "status" }).props["aria-label"]).toBe("Loading output…");
  const retry = vi.fn();
  const failed = await mount({ output: undefined }, { pending: { status: "error", retry } });
  await act(async () => button(failed, "Retry").props.onClick());
  expect(retry).toHaveBeenCalledOnce();
});

test("an edit leads with its diff and doesn't add an empty result", async () => {
  const diff = { title: "Code changes", text: "-a\n+b" };
  expect(sections(await mount({ output: undefined }, { diff }))).toEqual(["Code changes"]);
  expect(sections(await mount({ status: "error", output: "No match" }, { diff }))).toEqual(["Code changes", "Result"]);
});

test("every outcome has an icon, and refusals don't borrow success's", () => {
  const icons = Object.fromEntries(["ok", "error", "rejected", "cancelled", "unknown", "running", "approval-requested"].map((status) => [status, toolStatusIcon(status)]));
  expect(new Set(Object.values(icons)).size).toBe(7);
});
