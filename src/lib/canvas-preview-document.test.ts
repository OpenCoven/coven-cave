import assert from "node:assert/strict";
import test from "node:test";
import { insertCanvasPreviewPreamble } from "./canvas-preview-document.ts";

const SETUP = "<script>setup()</script>";

test("setup goes after the doctype, so the page keeps standards mode", () => {
  assert.equal(insertCanvasPreviewPreamble("<!doctype html><html></html>", SETUP), `<!doctype html>${SETUP}<html></html>`);
  assert.equal(insertCanvasPreviewPreamble("\n <!-- note --> <!DOCTYPE HTML>\n<p>", SETUP), `\n <!-- note --> <!DOCTYPE HTML>${SETUP}\n<p>`);
});

test("without a whole leading doctype, setup goes first", () => {
  for (const html of ["<p>hi</p>", "", "<!doctype html", "<!-- never closed <!doctype html>", "<p></p><!doctype html>"]) {
    assert.equal(insertCanvasPreviewPreamble(html, SETUP), SETUP + html, html);
  }
});

test("a doctype inside a comment is not the page's doctype", () => {
  assert.equal(insertCanvasPreviewPreamble("<!-- <!doctype html> --><p>", SETUP), `${SETUP}<!-- <!doctype html> --><p>`);
});

test("no setup leaves the page as it was", () => {
  assert.equal(insertCanvasPreviewPreamble("<p>hi</p>", ""), "<p>hi</p>");
});
