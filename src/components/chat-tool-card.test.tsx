// @ts-nocheck
import { act, create } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { ToolCardBody, toolStatusIcon } from "./chat-tool-card";

const spies = vi.hoisted(() => ({ announce: vi.fn(), copy: vi.fn(), openUrl: vi.fn(), openFile: vi.fn() }));
vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("@/components/ui/live-region", () => ({ useAnnouncer: () => ({ announce: spies.announce }) }));
vi.mock("@/components/message-bubble", () => ({ SyntaxBlock: ({ text, lang, bare, highlightLine }) => <pre data-lang={lang} data-bare={bare} data-line={highlightLine}>{text}</pre> }));
vi.mock("@/components/image-carousel", () => ({ ImageCarousel: ({ images }) => images.map((image) => <img key={image.src} src={image.src} alt={image.alt} />) }));
vi.mock("@/lib/use-copy", () => ({ useCopy: () => ({ copied: false, copy: spies.copy }) }));
vi.mock("@/lib/open-external", () => ({ openExternalUrl: spies.openUrl }));
vi.mock("@/lib/file-ref-open", () => ({ openToolFile: spies.openFile, dispatchFileRefEvent: () => true }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const renderers = [];
afterEach(async () => {
  for (const renderer of renderers.splice(0)) await act(async () => renderer.unmount());
  vi.clearAllMocks();
  vi.unstubAllGlobals();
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

test("a request or result Cave held back is explained in plain words (#6064)", async () => {
  const large = "[tool payload omitted: disclosure limit exceeded]";
  const unchecked = "[tool payload omitted: could not safely inspect]";
  const root = await mount({ input: large, output: large });
  expect(sections(root)).toEqual(["Result", "Request"]);
  const all = text(root);
  expect(all).toContain("This result is too large to check for private details, so Cave doesn’t show it.");
  expect(all).toContain("This request is too large to check for private details, so Cave doesn’t show it.");
  expect(all).not.toContain("tool payload omitted");
  expect(all).not.toContain("reported no output");
  expect(button(root, "Copy")).toBeUndefined();
  expect(button(root, "Raw")).toBeUndefined();
  expect(text(await mount({ output: unchecked }))).toContain("Cave couldn’t check this result for private details, so it isn’t shown.");
  const edit = await mount({ name: "Edit", output: unchecked }, { category: "edit", diff: { title: "Code changes", text: "+a" } });
  expect(text(edit)).toContain("Cave couldn’t check this result");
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
  await act(async () => button(root, "a.ts").props.onClick());
  expect(spies.openFile.mock.calls[0].slice(0, 2)).toEqual(["/repo/a.ts", false]);
  expect(button(root, "/repo/src")).toBeUndefined();
  expect(button(root, "src/b.ts")).toBeUndefined();
  const noProject = await mount({ input: JSON.stringify({ file_path: "/repo/a.ts" }), output: "Done." }, { projectRoot: null });
  expect(button(noProject, "a.ts")).toBeUndefined();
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

const shell = (output, extra = {}) => mount({ name: "Bash", input: JSON.stringify({ command: "pnpm test", description: "Run tests" }), output, ...extra }, { category: "shell" });

test("a command shows what ran, its exit code and its output, and isn't repeated in the request", async () => {
  const root = await shell("one\ntwo\n<shellId: 3 completed with exit code 1>");
  const all = text(root);
  expect(all.match(/pnpm test/g)).toHaveLength(1);
  expect(all).toContain("Exit code 1");
  expect(all).not.toContain("shellId");
  expect(text(root.findAllByType("section")[1])).toContain("Run tests");
  await act(async () => button(root, "Copy output").props.onClick());
  expect(spies.copy).toHaveBeenCalledWith("one\ntwo");
  expect(button(root, "Copy result")).toBeUndefined();
  expect(text(await shell("<exited with exit code 0>"))).toContain("It printed nothing.");
});

test("a long failed log leads with its reason and opens there", async () => {
  const log = [...Array(20).keys()].map((n) => `step ${n}`).concat("error: no space left", "<exited with exit code 1>").join("\n");
  const root = await shell(log);
  expect(text(root.findAllByType("section")[0]).startsWith("error: no space left")).toBe(true);
  expect(root.findByType("pre").props["data-line"]).toBe(21);
});

test("records are a table that keeps its roles, ten rows at a time", async () => {
  const rows = [...Array(12).keys()].map((n) => ({ number: n, title: `Issue ${n}`, user: { login: "x" } }));
  const root = await mount({ output: JSON.stringify(rows) });
  expect(root.findAllByProps({ role: "columnheader" }).map(text)).toEqual(["Number", "Title"]);
  expect(root.findAllByType("tr")).toHaveLength(11);
  expect(text(root)).toContain("12 rows");
  expect(text(root)).toContain("1 more field is in Raw.");
  await act(async () => button(root, "Show all 12 rows").props.onClick());
  expect(root.findAllByType("tr")).toHaveLength(13);
  expect(root.findAllByProps({ role: "cell" })[1].props["data-label"]).toBe("Title");
});

test("files a search found open, and a pointer Cave can't open is only a name", async () => {
  const root = await mount({ name: "Glob", output: "/repo/a.ts\n/repo/b.ts" }, { category: "search" });
  await act(async () => button(root, "b.ts").props.onClick());
  expect(spies.openFile.mock.calls[0][0]).toBe("/repo/b.ts");
  const odd = await mount({ input: "x", output: JSON.stringify({ content: [{ type: "resource_link", uri: "javascript:alert(1)", name: "Report" }] }) });
  expect(text(odd)).toContain("Report");
  expect(button(odd, "Report")).toBeUndefined();
});

test("a picture the tool read comes from the open project, and only when the route allows it", async () => {
  const read = { name: "Read", input: JSON.stringify({ file_path: "/repo/shot.png" }), output: "Viewed image" };
  const fetcher = vi.fn(async () => ({ json: async () => ({ ok: true, kind: "image", dataUrl: "data:image/png;base64,aGk=" }) }));
  vi.stubGlobal("fetch", fetcher);
  const root = await mount(read, { category: "read" });
  expect(fetcher.mock.calls[0][0]).toBe("/api/project-file?path=%2Frepo%2Fshot.png");
  expect(root.findByType("img").props.alt).toBe("shot.png");
  expect(text(root)).toContain("shot.png, as it is now.Viewed image");
  expect(button(root, "Copy result")).toBeUndefined();
  vi.stubGlobal("fetch", async () => ({ json: async () => ({ ok: false }) }));
  const refused = await mount(read, { category: "read" });
  expect(refused.findAllByType("img")).toHaveLength(0);
  expect(text(refused)).toContain("Cave can’t show shot.png now.");
  fetcher.mockClear();
  vi.stubGlobal("fetch", fetcher);
  await mount(read, { category: "read", projectRoot: null });
  await mount({ ...read, status: "error" }, { category: "read" });
  expect(fetcher).not.toHaveBeenCalled();
});

test("a result that was cut short says so", async () => {
  expect(text(await mount({ output: "a\n  b\n[tool payload truncated]" }))).toContain("Only the start of this result was saved.");
});
