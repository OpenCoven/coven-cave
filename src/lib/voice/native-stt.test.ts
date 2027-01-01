import { test } from "node:test";
import assert from "node:assert/strict";
import { testWindow } from "../../../tests/fixtures/memory-storage.ts";
import {
  createNativeSttEars,
  nativeSttAvailable,
  nativeSttAvailability,
  resolvePreferredEars,
  selectNativeEarsEngine,
  STT_EVENT,
  type NativeSttBridge,
  type NativeSttEarsOptions,
  type SttEventPayload,
} from "./native-stt.ts";
import type { SpeechEarsHandlers } from "./speech-loop.ts";
import type { VoiceConnectError } from "./types.ts";

const tick = () => new Promise((resolve) => setImmediate(resolve));

function fakeTimers() {
  let nextId = 0;
  const pending = new Map<unknown, { fn: () => void; ms: number }>();
  return {
    setTimeout: (fn: () => void, ms: number) => {
      const handle = ++nextId;
      pending.set(handle, { fn, ms });
      return handle;
    },
    clearTimeout: (handle: unknown) => {
      pending.delete(handle);
    },
    /** Fire the (single) pending timer scheduled with `ms`. */
    fire(ms: number) {
      const entry = [...pending.entries()].find(([, t]) => t.ms === ms);
      assert.ok(entry, `no pending timer with ms=${ms}`);
      pending.delete(entry[0]);
      entry[1].fn();
    },
    countByMs(ms: number) {
      return [...pending.values()].filter((t) => t.ms === ms).length;
    },
    get size() {
      return pending.size;
    },
  };
}

type Call = [cmd: string, args?: Record<string, unknown>];

/** A desktop bridge that gives `answer` to every command. The caller picks the
 *  answer's type, as with the real one, so a stand-in can only assert it. */
function bridgeWith(
  answer: (...call: Call) => unknown,
  listen: NativeSttBridge["listen"] = async () => () => {},
): NativeSttBridge {
  return {
    async invoke<T>(...call: Call) {
      return answer(...call) as T;
    },
    listen,
  };
}

function fakeBridge() {
  const calls: Call[] = [];
  let handler: ((payload: unknown) => void) | null = null;
  let unlistened = 0;
  return {
    calls,
    /** Commands invoked, as "cmd" strings. */
    get commands() {
      return calls.map(([cmd]) => cmd);
    },
    argsFor(cmd: string) {
      return calls.filter(([c]) => c === cmd).map(([, args]) => args);
    },
    emit(payload: SttEventPayload) {
      handler?.(payload);
    },
    get unlistened() {
      return unlistened;
    },
    bridge: bridgeWith(
      (cmd, args) => {
        calls.push([cmd, args]);
        if (cmd === "speech_stt_available") return { supported: true };
        return undefined;
      },
      async <T>(event: string, h: (e: { payload: T }) => void) => {
        assert.equal(event, STT_EVENT);
        handler = (payload) => h({ payload: payload as T });
        return () => {
          unlistened += 1;
          handler = null;
        };
      },
    ),
  };
}

function collector() {
  const partials: string[] = [];
  const finals: string[] = [];
  const errors: Array<{ code: string; hint?: string }> = [];
  const handlers: SpeechEarsHandlers = {
    onPartial: (t) => partials.push(t),
    onFinal: (t) => finals.push(t),
    onError: (code, hint) => errors.push({ code, hint }),
  };
  return {
    partials,
    finals,
    errors,
    handlers,
  };
}

function makeEars({ lang, requireOnDevice }: Pick<NativeSttEarsOptions, "lang" | "requireOnDevice"> = {}) {
  const fx = fakeBridge();
  const timers = fakeTimers();
  const got = collector();
  const ears = createNativeSttEars(fx.bridge, {
    lang,
    requireOnDevice,
    stabilityMs: 1_000,
    maxUtteranceMs: 9_000,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
  })(got.handlers);
  return { fx, timers, got, ears };
}

test("listen starts a native session; stable partial finishes it; final restarts", async () => {
  const { fx, timers, got, ears } = makeEars({ lang: "en-US" });

  ears.listen();
  await tick();
  assert.deepEqual(fx.argsFor("speech_stt_start"), [
    { session: 1, lang: "en-US", requireOnDevice: false },
  ]);

  fx.emit({ session: 1, kind: "partial", text: "open the" });
  fx.emit({ session: 1, kind: "partial", text: "open the grimoire" });
  assert.deepEqual(got.partials, ["open the", "open the grimoire"]);

  // The transcript went quiet: the stability timer ends the utterance.
  timers.fire(1_000);
  await tick();
  assert.deepEqual(fx.argsFor("speech_stt_finish"), [{ session: 1 }]);

  fx.emit({ session: 1, kind: "final", text: "open the grimoire" });
  fx.emit({ session: 1, kind: "end" });
  await tick();
  assert.deepEqual(got.finals, ["open the grimoire"]);
  // One-shot native task: a fresh session keeps the ears open.
  assert.deepEqual(fx.argsFor("speech_stt_start").at(-1), {
    session: 2,
    lang: "en-US",
    requireOnDevice: false,
  });
  assert.deepEqual(got.errors, []);
});

test("events from a stale session are dropped", async () => {
  const { fx, timers, got, ears } = makeEars();
  ears.listen();
  await tick();

  fx.emit({ session: 99, kind: "partial", text: "ghost" });
  fx.emit({ session: 99, kind: "final", text: "ghost" });
  assert.deepEqual(got.partials, []);
  assert.deepEqual(got.finals, []);
  assert.equal(timers.size, 0);
});

test("hush stops the native session and blocks the auto-restart", async () => {
  const { fx, got, ears } = makeEars();
  ears.listen();
  await tick();
  fx.emit({ session: 1, kind: "partial", text: "hello" });

  ears.hush();
  await tick();
  assert.deepEqual(fx.argsFor("speech_stt_stop"), [{ session: 1 }]);

  // The torn-down task's trailing end must not resurrect listening.
  fx.emit({ session: 1, kind: "end" });
  await tick();
  assert.equal(fx.argsFor("speech_stt_start").length, 1);
  assert.deepEqual(got.errors, []);

  // A fresh listen() opens a new numbered session.
  ears.listen();
  await tick();
  assert.deepEqual(fx.argsFor("speech_stt_start").at(-1), {
    session: 2,
    lang: null,
    requireOnDevice: false,
  });
});

test("engine errors surface once and stop listening until asked again", async () => {
  const { fx, got, ears } = makeEars();
  ears.listen();
  await tick();

  fx.emit({
    session: 1,
    kind: "error",
    code: "stt_permission_denied",
    message: "Speech recognition permission is denied",
  });
  fx.emit({ session: 1, kind: "end" });
  await tick();
  assert.deepEqual(got.errors, [
    { code: "stt_permission_denied", hint: "Speech recognition permission is denied" },
  ]);
  // No auto-restart after an error — the loop owns retry UX.
  assert.equal(fx.argsFor("speech_stt_start").length, 1);
});

test("an empty final is not brained but listening continues", async () => {
  const { fx, got, ears } = makeEars();
  ears.listen();
  await tick();

  fx.emit({ session: 1, kind: "final", text: "   " });
  await tick();
  assert.deepEqual(got.finals, []);
  assert.equal(fx.argsFor("speech_stt_start").length, 2);
});

test("the utterance cap finishes a transcript that never stabilizes", async () => {
  const { fx, timers, ears } = makeEars();
  ears.listen();
  await tick();

  // A noisy room: partials keep changing, each resetting stability — but the
  // cap timer is scheduled once and survives the resets.
  fx.emit({ session: 1, kind: "partial", text: "a" });
  fx.emit({ session: 1, kind: "partial", text: "ab" });
  fx.emit({ session: 1, kind: "partial", text: "abc" });
  assert.equal(timers.countByMs(9_000), 1);

  timers.fire(9_000);
  await tick();
  assert.deepEqual(fx.argsFor("speech_stt_finish"), [{ session: 1 }]);
});

test("close tears down the session and the event channel", async () => {
  const { fx, got, ears } = makeEars();
  ears.listen();
  await tick();

  ears.close();
  await tick();
  assert.deepEqual(fx.argsFor("speech_stt_stop"), [{ session: 1 }]);
  assert.equal(fx.unlistened, 1);

  ears.listen();
  await tick();
  assert.equal(fx.argsFor("speech_stt_start").length, 1, "closed ears must not restart");
  assert.deepEqual(got.errors, []);
});

test("nativeSttAvailable reflects the probe and never throws", async () => {
  assert.equal(
    await nativeSttAvailable(bridgeWith(() => ({ supported: true }))),
    true,
  );
  assert.equal(
    await nativeSttAvailable(bridgeWith(() => ({ supported: false, reason: "not macOS" }))),
    false,
  );
  assert.equal(
    await nativeSttAvailable({
      invoke: async () => {
        throw new Error("no ipc");
      },
      listen: async () => () => {},
    }),
    false,
  );
});

// ── Hybrid on-device policy (cave-vpe1) ─────────────────────────────────────

test("strict ears carry requireOnDevice on every native session", async () => {
  const { fx } = await (async () => {
    const made = makeEars({ lang: "en-US", requireOnDevice: true });
    made.ears.listen();
    await tick();
    made.fx.emit({ session: 1, kind: "final", text: "so mote it be" });
    await tick();
    return made;
  })();
  assert.deepEqual(fx.argsFor("speech_stt_start"), [
    { session: 1, lang: "en-US", requireOnDevice: true },
    { session: 2, lang: "en-US", requireOnDevice: true },
  ]);
});

test("nativeSttAvailability passes the language and survives probe failures", async () => {
  const calls: Call[] = [];
  const availability = await nativeSttAvailability(
    bridgeWith((cmd, args) => {
      calls.push([cmd, args]);
      return { supported: true, onDevice: true, locale: "en-US" };
    }),
    "en-US",
  );
  assert.deepEqual(calls, [["speech_stt_available", { lang: "en-US" }]]);
  assert.deepEqual(availability, { supported: true, onDevice: true, locale: "en-US" });

  assert.equal(
    await nativeSttAvailability({
      invoke: async () => {
        throw new Error("no ipc");
      },
      listen: async () => () => {},
    }),
    null,
  );
});

test("engine selection: on-device wins, strict refuses dictation, fallback is labeled", () => {
  assert.equal(
    selectNativeEarsEngine({ onDevice: true, locale: "en-US" }, true),
    "native-on-device",
  );
  assert.equal(
    selectNativeEarsEngine({ onDevice: true, locale: "en-US" }, false),
    "native-on-device",
  );
  // Non-strict callers fall back to Apple dictation — honestly labeled.
  assert.equal(
    selectNativeEarsEngine({ onDevice: false, locale: "fr-FR" }, false),
    "native-dictation",
  );
  // The Local provider's "no cloud" contract: hard refusal with an
  // actionable path to the dictation model download.
  assert.throws(
    () => selectNativeEarsEngine({ onDevice: false, locale: "fr-FR" }, true),
    (err: VoiceConnectError) =>
      err.name === "VoiceConnectError" &&
      err.message === "stt_on_device_unsupported" &&
      /fr-FR/.test(String(err.hint)) &&
      /Dictation/.test(String(err.hint)),
  );
});

test("a ready sidecar Whisper model outranks the native bridge", async () => {
  const priorWindow = globalThis.window;
  const priorFetch = globalThis.fetch;
  globalThis.window = testWindow({ location: { hostname: "localhost" } });
  globalThis.fetch = async () => new Response(JSON.stringify({
    ok: true,
    runtimes: { whisper: { available: true } },
    stt: [{ engine: "whisper", ready: true }],
  }));
  try {
    const preferred = await resolvePreferredEars({ requireOnDevice: true });
    assert.equal(preferred?.engine, "sidecar-whisper");
  } finally {
    globalThis.window = priorWindow;
    globalThis.fetch = priorFetch;
  }
});

test("English-only sidecar Whisper does not satisfy Local voice for a non-English locale", async () => {
  const priorWindow = globalThis.window;
  const priorFetch = globalThis.fetch;
  const priorNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  globalThis.window = testWindow({ location: { hostname: "localhost" } });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { language: "fr-FR" } });
  globalThis.fetch = async () => new Response(JSON.stringify({
    ok: true,
    runtimes: { whisper: { available: true } },
    stt: [{ id: "whisper-tiny-en", engine: "whisper", ready: true }],
  }));
  try {
    await assert.rejects(
      () => resolvePreferredEars({ requireOnDevice: true }),
      (error: Error) => error?.name === "VoiceConnectError" && error.message === "stt_on_device_unavailable",
    );
  } finally {
    globalThis.window = priorWindow;
    globalThis.fetch = priorFetch;
    if (priorNavigator) Object.defineProperty(globalThis, "navigator", priorNavigator);
    else Reflect.deleteProperty(globalThis, "navigator");
  }
});

test("strict Local voice rejects when neither sidecar nor native STT is available", async () => {
  const priorWindow = globalThis.window;
  const priorFetch = globalThis.fetch;
  globalThis.window = testWindow({ __TAURI_INTERNALS__: {}, location: { hostname: "localhost" } });
  globalThis.fetch = async () => new Response("unavailable", { status: 503 });
  try {
    await assert.rejects(
      () => resolvePreferredEars({ requireOnDevice: true }),
      (error: Error) => error?.name === "VoiceConnectError" && error.message === "stt_on_device_unavailable",
    );
  } finally {
    globalThis.window = priorWindow;
    globalThis.fetch = priorFetch;
  }
});
