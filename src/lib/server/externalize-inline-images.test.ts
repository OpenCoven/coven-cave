import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ChatAttachment } from "../chat-attachments.ts";

const home = mkdtempSync(path.join(tmpdir(), "inline-images-"));
process.env.HOME = home;
process.env.COVEN_HOME = path.join(home, ".coven");
process.env.COVEN_CAVE_HOME = path.join(home, ".coven", "cave");
const { externalizeInlineImages } = await import("./externalize-inline-images.ts");
test.after(() => rmSync(home, { recursive: true, force: true }));

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const picture = (over: Partial<ChatAttachment> = {}) => ({ name: "dot.png", dataUrl: PNG, ...over }) as ChatAttachment;

test("a picture moves out of the chat and keeps its name", async () => {
  const turns = [{}, { attachments: [picture()] }];
  const created: string[] = [];
  assert.equal(await externalizeInlineImages(turns, created), 1);
  const [saved] = turns[1].attachments!;
  assert.equal(saved.dataUrl, undefined);
  assert.equal(saved.name, "dot.png");
  assert.equal(saved.mimeType, "image/png");
  assert.deepEqual(created, [saved.storedId]);
  assert.ok(existsSync(home));
  assert.equal(await externalizeInlineImages(turns), 0, "a second save moves nothing");
});

test("what the store cannot take stays in the chat", async () => {
  const kept = [picture({ dataUrl: "data:text/html;base64,PGI+" }), picture({ dataUrl: "broken" }), { name: "notes.txt", text: "hi" } as unknown as ChatAttachment];
  const attachments = [...kept];
  assert.equal(await externalizeInlineImages([{ attachments }]), 0);
  assert.deepEqual(attachments, kept);
});
