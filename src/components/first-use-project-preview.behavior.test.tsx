import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import { FirstUseProjectPreview } from "./first-use-project-preview";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const file = (name: string, isDir = false) => ({ name, path: `/work/garden/${name}`, isDir });
const answers = new Map<string, () => Response | Promise<Response>>();
const request = vi.fn(async (url: string, _options: RequestInit) => answers.get(url.split("?")[0])!());
let renderer: ReactTestRenderer;

beforeEach(() => {
  request.mockClear();
  vi.stubGlobal("fetch", request);
  answers.set("/api/project-tree", () => Response.json({ ok: true, entries: [file("src", true), file("plan.md"), file("seed.png")] }));
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.unstubAllGlobals();
});

const open = () => act(async () => { renderer = create(<FirstUseProjectPreview name="Garden" root="/work/garden" />); });
const press = (name: string) => act(async () => {
  renderer.root.findAll((node) => node.type === "button" && textContent(node) === name)[0].props.onClick();
});
const shown = () => textContent(renderer.toJSON());
const names = () => renderer.root.findByType("nav").findAllByType("button").map(textContent);

test("only the first eight usable entries of a folder are listed", async () => {
  const many = Array.from({ length: 10 }, (_, index) => file(`note-${index}.md`));
  answers.set("/api/project-tree", () => Response.json({ ok: true, entries: [{ name: "no path" }, ...many] }));
  await open();
  expect(names()).toEqual(many.slice(0, 8).map((entry) => entry.name));
  expect(request.mock.calls[0][0]).toBe("/api/project-tree?root=%2Fwork%2Fgarden&depth=0");
});

test("an empty folder is an invitation, not a loading message", async () => {
  answers.set("/api/project-tree", () => Response.json({ ok: true, entries: [] }));
  await open();
  expect(shown()).toContain("This folder is ready for your first idea.");
  expect(shown()).not.toContain("Loading files…");
});

test("a text file shows its beginning, and any other kind is not printed", async () => {
  await open();
  answers.set("/api/project-file", () => Response.json({ ok: true, kind: "text", content: "x".repeat(2_000) }));
  await press("plan.md");
  expect(textContent(renderer.root.findByType("pre"))).toBe("x".repeat(1_600));
  answers.set("/api/project-file", () => Response.json({ ok: true, kind: "image", content: "iVBOR" }));
  await press("seed.png");
  expect(textContent(renderer.root.findByType("pre"))).toBe("Open this file in the project browser to inspect its format.");
});

test("a folder is described without being read", async () => {
  await open();
  await press("src");
  expect(shown()).toContain("A folder in this project.");
  expect(request).toHaveBeenCalledOnce();
});

test("a slow file cannot replace the one opened after it", async () => {
  await open();
  let finishFirst = (_response: Response) => {};
  answers.set("/api/project-file", () => new Promise((resolve) => { finishFirst = resolve; }));
  await press("plan.md");
  answers.set("/api/project-file", () => Response.json({ ok: true, kind: "text", content: "second" }));
  await press("seed.png");
  await act(async () => finishFirst(Response.json({ ok: true, kind: "text", content: "first" })));
  expect(textContent(renderer.root.findByType("pre"))).toBe("second");
});

test("a folder that cannot be read says why, and Retry reads it again", async () => {
  answers.set("/api/project-tree", () => Response.json({ ok: false, error: "The folder moved." }, { status: 404 }));
  await open();
  expect(textContent(renderer.root.findByProps({ role: "alert" }))).toContain("The folder moved.");
  answers.set("/api/project-tree", () => Response.json({ ok: true, entries: [file("plan.md")] }));
  await press("Retry preview");
  expect(renderer.root.findAllByProps({ role: "alert" })).toHaveLength(0);
  expect(names()).toEqual(["plan.md"]);
});

test("a file that cannot be opened stops saying it is loading, and its error goes with it", async () => {
  await open();
  answers.set("/api/project-file", () => Response.json({ ok: false, error: "The file is too large." }, { status: 413 }));
  await press("plan.md");
  expect(shown()).toContain("The file is too large.");
  expect(shown()).not.toContain("Loading preview…");
  await press("src");
  expect(shown()).toContain("A folder in this project.");
  expect(shown()).not.toContain("The file is too large.");
});
