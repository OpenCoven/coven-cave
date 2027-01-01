import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { test } from "vitest";
import type { Block } from "@create-markdown/core";
import { paragraph } from "@create-markdown/core";
import { DocumentReader, type DocumentReaderDocument } from "./document-reader.tsx";
import { MarkdownReaderBlock } from "./document-reader-markdown.tsx";
import {
  READER_MEASURE_MAX_PX,
  READER_MEASURE_MIN_PX,
  READER_MEASURE_STEP_PX,
} from "@/lib/reader-measure.ts";
import { testWindow } from "../../tests/fixtures/memory-storage.ts";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const doc: DocumentReaderDocument<Block, Block> = {
  title: "Wide document",
  lede: paragraph("An introduction."),
  sections: [{ id: "s1", heading: "First", level: 2, blocks: [paragraph("Body.")] }],
};

async function mount(props: Record<string, unknown> = {}, options: { columnWidth?: number } = {}) {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      createElement(DocumentReader<Block, Block>, {
        document: doc,
        navigation: "none",
        renderLede: (lede) => createElement(MarkdownReaderBlock, { block: lede, blockKey: "lede" }),
        renderBlock: (block, key) => createElement(MarkdownReaderBlock, { block, blockKey: key }),
        ...props,
      }),
      options.columnWidth == null
        ? undefined
        : {
            // Give the prose column a rendered box, as the browser would.
            createNodeMock: (element) =>
              typeof element.props.className === "string" &&
              element.props.className.includes("document-reader__column")
                ? { getBoundingClientRect: () => ({ width: options.columnWidth }) }
                : null,
          },
    );
  });
  return renderer;
}

const readerRoot = (renderer: ReactTestRenderer) =>
  renderer.root.find(
    (node) =>
      typeof node.props.className === "string" &&
      node.props.className.split(" ").includes("document-reader"),
  );

const handles = (renderer: ReactTestRenderer) =>
  renderer.root.findAll(
    (node) => node.type === "div" && node.props.role === "separator" && node.props["aria-label"] === "Reading width",
  );

const measure = (renderer: ReactTestRenderer) =>
  readerRoot(renderer).props.style["--document-reader-prose-measure"];

const track = (renderer: ReactTestRenderer) =>
  renderer.root.find(
    (node) => node.type === "div" && node.props.className === "document-reader__measure-track",
  );

const css = (px: number) => `min(${px}px, 96rem)`;

const key = (k: string, shiftKey = false) => ({
  key: k,
  shiftKey,
  preventDefault() {},
  stopPropagation() {},
});

test("readers that do not opt in keep their fixed measure and render no handle", async () => {
  const renderer = await mount();
  assert.equal(handles(renderer).length, 0);
  assert.equal(readerRoot(renderer).props.className.includes("document-reader--resizable"), false);
  assert.equal(measure(renderer), undefined);
  await act(async () => renderer.unmount());
});

test("an opted-in reader exposes a keyboard-operable width separator", async () => {
  const renderer = await mount({ resizeKey: "test-surface" });
  const [handle] = handles(renderer);
  assert.ok(handle, "the separator renders");
  assert.ok(readerRoot(renderer).props.className.includes("document-reader--resizable"));
  assert.equal(handle.props["aria-orientation"], "vertical");
  assert.equal(handle.props.tabIndex, 0);
  assert.equal(handle.props["aria-valuemin"], READER_MEASURE_MIN_PX);
  assert.equal(handle.props["aria-valuemax"], READER_MEASURE_MAX_PX);
  assert.equal(handle.props["aria-valuetext"], "Preset width");
  assert.equal(measure(renderer), undefined, "no custom width until the person resizes");

  await act(async () => handle.props.onKeyDown(key("ArrowLeft")));
  assert.equal(measure(renderer), css(READER_MEASURE_MAX_PX - READER_MEASURE_STEP_PX));
  assert.equal(handles(renderer)[0].props["aria-valuetext"], `${READER_MEASURE_MAX_PX - READER_MEASURE_STEP_PX} pixels`);

  await act(async () => handles(renderer)[0].props.onKeyDown(key("Home")));
  assert.equal(measure(renderer), css(READER_MEASURE_MIN_PX));

  await act(async () => handles(renderer)[0].props.onKeyDown(key("End")));
  assert.equal(measure(renderer), css(READER_MEASURE_MAX_PX), "End widens to the 96rem cap");

  await act(async () => handles(renderer)[0].props.onKeyDown(key("Enter")));
  assert.equal(measure(renderer), undefined, "Enter hands the width back to the preset");

  let prevented = false;
  await act(async () =>
    handles(renderer)[0].props.onKeyDown({ ...key("e"), preventDefault: () => (prevented = true) }),
  );
  assert.equal(prevented, false, "non-resize keys keep their reader meaning (E to edit)");
  await act(async () => renderer.unmount());
});

test("dragging the column edge resizes a centered column and double-click resets", async () => {
  const renderer = await mount({ resizeKey: "test-surface" });
  await act(async () => handles(renderer)[0].props.onKeyDown(key("Home")));

  const target = { setPointerCapture() {}, releasePointerCapture() {} };
  const pointer = (clientX: number) => ({
    button: 0,
    pointerId: 7,
    clientX,
    currentTarget: target,
    preventDefault() {},
  });

  await act(async () => track(renderer).props.onPointerDown(pointer(500)));
  assert.equal(track(renderer).props["data-dragging"], "");
  await act(async () => track(renderer).props.onPointerMove(pointer(600)));
  assert.equal(measure(renderer), css(READER_MEASURE_MIN_PX + 200), "a 100px edge move widens by 200px");
  await act(async () => track(renderer).props.onPointerUp(pointer(650)));
  assert.equal(measure(renderer), css(READER_MEASURE_MIN_PX + 300));
  assert.equal(track(renderer).props["data-dragging"], undefined);

  // A stray move after release does nothing.
  await act(async () => track(renderer).props.onPointerMove(pointer(900)));
  assert.equal(measure(renderer), css(READER_MEASURE_MIN_PX + 300));

  await act(async () => track(renderer).props.onDoubleClick());
  assert.equal(measure(renderer), undefined);
  await act(async () => renderer.unmount());
});

test("resizing starts from the rendered column when a saved width no longer fits", async () => {
  // A wide saved width, then a narrower pane (window narrowed, focus ended):
  // the column renders at 800px while 1536px is still saved.
  const renderer = await mount({ resizeKey: "test-surface" }, { columnWidth: 800 });
  await act(async () => handles(renderer)[0].props.onKeyDown(key("End")));
  assert.equal(measure(renderer), css(READER_MEASURE_MAX_PX));

  await act(async () => handles(renderer)[0].props.onKeyDown(key("ArrowLeft")));
  assert.equal(measure(renderer), css(800 - READER_MEASURE_STEP_PX), "the first ArrowLeft visibly narrows the column");

  const target = { setPointerCapture() {}, releasePointerCapture() {} };
  const pointer = (clientX: number) => ({ button: 0, pointerId: 3, clientX, currentTarget: target, preventDefault() {} });
  await act(async () => track(renderer).props.onPointerDown(pointer(1000)));
  await act(async () => track(renderer).props.onPointerUp(pointer(950)));
  assert.equal(measure(renderer), css(700), "a 50px drag narrows from the 800px on screen, not the saved width");
  await act(async () => renderer.unmount());
});

test("the resize bound follows screen magnification without touching the saved width", async () => {
  const listeners = new Map<string, () => void>();
  let fontPx = 16;
  const previousWindow = globalThis.window;
  globalThis.window = testWindow({
    addEventListener: (type: string, fn: () => void) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
    getComputedStyle: () => ({ fontSize: `${fontPx}px`, paddingLeft: "0px", paddingRight: "0px" }),
    document: { documentElement: {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  });
  try {
    const renderer = await mount({ resizeKey: "test-surface" });
    assert.equal(handles(renderer)[0].props["aria-valuemax"], 1536);
    await act(async () => handles(renderer)[0].props.onKeyDown(key("Home")));

    fontPx = 20; // 125% magnification
    await act(async () => listeners.get("cave:screen-scale-change")!());
    assert.equal(handles(renderer)[0].props["aria-valuemax"], 1920, "96rem at the magnified root");
    assert.equal(measure(renderer), css(READER_MEASURE_MIN_PX), "the saved width is untouched");

    await act(async () => handles(renderer)[0].props.onKeyDown(key("End")));
    assert.equal(measure(renderer), css(1920), "End reaches the new cap");
    await act(async () => renderer.unmount());
    assert.equal(listeners.has("cave:screen-scale-change"), false, "the listener is removed on unmount");
  } finally {
    globalThis.window = previousWindow;
  }
});

test("choosing a width preset or resetting preferences drops the custom width", () => {
  const source = readFileSync(new URL("./document-reader.tsx", import.meta.url), "utf8");
  assert.match(
    source,
    /const applyWidthPreset = \(level: ReadingWidth\) => \{\s*if \(resizeKey\) commitMeasure\(null\);\s*applyReadingWidth\(level\);/,
  );
  assert.match(source, /preferenceGroup\("Width", READING_WIDTH_OPTIONS, reading\.width, READING_LABELS\.width, applyWidthPreset\)/);
  assert.match(source, /const resetReadingPreferences = \(\) => \{\s*if \(resizeKey\) commitMeasure\(null\);/);
});

test("the edge is a full-height drag track with a sticky, always-visible grip", () => {
  const sheet = readFileSync(new URL("../styles/grimoire-launcher.css", import.meta.url), "utf8");
  const rootCss = readFileSync(new URL("../styles/document-reader.css", import.meta.url), "utf8");
  assert.doesNotMatch(rootCss, /document-reader__measure-/, "the root-loaded reader sheet stays unchanged");
  assert.match(sheet, /\.document-reader--resizable \.document-reader__column\s*\{\s*position: relative;/);
  assert.match(sheet, /\.document-reader__measure-track\s*\{[\s\S]*?top: 0;\s*bottom: 0;[\s\S]*?cursor: col-resize;[\s\S]*?touch-action: none;/);
  assert.match(
    sheet,
    /\.document-reader__measure-grip\s*\{\s*position: sticky;/,
    "a sticky grip stays in view, so keyboard focus never scrolls the document",
  );
  assert.match(sheet, /\.document-reader__measure-grip:focus-visible::before\s*\{[\s\S]*?opacity: 1;/);
  assert.match(
    sheet,
    /@container document-reader \(max-width: 40rem\)\s*\{\s*\.document-reader__measure-track\s*\{\s*display: none;/,
  );
  assert.match(sheet, /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.document-reader__measure-track::after,\s*\.document-reader__measure-grip::before\s*\{\s*transition: none;/);
});

test("a stored width is applied through the 96rem cap", () => {
  const source = readFileSync(new URL("./document-reader.tsx", import.meta.url), "utf8");
  assert.match(source, /"--document-reader-prose-measure": readerMeasureCss\(customMeasure\)/);
  assert.match(source, /readerMeasureMaxPx\(Number\.parseFloat\(window\.getComputedStyle\(window\.document\.documentElement\)\.fontSize\)\)/);
});
