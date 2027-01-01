import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useAttachmentStaging } from "./use-attachment-staging";
import { fileToAttachment } from "./chat-attachments";
vi.mock("@/lib/chat-attachments", async (original) => ({
  ...await original(), fileToAttachment: vi.fn(),
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let renderer!: ReactTestRenderer;
let staging!: ReturnType<typeof useAttachmentStaging>;
function Probe() { staging = useAttachmentStaging(); return null; }
const file = (name: string) => new File(["evidence"], name, { type: "text/plain" });
const captured = (f: File) => ({ id: f.name, name: f.name, type: f.type, text: "evidence", size: f.size });
const image = (name: string) => new File(["image"], name, { type: "image/png" });
beforeEach(async () => {
  vi.stubGlobal("window", new EventTarget());
  vi.mocked(fileToAttachment).mockReset().mockImplementation(async (f) => captured(f));
  await act(async () => { renderer = create(createElement(Probe)); });
});
afterEach(async () => { await act(async () => renderer.unmount()); vi.unstubAllGlobals(); });
test("one unreadable file does not discard readable siblings or escape as an unhandled rejection", async () => {
  vi.mocked(fileToAttachment).mockImplementation(async (f) => {
    if (f.name === "bad.txt") throw new Error("file read failed");
    return captured(f);
  });
  await act(async () => staging.addFiles([file("good.txt"), file("bad.txt")]));
  expect(staging.attachments.map(f => f.name)).toEqual(["good.txt"]);
  expect(staging.notice).toMatch(/bad.txt.*couldn.t be read/i);
  expect(staging.isReading).toBe(false);
});
test("oversized files without a payload are not staged as successfully attached", async () => {
  vi.mocked(fileToAttachment).mockResolvedValue({ id: "large", name: "large.png", size: 6000000, truncated: true });
  await act(async () => staging.addFiles([file("large.png")]));
  expect(staging.attachments).toEqual([]);
  expect(staging.notice).toMatch(/large.png.*too large/i);
});
test("overlapping reads reserve slots so the ten-file limit cannot be exceeded", async () => {
  const { promise: gate, resolve: release } = Promise.withResolvers<void>();
  vi.mocked(fileToAttachment).mockImplementation(async f => { await gate; return captured(f); });
  let first!: Promise<void>, second!: Promise<void>;
  await act(async () => {
    first = staging.addFiles(Array.from({ length: 9 }, (_, i) => file(`first-${i}.txt`)));
    second = staging.addFiles(Array.from({ length: 9 }, (_, i) => file(`second-${i}.txt`)));
  });
  expect(staging.isReading).toBe(true);
  expect(fileToAttachment).toHaveBeenCalledTimes(10);
  await act(async () => { release(); await Promise.all([first, second]); });
  expect(staging.attachments).toHaveLength(10);
  expect(staging.notice).toMatch(/10 other files/);
});
test("fifty images can stage while non-image files remain capped at ten", async () => {
  await act(async () => staging.addFiles(Array.from({ length: 51 }, (_, i) => image(`image-${i}.png`))));
  expect(staging.attachments).toHaveLength(50);
  expect(staging.notice).toMatch(/50 images/);
  await act(async () => staging.clearAttachments());
  await act(async () => staging.addFiles(Array.from({ length: 11 }, (_, i) => file(`file-${i}.txt`))));
  expect(staging.attachments).toHaveLength(10);
  await act(async () => staging.addFiles(Array.from({ length: 40 }, (_, i) => image(`mixed-${i}.png`))));
  expect(staging.attachments).toHaveLength(50);
});
test("clearing staging invalidates outstanding reads without resurrecting old attachments", async () => {
  const { promise: gate, resolve: release } = Promise.withResolvers<void>();
  vi.mocked(fileToAttachment).mockImplementation(async f => { await gate; return captured(f); });
  let pending!: Promise<void>;
  await act(async () => { pending = staging.addFiles([file("old.txt")]); });
  await act(async () => staging.clearAttachments());
  await act(async () => { release(); await pending; });
  expect(staging.attachments).toEqual([]);
  expect(staging.isReading).toBe(false);
});
test("an unsent message's files come back beside newer ones, within the limits, and lost ones are named", async () => {
  await act(async () => staging.addFiles([file("newer.txt")]));
  let lost!: string[];
  await act(async () => { lost = staging.restoreAttachments([
    { name: "facts.txt", type: "text/plain", text: "two facts" },
    { name: "empty.txt", type: "text/plain", text: "" },
    { name: "gone.png", type: "image/png" },
    { name: "kept.png", type: "image/png", storedId: "id.png" },
    ...Array.from({ length: 8 }, (_, i) => ({ name: `more-${i}.txt`, type: "text/plain", text: "x" })),
  ]); });
  expect(lost).toEqual(["gone.png", "more-7.txt"]);
  expect(staging.attachments.slice(0, 4).map(f => f.name)).toEqual(["newer.txt", "facts.txt", "empty.txt", "kept.png"]);
  expect(new Set(staging.attachments.map(f => f.id)).size).toBe(staging.attachments.length);
});
