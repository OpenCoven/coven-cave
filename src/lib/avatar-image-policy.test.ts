import assert from "node:assert/strict";
import test from "node:test";

import { avatarImageRejection } from "./avatar-image-policy.ts";

const image = (mime: string, bytes: number) => ({
  mime,
  dataUrl: `data:${mime};base64,${"A".repeat(Math.ceil(bytes / 3) * 4)}`,
});
const TWO_MB = 2 * 1024 * 1024;

test("each listed picture type is accepted up to a full 2 MB", () => {
  for (const mime of ["image/png", "image/jpeg", "image/webp", "image/svg+xml"]) {
    assert.equal(avatarImageRejection(image(mime, TWO_MB)), null, mime);
  }
});

test("a picture over 2 MB is refused for its size", () => {
  assert.match(avatarImageRejection(image("image/png", TWO_MB + 1024)) ?? "", /too large.*2MB/);
});

test("other file types are refused by name, even when small", () => {
  for (const mime of ["image/gif", "text/html", "IMAGE/PNG", ""]) {
    assert.match(avatarImageRejection(image(mime, 10)) ?? "", /Unsupported format/, mime);
  }
});
