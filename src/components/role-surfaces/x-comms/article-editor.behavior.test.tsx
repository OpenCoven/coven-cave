import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { XArticleDraft } from "@/lib/x-comms-model";
import { textContent } from "../../../../tests/fixtures/react-rendered-text.ts";
import { ArticleEditor } from "./article-editor";
import type { XComposerActions, XGenerateState } from "./types";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
let calls: unknown[][];
beforeEach(() => { calls = []; });
afterEach(() => act(() => renderer.unmount()));

const recorder = new Proxy({} as XComposerActions, {
  get: (_actions, name) => (...args: unknown[]) => { calls.push([name, ...args]); },
});

function show(over: Partial<XArticleDraft>, { editable = true, generate = null }: { editable?: boolean; generate?: XGenerateState | null } = {}) {
  const draft: XArticleDraft = {
    id: "a", kind: "article", status: "draft", tone: "neutral", notes: "", createdAt: 0, revisions: [],
    title: "On tides", body: "", inline: [], ...over,
  };
  act(() => { renderer = create(<ArticleEditor draft={draft} generate={generate} actions={recorder} editable={editable} />); });
}
const shown = () => textContent(renderer.toJSON());
const button = (label: string) => renderer.root.find(
  (node) => node.type === "button" && (node.props["aria-label"] ?? textContent(node)) === label,
).props;
const press = (label: string) => act(() => button(label).onClick({}));
const fields = () => renderer.root.findAll((node) => node.type === "input" || node.type === "textarea").map((node) => node.props);
const image = (n: number, alt: string) => ({ n, alt, kind: "image" as const, prompt: `Picture ${n}` });

test("an image whose marker was cut from the text says so, without mixing up 1 and 10", () => {
  show({ body: "Look: [img:10]", inline: [image(1, "A wave"), image(10, "A moon")] });
  expect(shown()).toContain("[img:1]1600×900not in body");
  expect(shown()).toContain("[img:10]1600×900placed");
  expect(shown()).toContain("2 inline");
});

test("changing or removing an inline image acts on that image", () => {
  show({ inline: [image(1, "A wave"), image(2, "")] });
  const alts = renderer.root.findAll((node) => node.type === "input" && node.props["aria-label"] === "Alt text");
  act(() => alts[1].props.onChange({ target: { value: "A moon" } }));
  const removes = renderer.root.findAll((node) => node.type === "button" && node.props["aria-label"] === "Remove inline image");
  act(() => removes[1].props.onClick({}));
  expect(calls).toEqual([["setInlineAlt", 1, "A moon"], ["removeInline", 1]]);
});

test("a cover is made again from its own description, and a new one starts blank", () => {
  show({ cover: { kind: "image", alt: "", prompt: "Grey sea" } });
  press("regenerate");
  press("Remove cover");
  act(() => renderer.unmount());
  show({});
  press("Generate cover · 1200×675");
  press("inline image at cursor");
  const ask = { target: "cover", kind: "image", preset: "16:9" };
  expect(calls).toEqual([
    ["openGenerate", { ...ask, prompt: "Grey sea" }],
    ["removeCover"],
    ["openGenerate", { ...ask, prompt: "" }],
    ["openGenerate", { ...ask, target: "inline", prompt: "" }],
  ]);
});

test("an image needs a description first, and a post's image panel does not open here", () => {
  const generate: XGenerateState = { target: "inline", kind: "image", preset: "16:9", prompt: "  " };
  show({}, { generate });
  expect(shown()).toContain("Generate inline image");
  expect(button("Generate").disabled).toBe(true);
  act(() => renderer.unmount());
  show({}, { generate: { ...generate, prompt: "Grey sea" } });
  expect(button("Generate").disabled).toBe(false);
  act(() => renderer.unmount());
  show({}, { generate: { ...generate, target: 0 } });
  expect(shown()).not.toContain("Generate inline image");
});

test("an article that is past editing cannot be changed", () => {
  show({ cover: { kind: "image", alt: "Sea" }, inline: [image(1, "A wave")] }, { editable: false });
  expect(fields()).toHaveLength(4);
  expect(fields().every((field) => field.readOnly)).toBe(true);
  const buttons = renderer.root.findAll((node) => node.type === "button");
  expect(buttons.map((node) => node.props.disabled)).toEqual([true, true]);
});
