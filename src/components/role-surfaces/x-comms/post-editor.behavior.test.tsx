import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { StandardSelect } from "@/components/ui/select";
import type { XMedia, XPollDuration, XPostBody, XPostType } from "@/lib/x-comms-model";
import { textContent } from "../../../../tests/fixtures/react-rendered-text.ts";
import { PostEditor } from "./post-editor";
import { Segmented } from "./segmented";
import type { XComposerActions, XGenerateState } from "./types";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("@/components/ui/select", () => ({ StandardSelect: () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const actions = {
  setPostText: vi.fn(), setPostCaret: vi.fn(), movePost: vi.fn(), splitPost: vi.fn(), mergePost: vi.fn(), removePost: vi.fn(), addPost: vi.fn(),
  addMedia: vi.fn(), removeMedia: vi.fn(), setAlt: vi.fn(), convertToGif: vi.fn(),
  addPoll: vi.fn(), removePoll: vi.fn(), addPollOption: vi.fn(), removePollOption: vi.fn(), setPollOption: vi.fn(), setPollDuration: vi.fn(), reorderPollOption: vi.fn(),
  openGenerate: vi.fn(), closeGenerate: vi.fn(), updateGenerate: vi.fn(), runGenerate: vi.fn(),
  setTarget: vi.fn(), setType: vi.fn(), setPermission: vi.fn(), setTone: vi.fn(), setNotes: vi.fn(),
  setArticleTitle: vi.fn(), setArticleBody: vi.fn(), setArticleCaret: vi.fn(), setCoverAlt: vi.fn(), removeCover: vi.fn(), setInlineAlt: vi.fn(), removeInline: vi.fn(),
} satisfies XComposerActions;

let renderer: ReactTestRenderer;
afterEach(() => {
  act(() => renderer.unmount());
  for (const action of Object.values(actions)) action.mockReset();
});

const post = (text: string, over: Partial<XPostBody> = {}): XPostBody => ({ text, media: [], poll: null, ...over });
const image = (over: Partial<XMedia> = {}): XMedia => ({ kind: "image", alt: "A basil plant", ...over });
type Shown = { type?: XPostType; carets?: Record<number, number>; generate?: XGenerateState; editable?: boolean };

function show(posts: XPostBody[], { type = posts.length > 1 ? "thread" : "post", carets = {}, generate, editable = true }: Shown = {}) {
  act(() => {
    renderer = create(
      <PostEditor posts={posts} caretByPost={carets} focusedOption={null} generate={generate ?? null} actions={actions} onFocusOption={() => {}} editable={editable}
        draft={{ id: "x1", kind: "post", type, target: "", posts, replyPermission: "everyone", status: "draft", tone: "neutral", notes: "", createdAt: 0, revisions: [] }} />,
    );
  });
}
const buttons = (name: string) => renderer.root.findAll((node) => node.type === "button" && (node.props["aria-label"] ?? textContent(node)) === name);
const press = (name: string, index = 0) => act(() => buttons(name)[index].props.onClick({}));
const disabled = (name: string) => buttons(name).map((button) => Boolean(button.props.disabled));
const counters = () => renderer.root.findAll((node) => node.type === "span" && node.props["data-state"] !== undefined)
  .map((counter) => [textContent(counter), counter.props["data-state"]]);

test("the counter warns close to the limit and past it, and a message has a higher limit", () => {
  show([post("x".repeat(259)), post("x".repeat(260)), post("x".repeat(280)), post("x".repeat(281))]);
  expect(counters()).toEqual([["259/280", "ok"], ["260/280", "near"], ["280/280", "near"], ["281/280", "over"]]);
  act(() => renderer.unmount());
  show([post("x".repeat(281))], { type: "dm" });
  expect(counters()).toEqual([["281/10000", "ok"]]);
  expect(buttons("+poll")).toHaveLength(0);
});

test("a thread post splits only at a cursor inside its text, and the ends cannot be moved past", () => {
  show([post("First line"), post("Second"), post("Third"), post("  ")], { carets: { 0: 5, 1: 0, 2: 5, 3: 1 } });
  expect(disabled("split")).toEqual([false, true, true, true]);
  expect(disabled("Move up")).toEqual([true, false, false, false]);
  expect(disabled("Move down")).toEqual([false, false, false, true]);
  expect(disabled("merge ↓")).toEqual([false, false, false, true]);
  press("split");
  expect(actions.splitPost).toHaveBeenCalledExactlyOnceWith(0);
  press("Move up", 2);
  press("Move down", 1);
  expect(actions.movePost.mock.calls).toEqual([[2, 1], [1, 2]]);
});

test("a post carries four images, or one clip, or a poll, and says which rule stopped it", () => {
  const poll = { options: ["Yes", "No"], duration: "1d" as const };
  const add = () => ["+image", "+gif", "+generate", "+poll"].map((name) => !disabled(name)[0]);
  show([post("")]);
  expect(add()).toEqual([true, true, true, true]);
  act(() => renderer.unmount());
  show([post("", { media: [image()] })]);
  expect(add()).toEqual([true, false, true, false]);
  act(() => renderer.unmount());
  show([post("", { media: [image(), image(), image(), image()] })]);
  expect(add()).toEqual([false, false, false, false]);
  expect(buttons("+image")[0].props.title).toBe("4 images max");
  act(() => renderer.unmount());
  show([post("", { poll })]);
  expect(add()).toEqual([false, false, false, false]);
  expect(buttons("+image")[0].props.title).toBe("Polls can't carry media");
  expect(buttons("+poll")[0].props.title).toBe("One poll per post");
});

test("a poll keeps two to four options", () => {
  const poll = (...options: string[]) => [post("", { poll: { options, duration: "1d" } })];
  show(poll("Yes", "No"));
  expect(disabled("Remove option")).toEqual([true, true]);
  press("Add option");
  expect(actions.addPollOption).toHaveBeenCalledExactlyOnceWith(0);
  act(() => renderer.unmount());
  show(poll("a", "b", "c", "d"));
  expect(buttons("Add option")).toHaveLength(0);
  press("Remove option", 2);
  expect(actions.removePollOption).toHaveBeenCalledExactlyOnceWith(0, 2);
});

test("an image without a description is marked, and a written one is to be reviewed", () => {
  show([post("", { media: [image({ alt: "  " }), image({ altAuto: true, origin: "generated", prompt: "basil" })] })]);
  const alts = renderer.root.findAll((node) => node.type === "input" && node.props["aria-label"] === "Alt text");
  expect(alts.map((alt) => alt.props["data-missing"])).toEqual(["true", "false"]);
  expect(textContent(renderer.toJSON())).toContain("auto · review");
  press("regenerate");
  expect(actions.openGenerate).toHaveBeenCalledExactlyOnceWith({ target: 0, kind: "image", preset: "16:9", prompt: "basil", replaceIndex: 1 });
});

test("generating needs a prompt, and another kind starts from a size it has", () => {
  const generate: XGenerateState = { target: 0, kind: "image", preset: "1:1", prompt: "  " };
  show([post("")], { generate });
  expect(disabled("Generate")).toEqual([true]);
  act(() => renderer.root.findByType(Segmented).props.onChange("video"));
  expect(actions.updateGenerate).toHaveBeenCalledExactlyOnceWith({ kind: "video", preset: "v16:9" });
  act(() => renderer.unmount());
  show([post("", { media: [image()] })], { generate: { ...generate, kind: "gif", preset: "g1:1", prompt: "basil", replaceIndex: 0 } });
  press("Regenerate");
  expect(actions.runGenerate).toHaveBeenCalledOnce();
  press("convert the attached png → gif");
  expect(actions.convertToGif).toHaveBeenCalledExactlyOnceWith(0, 0);
  expect(actions.closeGenerate).toHaveBeenCalledOnce();
});

test("dragging one post onto another moves it there, and a drop from elsewhere moves nothing", () => {
  show([post("First"), post("Second"), post("Third")]);
  const event = () => ({ preventDefault: vi.fn(), dataTransfer: { effectAllowed: "" } });
  const article = (index: number) => renderer.root.findAllByType("article")[index].props;
  act(() => article(1).onDrop(event()));
  expect(actions.movePost).not.toHaveBeenCalled();
  act(() => article(0).onDragStart(event()));
  act(() => article(2).onDrop(event()));
  expect(actions.movePost).toHaveBeenCalledExactlyOnceWith(0, 2);
});

test("a post that is out of the person's hands can be read but not changed", () => {
  show([post("First", { media: [image({ origin: "generated" })] }), post("Second", { poll: { options: ["a", "b", "c"], duration: "1d" } }), post("Third")], { carets: { 0: 2 }, editable: false });
  const enabled = renderer.root.findAllByType("button").filter((button) => !button.props.disabled);
  expect(enabled.map((button) => button.props["aria-label"] ?? textContent(button))).toEqual([]);
  expect(renderer.root.findByType(StandardSelect).props.disabled).toBe(true);
  const fields = renderer.root.findAll((node) => node.type === "input" || node.type === "textarea");
  expect(fields.every((field) => field.props.readOnly)).toBe(true);
  expect(renderer.root.findAllByType("article").map((article) => article.props.draggable)).toEqual([false, false, false]);
});

test("the poll's length is changed for the post it belongs to", () => {
  show([post("First"), post("Second", { poll: { options: ["a", "b"], duration: "1d" } })]);
  const next: XPollDuration = "7d";
  act(() => renderer.root.findByType(StandardSelect).props.onChange(next));
  expect(actions.setPollDuration).toHaveBeenCalledExactlyOnceWith(1, "7d");
});

const poll = (...options: string[]) => post("Vote", { poll: { options, duration: "1d" } });
/** Sends a drag event up from a poll option, the way the page does. */
function drag(name: "onDragStart" | "onDrop" | "onDragEnd", from: ReactTestInstance) {
  let stopped = false;
  const event = { preventDefault() {}, stopPropagation() { stopped = true; }, dataTransfer: { effectAllowed: "" } };
  act(() => {
    for (let node: ReactTestInstance | null = from; node && !stopped; node = node.parent) {
      if (typeof node.type === "string") node.props[name]?.(event);
    }
  });
}
const article = (index: number) => renderer.root.findAllByType("article")[index];
const option = (index: number, place: number) => article(index).findAll((node) => node.type === "div" && node.props.onDragStart)[place];

test("a poll option moves inside its own poll, and never moves a post or another poll", () => {
  show([poll("Red", "Blue"), poll("Tea", "Coffee")]);
  drag("onDragStart", option(0, 0));
  drag("onDrop", option(0, 1));
  expect(actions.reorderPollOption).toHaveBeenCalledExactlyOnceWith(0, 0, 1);
  drag("onDragStart", option(0, 0));
  drag("onDrop", option(1, 1));
  expect(actions.reorderPollOption).toHaveBeenCalledOnce();
  expect(actions.movePost).not.toHaveBeenCalled();
});

test("a post can still be dropped on another post's poll after an option was let go elsewhere", () => {
  show([poll("Red", "Blue"), poll("Tea", "Coffee")]);
  drag("onDragStart", option(1, 0));
  drag("onDragEnd", option(1, 0));
  drag("onDragStart", article(0));
  drag("onDrop", option(1, 1));
  expect(actions.movePost).toHaveBeenCalledExactlyOnceWith(0, 1);
  expect(actions.reorderPollOption).not.toHaveBeenCalled();
});
