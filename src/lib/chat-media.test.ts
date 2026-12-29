import assert from "node:assert/strict";
import { test } from "node:test";

import { coverTime, formatMediaTime, pictureFileName } from "./chat-media.ts";

test("a clip's length reads as minutes and seconds", () => {
  assert.equal(formatMediaTime(145.2), "2:25");
  assert.equal(formatMediaTime(3725), "1:02:05");
  assert.equal(formatMediaTime(0.3), "0:01");
  // A streamed recording doesn't know its length, so none is claimed.
  assert.equal(formatMediaTime(Infinity), null);
  assert.equal(formatMediaTime(Number.NaN), null);
});

test("the cover frame skips a blank opening without leaving a short clip", () => {
  assert.equal(coverTime(145), 3);
  assert.equal(coverTime(4), 1);
  assert.equal(coverTime(Infinity), 0);
});

test("a saved picture gets a usable file name", () => {
  const stored = "/api/chat/attachment?id=00000000-0000-4000-8000-000000000001.webp";
  assert.equal(pictureFileName("Launch poster", stored), "Launch poster.webp");
  assert.equal(pictureFileName("shot.png", stored), "shot.png");
  assert.equal(pictureFileName("a/b: c", "data:image/jpeg;base64,AA"), "a b c.jpg");
  assert.equal(pictureFileName("  ", "blob:x"), "picture");
});
