import assert from "node:assert/strict";
import test from "node:test";

import { paletteLinkSave, paletteLinkSaveOutcome, paletteLinkSaveRow } from "./palette-save-links.ts";

test("a pasted link leads, and words beside it keep the other rows first", () => {
  assert.deepEqual(paletteLinkSave("https://example.com/post"), {
    urls: ["https://example.com/post"], found: 1, command: false, leads: true,
  });
  assert.deepEqual(paletteLinkSave("  https://a.dev/x, https://b.dev/y  ")?.urls, ["https://a.dev/x", "https://b.dev/y"]);
  assert.equal(paletteLinkSave("https://a.dev/x https://b.dev/y")?.leads, true);
  const mixed = paletteLinkSave("read this https://example.com/post later");
  assert.equal(mixed?.leads, false);
  assert.deepEqual(mixed?.urls, ["https://example.com/post"]);
});

test("plain text and local addresses are not links to save", () => {
  assert.equal(paletteLinkSave("release notes"), null);
  assert.equal(paletteLinkSave("example.com"), null);
  assert.equal(paletteLinkSave("http://localhost:3000/x"), null);
  assert.equal(paletteLinkSave(""), null);
});

test("/save and /link carry their links; bare /save asks for one", () => {
  assert.deepEqual(paletteLinkSave("/save https://example.com/post"), {
    urls: ["https://example.com/post"], found: 1, command: true, leads: true,
  });
  assert.deepEqual(paletteLinkSave("/LINK https://example.com/a")?.urls, ["https://example.com/a"]);
  assert.deepEqual(paletteLinkSave("/save"), { urls: [], found: 0, command: true, leads: true });
  assert.deepEqual(paletteLinkSave("/save   ")?.urls, []);
  // Another command that starts the same way is not /save.
  assert.equal(paletteLinkSave("/saved"), null);
  assert.equal(paletteLinkSave("/sessions"), null);
});

test("an @ or key:value inside a link stays part of the link", () => {
  assert.deepEqual(paletteLinkSave("https://medium.com/@writer/a-post")?.urls, ["https://medium.com/@writer/a-post"]);
  assert.deepEqual(paletteLinkSave("https://example.com/search?type:task=1")?.urls, ["https://example.com/search?type:task=1"]);
});

test("one save takes fifty links and says when there were more", () => {
  const many = Array.from({ length: 63 }, (_, i) => `https://example.com/p/${i}`).join(" ");
  const save = paletteLinkSave(many)!;
  assert.equal(save.urls.length, 50);
  assert.equal(save.found, 63);
  assert.match(paletteLinkSaveRow(save).detail, /The first 50 of 63\.$/);
});

test("the row names what will be saved and where it goes", () => {
  assert.deepEqual(paletteLinkSaveRow(paletteLinkSave("/save")!), {
    title: "Save a link to the Research Desk",
    detail: "Paste a link after /save.",
  });
  const one = paletteLinkSaveRow(paletteLinkSave("https://github.com/OpenCoven/coven-cave")!);
  assert.equal(one.title, "Save to the Research Desk");
  assert.equal(one.detail, "OpenCoven/coven-cave · GitHub");
  const two = paletteLinkSaveRow(paletteLinkSave("https://github.com/a/b https://arxiv.org/abs/2401.00001")!);
  assert.equal(two.title, "Save 2 links to the Research Desk");
  assert.equal(two.detail, "GitHub, Papers.");
});

test("the outcome says saved, already saved, or why it failed", () => {
  assert.deepEqual(paletteLinkSaveOutcome(200, { ok: true, added: [{ category: "article", title: "A post · example.com" }], duplicates: [] }), {
    ok: true, title: "Saved to the Research Desk", body: "A post · example.com",
  });
  assert.deepEqual(paletteLinkSaveOutcome(200, { ok: true, added: [{ category: "github" }, { category: "paper" }], duplicates: ["x"] }), {
    ok: true, title: "Saved 2 links to the Research Desk", body: "GitHub, Papers · 1 already saved",
  });
  assert.deepEqual(paletteLinkSaveOutcome(200, { ok: true, added: [], duplicates: ["https://example.com"] }), {
    ok: true, title: "Already on the Research Desk",
  });
  assert.deepEqual(paletteLinkSaveOutcome(200, { ok: true, added: [], duplicates: [], invalid: ["nope"] }), {
    ok: false, message: "That link couldn’t be saved.",
  });
  assert.deepEqual(paletteLinkSaveOutcome(400, { ok: false, error: "too many links in one save (max 50)" }), {
    ok: false, message: "Couldn’t save: too many links in one save (max 50).",
  });
  assert.deepEqual(paletteLinkSaveOutcome(500, { ok: false, error: "failed to write the saved-links store" }), {
    ok: false, message: "Couldn’t save. Cave couldn’t update its saved links.",
  });
  assert.deepEqual(paletteLinkSaveOutcome(404, null), { ok: false, message: "Couldn’t save the link (HTTP 404)." });
});
