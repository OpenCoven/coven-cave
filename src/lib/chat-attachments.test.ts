// @ts-nocheck
import assert from "node:assert/strict";
import {
  attachmentMediaKind,
  buildPromptWithAttachments,
  cleanFileDataUrl,
  cleanImageDataUrl,
  fileToAttachment,
  isPdfAttachment,
  MAX_ATTACHMENT_FILE_BYTES,
  MAX_CHAT_ATTACHMENTS,
  MAX_CHAT_NON_IMAGE_ATTACHMENTS,
  normalizeChatAttachments,
  stripPreviewOnlyAttachmentFields,
  stripPreviewOnlyAttachmentFieldsKeepingImages,
} from "./chat-attachments.ts";

const attachments = normalizeChatAttachments([
  {
    name: "notes.md",
    type: "text/markdown",
    size: 42,
    text: "First line\nSecond line",
  },
  {
    name: "diagram.png",
    type: "image/png",
    size: 128,
  },
  {
    name: "../secret.txt",
    type: "text/plain",
    size: 12,
    text: "hidden",
  },
]);

assert.deepEqual(
  attachments.map((attachment) => attachment.name),
  ["notes.md", "diagram.png", "secret.txt"],
);

const manyImages = Array.from({ length: MAX_CHAT_ATTACHMENTS + 1 }, (_, index) => ({
  name: `image-${index}.png`, type: "image/png", size: 1,
  dataUrl: "data:image/png;base64,YQ==",
}));
assert.equal(normalizeChatAttachments(manyImages).length, 50);
assert.equal(normalizeChatAttachments(manyImages).at(-1)?.name, "image-49.png");
const mixedAttachments = [
  ...Array.from({ length: MAX_CHAT_NON_IMAGE_ATTACHMENTS + 1 }, (_, index) => ({
    name: `file-${index}.zip`, type: "application/zip", size: 1,
  })),
  ...manyImages.slice(0, MAX_CHAT_ATTACHMENTS - MAX_CHAT_NON_IMAGE_ATTACHMENTS - 1),
];
const normalizedMix = normalizeChatAttachments(mixedAttachments);
assert.equal(normalizedMix.filter((attachment) => attachment.type === "application/zip").length, 10);
assert.equal(normalizedMix.length, 49);

const prompt = buildPromptWithAttachments("Please review these.", attachments);

assert.match(prompt, /^Please review these\./);
assert.match(prompt, /Attached files:/);
assert.match(prompt, /1\. notes\.md \(text\/markdown, 42 B\)/);
assert.match(prompt, /```text\nFirst line\nSecond line\n```/);
// Image attachments never render the misleading "(content unavailable)" —
// without a delivered payload they get an explicit not-delivered notice.
assert.match(prompt, /2\. diagram\.png \(image\/png, 128 B\)\n\(image attachment was not delivered — payload missing or over the size limit\)/);
assert.doesNotMatch(prompt, /2\. diagram\.png[^\n]*\n\(content unavailable\)/);
assert.match(prompt, /3\. secret\.txt \(text\/plain, 12 B\)/);

// Board dispatch opts into the by-design metadata-only wording: task cards strip
// image payloads at storage, so their absence isn't a delivery failure.
const boardPrompt = buildPromptWithAttachments("Work the task.", attachments, { imagesMetadataOnly: true });
assert.match(boardPrompt, /2\. diagram\.png \(image\/png, 128 B\)\n\(image attached as metadata only — task cards don't store image content\)/);
assert.doesNotMatch(boardPrompt, /was not delivered/);

const mediaPrompt = buildPromptWithAttachments("Summarize these.", normalizeChatAttachments([
  {
    name: "demo.mp4",
    type: "video/mp4",
    mimeType: "video/mp4",
    size: 1_048_576,
  },
  {
    name: "bundle.zip",
    type: "application/zip",
    mimeType: "application/zip",
    size: 2048,
  },
]));
assert.match(
  mediaPrompt,
  /1\. demo\.mp4 \(video\/mp4, 1\.0 MB\)\n\(video attached as metadata only — frames and audio are not decoded yet\)/,
);
assert.match(
  mediaPrompt,
  /2\. bundle\.zip \(application\/zip, 2\.0 KB\)\n\(file attached as metadata only — text content was not available\)/,
);
assert.doesNotMatch(mediaPrompt, /\(content unavailable\)/);

// Disposition is explicit for every non-image family: embedded text reaches
// the prompt, while archives and unknown binary files retain their bytes for
// materialization but never pretend those bytes were decoded as text.
{
  const binary = Buffer.from("opaque payload").toString("base64");
  const dispositionAttachments = normalizeChatAttachments([
    {
      name: "readme.txt",
      type: "text/plain",
      size: 11,
      text: "hello world",
    },
    {
      name: "sources.zip",
      type: "application/zip",
      size: 14,
      dataUrl: `data:application/zip;base64,${binary}`,
    },
    {
      name: "artifact.bin",
      type: "application/octet-stream",
      size: 14,
      dataUrl: `data:application/octet-stream;base64,${binary}`,
    },
  ]);
  assert.equal(dispositionAttachments[0].text, "hello world");
  assert.ok(dispositionAttachments[1].dataUrl, "archive bytes survive for runtime materialization");
  assert.ok(dispositionAttachments[2].dataUrl, "unknown file bytes survive for runtime materialization");
  const dispositionPrompt = buildPromptWithAttachments("Inspect.", dispositionAttachments);
  assert.match(dispositionPrompt, /readme\.txt[\s\S]*```text\nhello world\n```/);
  assert.match(
    dispositionPrompt,
    /sources\.zip[\s\S]*\(file attached as metadata only — text content was not available\)/,
  );
  assert.match(
    dispositionPrompt,
    /artifact\.bin[\s\S]*\(file attached as metadata only — text content was not available\)/,
  );
}

// Audio gets its own metadata-only wording, distinct from video's.
{
  const audioPrompt = buildPromptWithAttachments("Listen.", normalizeChatAttachments([
    { name: "memo.mp3", type: "audio/mpeg", mimeType: "audio/mpeg", size: 4096 },
  ]));
  assert.match(
    audioPrompt,
    /1\. memo\.mp3 \(audio\/mpeg, 4\.0 KB\)\n\(audio attached as metadata only — sound is not decoded yet\)/,
  );
}

// ── Playable media data URLs ─────────────────────────────────────────────────
// Allowlisted audio/video ride the same dataUrl channel as images, with the
// larger media cap; anything off the allowlist is stripped as before.
{
  const clip = `data:video/mp4;base64,${"QUJD".repeat(64)}`;
  const [video] = normalizeChatAttachments([
    { name: "demo.mp4", type: "video/mp4", size: 192, dataUrl: clip },
  ]);
  assert.equal(video.dataUrl, clip, "an allowlisted video payload survives normalization");
  assert.equal(video.mimeType, "video/mp4");
  assert.equal(attachmentMediaKind(video), "video");

  const [audio] = normalizeChatAttachments([
    { name: "memo.mp3", type: "audio/mpeg", size: 192, dataUrl: `data:audio/mpeg;base64,${"QUJD".repeat(64)}` },
  ]);
  assert.ok(audio.dataUrl, "an allowlisted audio payload survives normalization");
  assert.equal(attachmentMediaKind(audio), "audio");

  const [mkv] = normalizeChatAttachments([
    { name: "demo.mkv", type: "video/x-matroska", size: 192, dataUrl: `data:video/x-matroska;base64,${"QUJD".repeat(64)}` },
  ]);
  assert.equal(mkv.dataUrl, undefined, "media off the allowlist is stripped");
  assert.equal(attachmentMediaKind(mkv), null);

  // Media past the 50MB cap is refused by size.
  const bigBody = "QUJD".repeat(Math.floor((51 * 1024 * 1024) / 3));
  const [oversize] = normalizeChatAttachments([
    { name: "big.mp4", type: "video/mp4", dataUrl: `data:video/mp4;base64,${bigBody}` },
  ]);
  assert.equal(oversize.dataUrl, undefined, "media past the cap is dropped");

  // The send-body strip keeps validated media payloads alongside images.
  const kept = stripPreviewOnlyAttachmentFieldsKeepingImages([
    { name: "demo.mp4", type: "video/mp4", mimeType: "video/mp4", size: 192, dataUrl: clip },
  ]);
  assert.equal(kept[0].dataUrl, clip, "media payloads survive the keeping-images strip");
}

const attachmentOnly = buildPromptWithAttachments("", [attachments[0]]);
assert.match(attachmentOnly, /^Review the attached file\./);

const [truncated] = normalizeChatAttachments([
  {
    name: "huge.txt",
    type: "text/plain",
    size: 300_000,
    text: "x".repeat(300_000),
  },
]);

assert.equal(truncated.text.length, 64_000);
assert.equal(truncated.truncated, true);

{
  const zipPayload = Buffer.from("PK fake zip source bundle");
  const zipDataUrl = `data:application/zip;base64,${zipPayload.toString("base64")}`;
  assert.deepEqual(cleanFileDataUrl(zipDataUrl), {
    dataUrl: zipDataUrl,
    mimeType: "application/zip",
  });
  assert.equal(
    cleanFileDataUrl("data:image/png;base64,aGVsbG8="),
    null,
    "generic validation cannot bypass the tighter image path",
  );
  assert.equal(
    cleanFileDataUrl("data:application/zip;base64,not-valid!!"),
    null,
    "malformed generic payloads are rejected",
  );
}

{
  const OriginalFileReader = globalThis.FileReader;
  class TestFileReader {
    result = null;
    onload = null;
    onerror = null;

    readAsDataURL(file) {
      void file.arrayBuffer().then((buffer) => {
        const mimeType = file.type || "application/octet-stream";
        this.result = `data:${mimeType};base64,${Buffer.from(buffer).toString("base64")}`;
        this.onload?.();
      }, () => this.onerror?.());
    }
  }
  globalThis.FileReader = TestFileReader;
  try {
    for (const file of [
      new File(["<main>Components</main>"], "Components.html", { type: "text/html" }),
      new File(["export const icons = {};"], "composer-icons.js", { type: "text/javascript" }),
      new File([Buffer.from("PK bundle")], "design-handoff.zip", { type: "application/zip" }),
    ]) {
      const attachment = await fileToAttachment(file);
      assert.ok(attachment.dataUrl, `${file.name} keeps bytes for runtime materialization`);
      assert.equal(attachment.size, file.size);
    }

    const largeZip = new File([Buffer.alloc(21 * 1024 * 1024, 1)], "large-kit.zip", {
      type: "application/zip",
    });
    const largeAttachment = await fileToAttachment(largeZip);
    assert.equal(MAX_ATTACHMENT_FILE_BYTES, 50 * 1024 * 1024);
    assert.ok(largeAttachment.dataUrl, "a ZIP above the former 20 MiB cap keeps its bytes");
    assert.equal(largeAttachment.truncated, undefined);
    assert.ok(normalizeChatAttachments([largeAttachment])[0].dataUrl);

    // Browsers report .ts source files as MPEG-2 transport stream video. Left
    // uncanonicalized they take the media path and lose their bytes.
    const tsFile = new File(["export const a = 1;"], "chat-attachments.ts", {
      type: "video/mp2t",
    });
    const tsAttachment = await fileToAttachment(tsFile);
    assert.equal(tsAttachment.mimeType, "text/typescript");
    assert.equal(tsAttachment.type, "text/typescript");
    assert.ok(tsAttachment.dataUrl?.startsWith("data:text/typescript;base64,"));

    // A genuine transport stream keeps its media identity.
    const mediaFile = new File([Buffer.from("stream")], "broadcast.m2ts", {
      type: "video/mp2t",
    });
    assert.equal((await fileToAttachment(mediaFile)).mimeType, "video/mp2t");
  } finally {
    if (OriginalFileReader === undefined) delete globalThis.FileReader;
    else globalThis.FileReader = OriginalFileReader;
  }
}

assert.deepEqual(
  stripPreviewOnlyAttachmentFields([
    {
      name: "diagram.png",
      type: "image/png",
      mimeType: "image/png",
      size: 128,
      dataUrl: "data:image/png;base64,abc123",
    },
  ]),
  [
    {
      name: "diagram.png",
      type: "image/png",
      size: 128,
    },
  ],
);

// The send-body variant keeps every validated bounded payload so the server can
// materialize it for a local file-reading harness.
assert.deepEqual(
  stripPreviewOnlyAttachmentFieldsKeepingImages([
    {
      name: "diagram.png",
      type: "image/png",
      mimeType: "image/png",
      size: 128,
      dataUrl: "data:image/png;base64,aGVsbG8=",
    },
    {
      name: "doc.pdf",
      type: "application/pdf",
      mimeType: "application/pdf",
      size: 64,
      dataUrl: "data:application/pdf;base64,aGVsbG8=",
    },
  ]),
  [
    {
      name: "diagram.png",
      type: "image/png",
      size: 128,
      mimeType: "image/png",
      dataUrl: "data:image/png;base64,aGVsbG8=",
    },
    {
      name: "doc.pdf",
      type: "application/pdf",
      size: 64,
      mimeType: "application/pdf",
      dataUrl: "data:application/pdf;base64,aGVsbG8=",
    },
  ],
);

// ── Multi-megabyte image data URLs ───────────────────────────────────────────
//
// `cleanImageDataUrl` used to match one anchored pattern against the WHOLE data
// URL, which put a backtracking regex engine across several million characters
// of base64 inside a single `String.prototype.match`. That threw
// `RangeError: Maximum call stack size exceeded at String.match` on a ~6 MB
// payload — and thrown from a streaming route handler it took the whole
// response down rather than rejecting one attachment.
//
// `POST /api/chat/send` runs pasted images through `normalizeChatAttachments`
// on exactly these strings: `fileToAttachment` inlines any image up to
// MAX_ATTACHMENT_IMAGE_BYTES with no downscale. The sizes below are the sizes
// that path actually produces.
//
// The cap is not the fix and must not become one: a 5 MB photo is a legitimate
// attachment and has to keep working.

/** A data URL whose decoded payload is about `mb` megabytes. */
function bigImageDataUrl(mb, { mime = "image/png", corrupt = false } = {}) {
  const body = "QUJD".repeat(Math.floor((mb * 1024 * 1024) / 3));
  return `data:${mime};base64,${corrupt ? `${body}%` : body}`;
}

for (const mb of [1, 3, 4.9]) {
  const url = bigImageDataUrl(mb);
  const [image] = normalizeChatAttachments([
    { name: "photo.png", type: "image/png", size: mb * 1024 * 1024, dataUrl: url },
  ]);
  assert.equal(
    image.dataUrl,
    url,
    `${mb}MB image must survive normalization (${url.length} chars)`,
  );
  assert.equal(image.mimeType, "image/png");
}

// The same sizes, but malformed — this is the shape that made the old pattern
// backtrack, one frame per character, all the way back to the start.
for (const mb of [1, 3, 4.9]) {
  const url = bigImageDataUrl(mb, { corrupt: true });
  assert.doesNotThrow(
    () => normalizeChatAttachments([{ name: "bad.png", type: "image/png", dataUrl: url }]),
    `a malformed ${mb}MB payload must be rejected, never thrown on`,
  );
  const [rejected] = normalizeChatAttachments([
    { name: "bad.png", type: "image/png", dataUrl: url },
  ]);
  assert.equal(rejected.dataUrl, undefined, "a non-base64 body is dropped, not carried");
}

// Over the cap is still refused, by size and not by accident.
{
  const [oversized] = normalizeChatAttachments([
    { name: "huge.png", type: "image/png", dataUrl: bigImageDataUrl(6) },
  ]);
  assert.equal(oversized.dataUrl, undefined, "an image past the 5MB cap is dropped");
}

// And the whole prompt builder — the call every send path makes — must get
// through a payload of that size without throwing.
{
  const url = bigImageDataUrl(4.9);
  const built = buildPromptWithAttachments(
    "Look at this.",
    normalizeChatAttachments([{ name: "photo.png", type: "image/png", dataUrl: url }]),
    { imagesSupported: true, imageFilePaths: new Map([[0, "/tmp/photo.png"]]) },
  );
  assert.match(built, /\/tmp\/photo\.png/, "the image reaches the harness as a path");
}

// ── The header parse ─────────────────────────────────────────────────────────
// Exactly the acceptance set the old pattern had, kept honest case by case.

const HEADER_CASES = [
  ["data:image/png;base64,aGVsbG8=", "image/png"],
  ["data:image/svg+xml;base64,aGVsbG8=", "image/svg+xml"],
  ["data:IMAGE/PNG;BASE64,aGVsbG8=", "image/png"],
  ["data:image/png;base64,aGVsbG8", "image/png"],
  ["data:image/png;base64,aGVsbG9v", "image/png"],
];
for (const [url, mime] of HEADER_CASES) {
  const ok = cleanImageDataUrl(url);
  assert.equal(ok?.dataUrl, url, `${url} must be accepted`);
  assert.equal(ok?.mimeType, mime, `${url} must report ${mime}`);
}

const REJECT_CASES = [
  "data:application/pdf;base64,aGVsbG8=",
  "data:image/png;base64",
  "data:image/png,aGVsbG8=",
  "data:image/png;base64,",
  "data:image/png;base64,===",
  "data:image/png;base64,aGVsbG8===",
  "data:image/png;base64,aGVsb G8=",
  "https://example.com/a.png",
  `data:image/${"x".repeat(61)};base64,aGVsbG8=`,
];
for (const url of REJECT_CASES) {
  assert.equal(cleanImageDataUrl(url), null, `${url} must be rejected`);
}

console.log("chat-attachments: large image data URLs ok");

// ── The new parse accepts exactly what the old pattern accepted ──────────────
// Removing a regex is only safe if nothing that used to be a valid attachment
// stops being one. This is that proof, over the shapes that actually differ.

const OLD_PATTERN = /^data:(image\/[a-z0-9.+-]{1,60});base64,([A-Za-z0-9+/]+={0,2})$/i;
const ALPHABET = ["A", "z", "0", "9", "+", "/", "=", "%", " ", ",", ";", "-"];
let compared = 0;
for (const mime of ["image/png", "image/svg+xml", "IMAGE/JPEG", "application/pdf", "image/"]) {
  for (let n = 0; n < 3000; n++) {
    let body = "";
    const length = n % 7;
    for (let i = 0; i < length; i++) {
      body += ALPHABET[(n * 7 + i * 13) % ALPHABET.length];
    }
    const url = `data:${mime};base64,${body}`;
    const old = OLD_PATTERN.exec(url);
    const now = cleanImageDataUrl(url);
    // The old pattern had no size floor of its own; `cleanImageDataUrl` rejects
    // a payload that decodes to zero bytes, then and now. Compare on that basis.
    const oldAccepts = Boolean(old) && Math.floor((old[2].length * 3) / 4)
      - (old[2].endsWith("==") ? 2 : old[2].endsWith("=") ? 1 : 0) > 0;
    assert.equal(
      Boolean(now?.dataUrl),
      oldAccepts,
      `acceptance changed for ${JSON.stringify(url)}`,
    );
    if (oldAccepts) assert.equal(now?.mimeType, old[1].toLowerCase());
    compared++;
  }
}
assert.ok(compared > 10_000, `compared ${compared} shapes`);

// ── The body must never meet a backtracking pattern ─────────────────────────
// The behaviour above cannot catch a regression here: reintroducing the old
// pattern would still accept the same strings, and only fall over on a payload
// large enough to exhaust the stack in a server's call depth. So this is pinned
// as a source contract, the way other invariants in this repo are.
{
  const source = await import("node:fs").then((fs) =>
    fs.readFileSync(new URL("./chat-attachments.ts", import.meta.url), "utf8"),
  );
  const body = source.slice(source.indexOf("export function cleanImageDataUrl"));
  const fn = body.slice(0, body.indexOf("\n}") + 2);
  assert.doesNotMatch(
    fn,
    /\.match\(|\.test\(|\.exec\([^)]*body/,
    "cleanImageDataUrl must not run a pattern over the payload — see the note on IMAGE_DATA_URL_HEADER_RE",
  );
  assert.match(fn, /indexOf\(","\)/, "the header/body split is an indexOf, not a pattern");
  assert.match(fn, /isBase64Body\(body\)/, "the payload is checked by a bounded scan");
  assert.doesNotMatch(
    source,
    /\[A-Za-z0-9\+\/\]\+=\{0,2\}\)\$\/i;/,
    "the old whole-string pattern must not come back as the live one",
  );
}

console.log("chat-attachments: acceptance unchanged across " + compared + " shapes");

assert.equal(isPdfAttachment({ name: "brief", type: "application/pdf" }), true);
assert.equal(isPdfAttachment({ name: "Brief.PDF" }), true, "the name decides when there is no type");
assert.equal(isPdfAttachment({ name: "brief.pdf", mimeType: "application/octet-stream" }), true);
assert.equal(isPdfAttachment({ name: "brief.pdf", type: "text/html" }), false, "a known type wins over the name");
assert.equal(isPdfAttachment({ name: "notes.md", type: "text/markdown" }), false);
