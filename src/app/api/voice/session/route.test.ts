import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getVoiceProviderDefinition } from "../../../../lib/voice/provider-catalog.ts";
import fsPromises from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";

const routeSource = readFileSync(new URL("./route.ts", import.meta.url), "utf8");

const TMP = mkdtempSync(join(tmpdir(), "voice-session-route-"));
const covenHome = join(TMP, ".coven");
const caveHome = join(covenHome, "cave");
process.env.COVEN_HOME = covenHome;
process.env.COVEN_CAVE_HOME = caveHome;
after(() => rmSync(TMP, { recursive: true, force: true }));
// Hermetic vault: without these, resolveSecret's fallbacks read <cwd>/vault.yaml
// (repo root maps OPENAI_API_KEY to a 1Password ref → shells out to `op`) and
// <cwd>/.env.local — slow, and resolves REAL keys on a lived-in machine.
process.env.COVEN_VAULT_FILE = join(TMP, "vault.yaml");
process.env.COVEN_CAVE_ENV_FILE = join(TMP, ".env.local");

const FAMILIAR_ID = "milo";
const SESSION_ID = "sess-route";

function writeFamiliar(record: Record<string, unknown>) {
  mkdirSync(caveHome, { recursive: true });
  writeFileSync(
    join(caveHome, "config.json"),
    JSON.stringify({ familiars: { [FAMILIAR_ID]: record } }),
  );
}

function writeSession(turns: any[] = []) {
  const dir = join(caveHome, "conversations");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${SESSION_ID}.json`), JSON.stringify({
    sessionId: SESSION_ID, familiarId: FAMILIAR_ID, harness: "claude",
    createdAt: "2026-06-01T00:00:00Z", updatedAt: "2026-06-01T00:00:00Z",
    turns,
  }));
}

function req(body: unknown) {
  return new Request("http://test/api/voice/session", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

const realFetch = globalThis.fetch;
let nextFetchResponse: Response | null = null;
let lastFetchCall: { url: string; init: RequestInit } | null = null;

(globalThis as any).fetch = async (url: string | URL, init?: RequestInit) => {
  lastFetchCall = { url: String(url), init: init ?? {} };
  if (nextFetchResponse) return nextFetchResponse;
  return realFetch(url as any, init);
};

const { POST } = await import("./route.ts");

test("route uses the shared provider definition without local metadata tables", () => {
  assert.match(routeSource, /getVoiceProviderDefinition/);
  assert.doesNotMatch(routeSource, /\bconst\s+DEFAULTS\b/);
  assert.doesNotMatch(routeSource, /\bconst\s+KEYLESS_PROVIDERS\b/);
});

beforeEach(() => {
  delete process.env.OPENAI_API_KEY;
  delete process.env.GOOGLE_API_KEY;
  nextFetchResponse = null;
  lastFetchCall = null;
});

test("400 when familiarId missing", async () => {
  const res = await POST(req({ sessionId: SESSION_ID }));
  const json = await res.json();
  assert.equal(res.status, 400);
  assert.equal(json.ok, false);
});

test("400 invalid_session when sessionId is unsafe", async () => {
  writeFamiliar({ display_name: "M", role: "x", voiceProvider: "openai" });
  const res = await POST(req({ familiarId: FAMILIAR_ID, sessionId: "../escape" }));
  const json = await res.json();
  assert.equal(res.status, 400);
  assert.equal(json.error, "invalid_session");
});

test("404 when familiar not found", async () => {
  const res = await POST(req({ familiarId: "ghost", sessionId: SESSION_ID }));
  assert.equal(res.status, 404);
});

test("400 voice_not_configured when familiar has no voiceProvider", async () => {
  writeFamiliar({ display_name: "M", role: "x" });
  const res = await POST(req({ familiarId: FAMILIAR_ID, sessionId: SESSION_ID }));
  const json = await res.json();
  assert.equal(res.status, 400);
  assert.equal(json.error, "voice_not_configured");
});

test("400 unknown_provider when voiceProvider is unrecognized", async () => {
  writeFamiliar({ display_name: "M", role: "x", voiceProvider: "bogus" });
  const res = await POST(req({ familiarId: FAMILIAR_ID, sessionId: SESSION_ID }));
  const json = await res.json();
  assert.equal(res.status, 400);
  assert.equal(json.error, "unknown_provider");
});

test("400 vault_key_unresolved when key not in env/vault", async () => {
  writeFamiliar({ display_name: "M", role: "x", voiceProvider: "openai" });
  writeSession([]);
  const res = await POST(req({ familiarId: FAMILIAR_ID, sessionId: SESSION_ID }));
  const json = await res.json();
  assert.equal(res.status, 400);
  assert.equal(json.error, "vault_key_unresolved");
  assert.equal(json.missingKey, "OPENAI_API_KEY");
});

test("502 provider_mint_failed surfaces provider message verbatim", async () => {
  writeFamiliar({ display_name: "M", role: "x", voiceProvider: "openai" });
  writeSession([]);
  process.env.OPENAI_API_KEY = "sk-x";
  nextFetchResponse = new Response(
    JSON.stringify({ error: { message: "quota exhausted" } }),
    { status: 429 },
  );
  const res = await POST(req({ familiarId: FAMILIAR_ID, sessionId: SESSION_ID }));
  const json = await res.json();
  assert.equal(res.status, 502);
  assert.equal(json.error, "provider_mint_failed");
  assert.match(json.providerMessage, /quota exhausted/);
  // Not a credentials failure — the overlay must not offer a key editor.
  assert.equal(json.missingKey, undefined);
});

test("502 surfaces the machine code + vault key when ElevenLabs rejects the key (cave-xz57)", async () => {
  writeFamiliar({ display_name: "M", role: "x", voiceProvider: "elevenlabs" });
  writeSession([]);
  process.env.ELEVENLABS_API_KEY = "xi-bad";
  nextFetchResponse = new Response("{}", { status: 401 });
  const res = await POST(req({ familiarId: FAMILIAR_ID, sessionId: SESSION_ID }));
  const json = await res.json();
  delete process.env.ELEVENLABS_API_KEY;
  assert.equal(res.status, 502);
  // The probe's `code: detail` shape splits into an overlay-mappable error
  // plus a human hint, and names the key so the error card can fix it in
  // place.
  assert.equal(json.error, "elevenlabs_key_invalid");
  assert.match(json.hint, /rejected the API key/);
  assert.equal(json.missingKey, "ELEVENLABS_API_KEY");
});

test("502 names the vault key when OpenAI rejects credentials as free text (cave-xz57)", async () => {
  writeFamiliar({ display_name: "M", role: "x", voiceProvider: "openai" });
  writeSession([]);
  process.env.OPENAI_API_KEY = "sk-bad";
  nextFetchResponse = new Response(
    JSON.stringify({ error: { message: "Incorrect API key provided: sk-bad" } }),
    { status: 401 },
  );
  const res = await POST(req({ familiarId: FAMILIAR_ID, sessionId: SESSION_ID }));
  const json = await res.json();
  assert.equal(res.status, 502);
  assert.equal(json.error, "provider_mint_failed");
  assert.match(json.providerMessage, /Incorrect API key/);
  assert.equal(json.missingKey, "OPENAI_API_KEY");
});

test("200 happy path returns grant and ULID-shaped callId", async () => {
  writeFamiliar({
    display_name: "M",
    role: "x",
    voiceProvider: "openai",
    voiceModel: "gpt-realtime",
    voiceName: "alloy",
  });
  writeSession([]);
  process.env.OPENAI_API_KEY = "sk-x";
  nextFetchResponse = new Response(
    JSON.stringify({ value: "ek_z", expires_at: 1750000000 }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
  const res = await POST(req({ familiarId: FAMILIAR_ID, sessionId: SESSION_ID }));
  const json = await res.json();
  assert.equal(res.status, 200);
  assert.equal(json.ok, true);
  assert.equal(json.grant.clientSecret, "ek_z");
  assert.equal(json.grant.connection.model, "gpt-realtime");
  // 26-char Crockford base32 ULID shape (alphabet excludes I, L, O, U).
  assert.match(json.callId, /^[0-9A-HJKMNP-TV-Z]{26}$/);
  assert.ok(lastFetchCall);
  assert.equal(lastFetchCall.url, "https://api.openai.com/v1/realtime/client_secrets");
  const sentBody = JSON.parse(lastFetchCall.init.body as string);
  assert.equal(sentBody.session.model, "gpt-realtime");
  assert.equal(sentBody.session.audio.output.voice, "alloy");
});

test("200 familiar-brain provider mints keyless and binds the session id", async () => {
  writeFamiliar({
    display_name: "M",
    role: "x",
    voiceProvider: "familiar",
    voiceName: "Samantha",
  });
  writeSession([]);
  // No vault key in env — a keyless provider must never hit the vault gate.
  const res = await POST(req({ familiarId: FAMILIAR_ID, sessionId: SESSION_ID }));
  const json = await res.json();
  assert.equal(res.status, 200);
  assert.equal(json.ok, true);
  assert.equal(json.grant.provider, "familiar");
  assert.equal(json.grant.connection.kind, "familiar-brain");
  assert.equal(json.grant.connection.familiarId, FAMILIAR_ID);
  assert.equal(json.grant.connection.sessionId, SESSION_ID);
  assert.equal(json.grant.connection.voice, "Samantha");
});

test("400 vault_key_unresolved for elevenlabs without ELEVENLABS_API_KEY", async () => {
  delete process.env.ELEVENLABS_API_KEY;
  writeFamiliar({ display_name: "M", role: "x", voiceProvider: "elevenlabs" });
  writeSession([]);
  const res = await POST(req({ familiarId: FAMILIAR_ID, sessionId: SESSION_ID }));
  const json = await res.json();
  assert.equal(res.status, 400);
  assert.equal(json.error, "vault_key_unresolved");
  assert.equal(json.missingKey, "ELEVENLABS_API_KEY");
});

test("200 elevenlabs provider mints with defaults and binds the session id", async () => {
  writeFamiliar({ display_name: "M", role: "x", voiceProvider: "elevenlabs" });
  writeSession([]);
  process.env.ELEVENLABS_API_KEY = "xi-good";
  nextFetchResponse = new Response("[]", { status: 200 });
  const res = await POST(req({ familiarId: FAMILIAR_ID, sessionId: SESSION_ID }));
  const json = await res.json();
  delete process.env.ELEVENLABS_API_KEY;
  assert.equal(res.status, 200);
  assert.equal(json.ok, true);
  assert.equal(json.grant.provider, "elevenlabs");
  assert.equal(json.grant.connection.kind, "elevenlabs-familiar");
  assert.equal(json.grant.connection.sessionId, SESSION_ID);
  const defaults = getVoiceProviderDefinition("elevenlabs")?.defaults;
  assert.ok(defaults);
  assert.equal(json.grant.connection.voiceId, defaults.voice);
  assert.equal(json.grant.connection.modelId, defaults.model);
  // The vault key must never reach the client.
  assert.equal(JSON.stringify(json).includes("xi-good"), false);
});

for (const voiceProvider of ["familiar", "elevenlabs"]) {
  test(`${voiceProvider} mint skips identity and history hydration owned by its chat runtime`, async (t) => {
    writeFamiliar({ display_name: "Hydration sentinel", role: "companion", voiceProvider });
    writeSession([]);
    process.env.ELEVENLABS_API_KEY = "xi-fixture";
    t.after(() => { delete process.env.ELEVENLABS_API_KEY; });
    nextFetchResponse = new Response("[]", { status: 200 });
    const reads: string[] = [];
    const readFile = fsPromises.readFile;
    const mocked = t.mock.method(fsPromises, "readFile", async (...args: Parameters<typeof readFile>) => {
      reads.push(String(args[0]));
      return readFile(...args);
    });
    syncBuiltinESMExports();
    t.after(() => { mocked.mock.restore(); syncBuiltinESMExports(); });

    const response = await POST(req({ familiarId: FAMILIAR_ID, sessionId: SESSION_ID }));
    const { grant } = await response.json();
    assert.equal(response.status, 200);
    assert.equal(grant.connection.familiarId, FAMILIAR_ID);
    assert.equal(grant.connection.sessionId, SESSION_ID);
    const configPath = join(caveHome, "config.json");
    assert.equal(reads.filter(file => file === configPath).length, 1,
      "mint only loads provider settings; the chat runtime owns persona assembly");
    assert.equal(reads.some(file => file.endsWith(`${SESSION_ID}.json`)), false,
      "mint must not load history that the chat runtime will load again");
  });
}

test("OpenAI mint still receives hydrated familiar identity", async () => {
  writeFamiliar({ display_name: "Hydration sentinel", role: "test guardian", voiceProvider: "openai" });
  writeSession([]);
  process.env.OPENAI_API_KEY = "sk-fixture";
  nextFetchResponse = new Response(JSON.stringify({ value: "ek_fixture" }));
  const response = await POST(req({ familiarId: FAMILIAR_ID, sessionId: SESSION_ID }));
  assert.equal(response.status, 200);
  const { session } = JSON.parse(String(lastFetchCall?.init.body));
  assert.match(session.instructions, /You are Hydration sentinel/);
  assert.match(session.instructions, /Your role: test guardian/);
  assert.match(session.instructions, /live voice call/);
});
