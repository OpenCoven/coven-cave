// @ts-nocheck
// Behavioral tests for GET /api/chat/attachment — the durable half of
// "attached images survive a reload" (cave-cysu4). The store root is read at
// call time from COVEN_CAVE_CHAT_ATTACHMENTS_DIR, but route.ts pulls in the
// api-security gate at module load, so the env is set before the dynamic
// import to keep every path inside the temp dir.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, symlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = mkdtempSync(join(tmpdir(), "chat-attachment-route-"));
const OUTSIDE = mkdtempSync(join(tmpdir(), "chat-attachment-route-outside-"));
process.env.COVEN_CAVE_CHAT_ATTACHMENTS_DIR = ROOT;

const { GET } = await import("./route.ts");
const { saveChatFileAttachment, saveChatImageAttachment, saveChatMediaAttachment } =
  await import("@/lib/server/chat-attachment-store");

after(() => {
  rmSync(ROOT, { recursive: true, force: true });
  rmSync(OUTSIDE, { recursive: true, force: true });
});

const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

/** A loopback request, which is what the local-origin gate expects. */
function localRequest(query: string): Request {
  return new Request(`http://127.0.0.1:3000/api/chat/attachment?${query}`, {
    headers: { host: "127.0.0.1:3000" },
  });
}

test("a stored image is served with its own bytes and mime type", async () => {
  const storedId = await saveChatImageAttachment(
    `data:image/png;base64,${PIXEL.toString("base64")}`,
    "image/png",
  );
  assert.ok(storedId, "the store minted an id");

  const res = await GET(localRequest(`id=${encodeURIComponent(storedId)}`));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/png");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("content-length"), String(PIXEL.byteLength));
  assert.match(res.headers.get("cache-control") ?? "", /private/);
  // User-supplied bytes must not be able to pull subresources if the URL is
  // ever opened directly (an SVG attachment is still markup).
  assert.match(res.headers.get("content-security-policy") ?? "", /default-src 'none'/);

  const body = Buffer.from(await res.arrayBuffer());
  assert.deepEqual(body, PIXEL, "the served bytes are the stored bytes");
});

test("a stored media attachment is served for inline playback", async () => {
  // Bigger than the 5MB image cap — proves the read path uses the media cap.
  const clip = Buffer.alloc(6 * 1024 * 1024, 9);
  const storedId = await saveChatMediaAttachment(
    `data:video/mp4;base64,${clip.toString("base64")}`,
    "video/mp4",
  );
  assert.ok(storedId, "the store minted a media id");

  const res = await GET(localRequest(`id=${encodeURIComponent(storedId)}`));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "video/mp4");
  assert.equal(res.headers.get("content-length"), String(clip.byteLength));
  const body = Buffer.from(await res.arrayBuffer());
  assert.deepEqual(body, clip, "the served bytes are the stored bytes");
});

test("a stored source file is forced to download", async () => {
  const source = Buffer.from("<script>throw new Error('must not execute')</script>");
  const storedId = await saveChatFileAttachment(
    `data:text/html;base64,${source.toString("base64")}`,
    "text/html",
    "Components.html",
  );
  assert.ok(storedId, "the store minted a source-file id");

  const res = await GET(localRequest(`id=${encodeURIComponent(storedId)}`));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "text/html");
  assert.equal(res.headers.get("content-disposition"), "attachment");
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), source);
});

test("a kept PDF comes back whole, and never opens as a page of its own", async () => {
  const source = Buffer.from("%PDF-1.4 example");
  const storedId = await saveChatFileAttachment(
    `data:application/pdf;base64,${source.toString("base64")}`, "application/pdf", "brief.pdf",
  );
  assert.ok(storedId, "the store minted a PDF id");
  const res = await GET(localRequest(`id=${encodeURIComponent(storedId)}`));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/pdf");
  assert.equal(res.headers.get("content-disposition"), "attachment");
  assert.match(res.headers.get("content-security-policy") ?? "", /sandbox/);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), source);
});

test("a non-local request is refused before the store is touched", async () => {
  const res = await GET(
    new Request("http://cave.example.com/api/chat/attachment?id=x", {
      headers: { host: "cave.example.com", origin: "http://evil.example.com" },
    }),
  );
  assert.equal(res.status, 403);
});

/** What proxy.ts passes on once a paired phone's credential has been checked. */
function phoneRequest(id: string): Request {
  return new Request(`https://cave.example.test/api/chat/attachment?id=${encodeURIComponent(id)}`, {
    headers: { host: "cave.example.test", "x-coven-cave-mobile-access": "1" },
  });
}

test("a paired phone can read a kept PDF, and no other kind of attachment", async () => {
  const pdf = Buffer.from("%PDF-1.4 for the phone");
  const pdfId = await saveChatFileAttachment(
    `data:application/pdf;base64,${pdf.toString("base64")}`, "application/pdf", "brief.pdf",
  );
  const res = await GET(phoneRequest(pdfId));
  assert.equal(res.status, 200);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), pdf);

  const page = await saveChatFileAttachment("data:text/html;base64,PGI+", "text/html", "page.html");
  const image = await saveChatImageAttachment(`data:image/png;base64,${PIXEL.toString("base64")}`, "image/png");
  for (const id of [page, image, "../../secret.pdf", "secret.pdf"]) {
    assert.equal((await GET(phoneRequest(id))).status, 403, id);
  }
});

test("a PDF is still refused to a request the phone check has not passed", async () => {
  const id = await saveChatFileAttachment("data:application/pdf;base64,JVBERg==", "application/pdf", "a.pdf");
  const res = await GET(new Request(`https://cave.example.test/api/chat/attachment?id=${id}`, {
    headers: { host: "cave.example.test" },
  }));
  assert.equal(res.status, 403);
});

test("ids the store could not have minted are a path-deny", async () => {
  for (const bad of ["", "..%2F..%2Fetc%2Fpasswd", "not-a-uuid.png", "x".repeat(200)]) {
    const res = await GET(localRequest(`id=${bad}`));
    assert.equal(res.status, 403, `rejects ${JSON.stringify(bad)}`);
    assert.match((await res.json()).error, /path not allowed/);
  }
});

test("a well-formed id with nothing behind it is a 404", async () => {
  const res = await GET(localRequest("id=11111111-2222-4333-8444-555555555555.png"));
  assert.equal(res.status, 404);
});

test("a symlink planted in the store is not served", async () => {
  const secret = join(OUTSIDE, "secret.png");
  writeFileSync(secret, "not yours");
  const linkId = "5b1f0e64-6b0e-4b6b-9f3a-0d1c2e3f4a5b.png";
  symlinkSync(secret, join(ROOT, linkId));
  const res = await GET(localRequest(`id=${linkId}`));
  assert.equal(res.status, 404, "a symlinked entry is refused, not dereferenced");
  const body = await res.text();
  assert.ok(!body.includes("not yours"), "the linked file's contents never leave the store");
});

console.log("chat/attachment route.test.ts: ok");
