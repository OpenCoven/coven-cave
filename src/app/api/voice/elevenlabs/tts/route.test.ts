import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Hermetic vault: resolveSecret falls back to <cwd>/.env.local, <cwd>/vault.yaml
// (the repo root maps ELEVENLABS_API_KEY to a 1Password ref) and the local
// encrypted store under caveHome() — on a lived-in machine the 400
// vault_key_unresolved subtest would resolve the developer's REAL key and hit
// the live API. Point every fallback at an empty scratch dir BEFORE the route
// (and its vault module) is imported; all readers treat missing files as empty.
const TMP = mkdtempSync(join(tmpdir(), "elevenlabs-tts-route-"));
process.env.COVEN_HOME = TMP;
process.env.COVEN_CAVE_HOME = join(TMP, "cave");
process.env.COVEN_VAULT_FILE = join(TMP, "vault.yaml");
process.env.COVEN_CAVE_ENV_FILE = join(TMP, ".env.local");

const realFetch = globalThis.fetch;
let nextFetchResponse: Response | null = null;
let lastFetchCall: { url: string; init: RequestInit } | null = null;

globalThis.fetch = async (url, init) => {
  lastFetchCall = { url: String(url), init: init ?? {} };
  if (nextFetchResponse) return nextFetchResponse;
  return realFetch(url, init);
};

const { POST } = await import("./route.ts");
const { ELEVENLABS_TTS_MAX_CHARS } = await import("../../../../../lib/voice/elevenlabs-shared.ts");
const { resetUpstreamHealth } = await import("../../../../../lib/server/upstream-fetch.ts");

const VOICE_ID = "AbCdEf123456";
const MODEL_ID = "eleven_turbo_v2_5";

function req(body: unknown) {
  return new Request("http://test/api/voice/elevenlabs/tts", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  delete process.env.ELEVENLABS_API_KEY;
  nextFetchResponse = null;
  lastFetchCall = null;
  // A 429 in one test opens upstreamFetch's cooldown on the host; that window
  // is the primitive's own contract, not this proxy's.
  resetUpstreamHealth("elevenlabs");
});

test("400 invalid_json on an unparseable body", async () => {
  const res = await POST(req("{nope"));
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, "invalid_json");
});

test("400 on missing or oversized text", async () => {
  const missing = await POST(req({ voiceId: VOICE_ID, modelId: MODEL_ID, text: "  " }));
  assert.equal(missing.status, 400);
  assert.equal((await missing.json()).error, "missing_text");

  const oversized = await POST(req({
    voiceId: VOICE_ID,
    modelId: MODEL_ID,
    text: "x".repeat(ELEVENLABS_TTS_MAX_CHARS + 1),
  }));
  assert.equal(oversized.status, 400);
  assert.equal((await oversized.json()).error, "text_too_long");
});

test("400 on a path-shaped voice id or malformed model id (injection barrier)", async () => {
  const badVoice = await POST(req({ voiceId: "../../evil", modelId: MODEL_ID, text: "hi there" }));
  assert.equal(badVoice.status, 400);
  assert.equal((await badVoice.json()).error, "invalid_voice_id");

  const badModel = await POST(req({ voiceId: VOICE_ID, modelId: "a/b", text: "hi there" }));
  assert.equal(badModel.status, 400);
  assert.equal((await badModel.json()).error, "invalid_model_id");
});

test("400 vault_key_unresolved when ELEVENLABS_API_KEY is not set", async () => {
  const res = await POST(req({ voiceId: VOICE_ID, modelId: MODEL_ID, text: "hello" }));
  const json = await res.json();
  assert.equal(res.status, 400);
  assert.equal(json.error, "vault_key_unresolved");
  assert.equal(json.missingKey, "ELEVENLABS_API_KEY");
});

test("200 proxies MP3 bytes and keeps the key server-side", async () => {
  process.env.ELEVENLABS_API_KEY = "xi-secret";
  nextFetchResponse = new Response(new Uint8Array([1, 2, 3]).buffer, {
    status: 200,
    headers: { "content-type": "audio/mpeg" },
  });
  const res = await POST(req({ voiceId: VOICE_ID, modelId: MODEL_ID, text: "hello" }));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "audio/mpeg");
  assert.equal((await res.arrayBuffer()).byteLength, 3);
  assert.ok(lastFetchCall);
  assert.match(lastFetchCall.url, new RegExp(`text-to-speech/${VOICE_ID}`));
  assert.equal(new Headers(lastFetchCall.init.headers).get("xi-api-key"), "xi-secret");
  const upstreamBody = JSON.parse(String(lastFetchCall.init.body));
  assert.equal(upstreamBody.text, "hello");
  assert.equal(upstreamBody.model_id, MODEL_ID);
});

test("502 with a hint when ElevenLabs rejects, 502 key-invalid on 401", async () => {
  process.env.ELEVENLABS_API_KEY = "xi-secret";
  nextFetchResponse = new Response(
    JSON.stringify({ detail: { message: "quota exceeded" } }),
    { status: 429 },
  );
  const rejected = await POST(req({ voiceId: VOICE_ID, modelId: MODEL_ID, text: "hello" }));
  const rejectedJson = await rejected.json();
  assert.equal(rejected.status, 502);
  assert.equal(rejectedJson.error, "elevenlabs_tts_failed");
  assert.match(rejectedJson.hint, /quota exceeded/);

  resetUpstreamHealth("elevenlabs");
  nextFetchResponse = new Response("{}", { status: 401 });
  const unauthorized = await POST(req({ voiceId: VOICE_ID, modelId: MODEL_ID, text: "hello" }));
  const unauthorizedJson = await unauthorized.json();
  assert.equal(unauthorized.status, 502);
  assert.equal(unauthorizedJson.error, "elevenlabs_key_invalid");
});

test("streams the first PCM chunk without waiting for synthesis to finish", async () => {
  process.env.ELEVENLABS_API_KEY = "xi-secret";
  let upstream!: ReadableStreamDefaultController<Uint8Array>;
  nextFetchResponse = new Response(new ReadableStream<Uint8Array>({ start(controller) { upstream = controller; controller.enqueue(new Uint8Array([1, 2])); } }), { headers: { "content-type": "audio/pcm" } });
  const arrived: Response[] = [];
  const pending = POST(req({ voiceId: VOICE_ID, modelId: "eleven_v3_conversational", text: "hello", format: "pcm" })).then(r => { arrived.push(r); return r; });
  await new Promise(setImmediate);
  try {
    const [response] = arrived;
    assert.ok(response, "headers must reach the player while the provider is still generating");
    assert.equal(response.headers.get("content-type"), "audio/pcm");
    assert.ok(lastFetchCall);
    assert.match(lastFetchCall.url, /\/stream\?output_format=pcm_24000$/);
    assert.ok(response.body);
    const first = await response.body.getReader().read();
    assert.ok(first.value);
    assert.deepEqual([...first.value], [1, 2]);
  } finally { upstream.close(); await pending; }
});

test("client interruption aborts the upstream synthesis request", async () => {
  process.env.ELEVENLABS_API_KEY = "xi-secret";
  nextFetchResponse = new Response(new Uint8Array([1, 2]), { headers: { "content-type": "audio/mpeg" } });
  const controller = new AbortController();
  await POST(new Request("http://test/api/voice/elevenlabs/tts", { method: "POST", signal: controller.signal,
    body: JSON.stringify({ voiceId: VOICE_ID, modelId: MODEL_ID, text: "hello" }) }));
  controller.abort();
  assert.equal(lastFetchCall?.init.signal?.aborted, true);
});

test("rejects unsupported audio formats and null request bodies", async () => {
  const invalidFormat = await POST(req({ voiceId: VOICE_ID, modelId: MODEL_ID, text: "hello", format: "wav" }));
  assert.equal((await invalidFormat.json()).error, "invalid_format");
  assert.equal((await POST(req("null"))).status, 400);
});


test("rejects non-audio, empty audio and failed audio before playback", async () => {
  process.env.ELEVENLABS_API_KEY = "xi-secret";
  for (const contentType of [undefined, "text/html", "application/json", "application/octet-stream", "audio/pcm"]) {
    nextFetchResponse = new Response(new Uint8Array([1]), { headers: contentType ? { "content-type": contentType } : {} });
    const response = await POST(req({ voiceId: VOICE_ID, modelId: MODEL_ID, text: "hello" }));
    assert.equal(response.status, 502, String(contentType));
  }
  nextFetchResponse = new Response(new Uint8Array(), { headers: { "content-type": "audio/mpeg" } });
  assert.equal((await POST(req({ voiceId: VOICE_ID, modelId: MODEL_ID, text: "hello" }))).status, 502);
  nextFetchResponse = new Response(new ReadableStream({ pull(controller) { controller.error(new Error("failed")); } }), { headers: { "content-type": "audio/mpeg" } });
  assert.equal((await POST(req({ voiceId: VOICE_ID, modelId: MODEL_ID, text: "hello" }))).status, 502);
});
