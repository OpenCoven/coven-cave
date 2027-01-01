import assert from "node:assert/strict";

import { memoryStorage, testWindow } from "../../tests/fixtures/memory-storage.ts";
import {
  applyPreferencesPatch,
  createDefaultPreferences,
  validatePreferencesPatch,
  type CavePreferencesPatch,
} from "./preferences-schema.ts";

const channels: TestBroadcastChannel[] = [];
class TestBroadcastChannel {
  onmessage: ((event: MessageEvent) => void) | null = null;
  messages: unknown[] = [];
  name: string;
  unreferenced = false;
  constructor(name: string) { this.name = name; channels.push(this); }
  postMessage(message: unknown) { this.messages.push(message); }
  unref() { this.unreferenced = true; }
}

const storage = memoryStorage();
storage.setItem("cave:font:sans", "source-sans-3");

let server = createDefaultPreferences(false);
let firstResponse: (() => void) | undefined;
let failNext = false;
let terminalNext = false;
const sent: CavePreferencesPatch[] = [];

function preferenceResponse(ok = true, status = ok ? 200 : 503) {
  return Response.json(
    ok
      ? { ok: true, preferences: server }
      : { ok: false, error: "temporary failure" },
    { status },
  );
}

globalThis.window = testWindow({
  localStorage: storage,
  __COVEN_CAVE_PREFERENCES__: server,
});
globalThis.localStorage = storage;
Object.assign(globalThis, {
  document: { getElementById: () => null },
  BroadcastChannel: TestBroadcastChannel,
});
globalThis.fetch = async (url, init = {}) => {
  if (url === "/api/preferences" && init.method === "PATCH") {
    const patch: CavePreferencesPatch = JSON.parse(String(init.body));
    sent.push(patch);
    if (terminalNext) {
      terminalNext = false;
      return preferenceResponse(false, 400);
    }
    if (failNext) {
      failNext = false;
      return preferenceResponse(false);
    }
    if (sent.length === 1) {
      return await new Promise<Response>((resolve) => {
        firstResponse = () => {
          server = applyPreferencesPatch(server, validatePreferencesPatch(patch));
          resolve(preferenceResponse(true));
        };
      });
    }
    server = applyPreferencesPatch(server, validatePreferencesPatch(patch));
    return preferenceResponse(true);
  }
  if (url === "/api/preferences") return preferenceResponse(true);
  throw new Error(`unexpected fetch ${String(url)}`);
};

const preferences: typeof import("./app-preferences.ts") = await import(`./app-preferences.ts?runtime-race=${Date.now()}`);
assert.strictEqual(
  preferences.readAppPreferences(),
  preferences.readAppPreferences(),
  "the external-store getter must keep a stable object identity between writes",
);

// A same-launch choice made before initialization must win over migrated data.
preferences.updateAppPreferences({ appearance: { cornerRadius: "round" } });
const initializing = preferences.initializeAppPreferences();
assert.ok(firstResponse, "initialization should detach and send its first payload immediately");

// A second choice arriving while that request is in flight must remain queued.
preferences.updateAppPreferences({ appearance: { screenScale: 125 } });
firstResponse();
await initializing;
assert.equal(await preferences.flushAppPreferences(), true);

assert.equal(sent.length, 2, "the in-flight write is followed by one serialized patch");
assert.equal(sent[0].appearance?.fonts?.sans, "source-sans-3", "legacy font migration is retained");
assert.equal(sent[0].appearance?.cornerRadius, "round", "pre-init user choice joins migration");
assert.deepEqual(sent[1], { appearance: { screenScale: 125 } }, "in-flight user choice is not cleared");
assert.equal(server.appearance.fonts.sans, "source-sans-3");
assert.equal(server.appearance.cornerRadius, "round");
assert.equal(server.appearance.screenScale, 125);
assert.equal(preferences.readAppPreferences().initialized, true);

const [channel] = channels;
assert.equal(channels.length, 1, "refreshes and writes reuse the same channel");
assert.equal(channel.name, "cave:app-preferences");
assert.equal(channel.unreferenced, true);
assert.deepEqual(channel.messages, sent.map(() => "changed"));
server = applyPreferencesPatch(server, validatePreferencesPatch({ appearance: { screenScale: 105 } }));
const refreshed = new Promise<void>((resolve) => {
  const unsubscribe = preferences.subscribeAppPreferences(() => { unsubscribe(); resolve(); });
});
assert.ok(channel.onmessage);
channel.onmessage(new MessageEvent("message", { data: "changed" }));
await refreshed;
assert.equal(preferences.readAppPreferences().appearance.screenScale, 105);

// Same-tick independent writes coalesce, and a failed write remains retryable.
const beforeCoalesce = sent.length;
preferences.updateAppPreferences({ general: { celebrations: false } });
preferences.updateAppPreferences({ phone: { mobileMode: false } });
assert.equal(await preferences.flushAppPreferences(), true);
assert.equal(sent.length, beforeCoalesce + 1);
assert.deepEqual(sent.at(-1), {
  general: { celebrations: false },
  phone: { mobileMode: false },
});

failNext = true;
preferences.updateAppPreferences({ appearance: { reading: { hyphens: "on" } } });
assert.equal(await preferences.flushAppPreferences(), false, "transient failure is surfaced");
for (let attempt = 0; attempt < 20 && server.appearance.reading.hyphens !== "on"; attempt += 1) {
  await new Promise((resolve) => setTimeout(resolve, 50));
}
assert.equal(server.appearance.reading.hyphens, "on");
assert.equal(await preferences.flushAppPreferences(), true, "automatic retry drains the failed patch");

terminalNext = true;
const beforeTerminal = sent.length;
preferences.updateAppPreferences({ appearance: { datetime: { density: "verbose" } } });
assert.equal(await preferences.flushAppPreferences(), false, "terminal HTTP failures are surfaced");
await new Promise((resolve) => setTimeout(resolve, 650));
assert.equal(
  sent.length,
  beforeTerminal + 1,
  "a terminal 4xx must not create a background retry loop",
);

// A transient failure during the very first migration also retries without a
// second edit, an online event, or a reload.
const secondStorage = memoryStorage();
secondStorage.setItem("cave:mobile-mode-enabled", "false");
let secondServer = createDefaultPreferences(false);
let secondCalls = 0;
globalThis.window = testWindow({
  localStorage: secondStorage,
  __COVEN_CAVE_PREFERENCES__: secondServer,
});
globalThis.localStorage = secondStorage;
globalThis.fetch = async (url, init = {}) => {
  if (url !== "/api/preferences" || init.method !== "PATCH") {
    throw new Error(`unexpected second fetch ${String(url)}`);
  }
  secondCalls += 1;
  if (secondCalls === 1) return Response.json({ ok: false, error: "warming up" }, { status: 503 });
  const patch = JSON.parse(String(init.body));
  secondServer = applyPreferencesPatch(secondServer, validatePreferencesPatch(patch));
  return Response.json({ ok: true, preferences: secondServer });
};
const secondClient: typeof import("./app-preferences.ts") = await import(`./app-preferences.ts?initial-retry=${Date.now()}`);
await secondClient.initializeAppPreferences();
for (let attempt = 0; attempt < 20 && !secondServer.initialized; attempt += 1) {
  await new Promise((resolve) => setTimeout(resolve, 50));
}
assert.equal(secondServer.initialized, true, "first-time initialization is retried automatically");
assert.equal(secondServer.phone.mobileMode, false, "the migration payload survives its retry");
assert.equal(secondClient.readAppPreferences().initialized, true);

console.log("app-preferences-runtime.test.ts: ok");
