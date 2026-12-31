import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fitScale,
  layoutPages,
  nextZoom,
  offsetOf,
  pageAt,
  pagesNear,
  pdfProblem,
  placeAt,
} from "./pdf-attachment.ts";

const LETTER = { width: 816, height: 1056 };

test("pages stack with a gap, each at its own size", () => {
  const layout = layoutPages([LETTER, { width: 1056, height: 816 }, LETTER], 0.5, 10);
  assert.deepEqual(layout.pages.map((page) => page.top), [10, 548, 966]);
  assert.deepEqual(layout.pages.map((page) => page.height), [528, 408, 528]);
  assert.equal(layout.height, 1504, "a gap closes the last page too");
  assert.equal(layout.width, 528, "the widest page sets the width");
});

test("a page fits the window, and never opens larger than life", () => {
  assert.equal(fitScale([LETTER], 408), 0.5);
  assert.equal(fitScale([LETTER], 1600), 1);
  assert.equal(fitScale([LETTER, { width: 1632, height: 1056 }], 816), 0.5, "the widest page decides");
  assert.equal(fitScale([LETTER], 0), 1, "an unmeasured window is not a zero-size page");
});

test("zoom steps move from the size on screen, and stop at the ends", () => {
  assert.equal(nextZoom(0.43, 1), 0.5);
  assert.equal(nextZoom(0.43, -1), 0.25);
  assert.equal(nextZoom(1, 1), 1.25);
  assert.equal(nextZoom(1, -1), 0.75);
  assert.equal(nextZoom(3, 1), null);
  assert.equal(nextZoom(0.25, -1), null);
});

test("only pages near the window are drawn", () => {
  const layout = layoutPages(Array.from({ length: 200 }, () => LETTER), 1, 10);
  assert.deepEqual(pagesNear(layout, 0, 800), { first: 0, last: 1 });
  const middle = pagesNear(layout, 100 * 1066, 800);
  assert.ok(middle.first >= 98 && middle.last <= 102, JSON.stringify(middle));
  assert.equal(pagesNear(layout, layout.height, 800).last, 199);
  assert.deepEqual(pagesNear(layoutPages([], 1, 10), 0, 800), { first: 0, last: -1 });
});

test("the page count names the page in the middle of the window", () => {
  const layout = layoutPages([LETTER, LETTER, LETTER], 1, 10);
  assert.equal(pageAt(layout, 0, 800), 0);
  assert.equal(pageAt(layout, 700, 800), 1, "page two covers the middle");
  assert.equal(pageAt(layout, layout.height, 800), 2);
});

test("your place is kept when the pages change size", () => {
  const before = layoutPages([LETTER, LETTER, LETTER], 1, 10);
  const place = placeAt(before, 10 + 1056 + 10 + 528);
  assert.deepEqual(place, { page: 1, part: 0.5 });
  const after = layoutPages([LETTER, LETTER, LETTER], 2, 10);
  assert.equal(offsetOf(after, place), 10 + 2112 + 10 + 1056);
  assert.equal(offsetOf(after, placeAt(before, 0)), 0, "the top stays the top");
});

test("a problem says what is wrong, and offers Try again only when it can help", () => {
  const named = (name: string, extra: object = {}) => Object.assign(new Error("https://secret/path"), { name }, extra);
  assert.deepEqual(pdfProblem(named("PasswordException")), {
    message: "This PDF needs a password. Download it to open it in another app.", retry: false,
  });
  assert.deepEqual(pdfProblem(named("InvalidPDFException")), {
    message: "This PDF is damaged, so its pages can’t be shown.", retry: false,
  });
  assert.deepEqual(pdfProblem(named("PdfUnavailable", { status: 404 })), {
    message: "Cave no longer has a copy of this PDF. Attach it again to read it here.", retry: false,
  });
  assert.deepEqual(pdfProblem(named("PdfUnavailable", { status: 403 })), {
    message: "Open this PDF on the computer that runs Cave.", retry: false,
  }, "a phone is not told that a saved file is gone");
  assert.equal(pdfProblem(named("PdfUnavailable", { status: 500 })).retry, true);
  assert.equal(pdfProblem(new TypeError("Failed to fetch")).retry, true);
  for (const name of ["PasswordException", "Whatever"]) {
    assert.doesNotMatch(pdfProblem(named(name)).message, /secret/, "the raw reason stays out of the message");
  }
});
