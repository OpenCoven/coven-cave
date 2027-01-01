import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createLocalTtsMouth,
  isLocalTtsVoiceName,
  LOCAL_TTS_MAX_CHARS,
  splitLocalTtsText,
} from "./local-tts.ts";
import { VoiceConnectError } from "./types.ts";

/** The parts of an audio element that the mouth uses. */
type PlayedAudio = Pick<HTMLAudioElement, "onended" | "onerror" | "src" | "paused" | "play" | "pause">;

class FakeAudio implements PlayedAudio {
  onended: HTMLAudioElement["onended"] = null;
  onerror: HTMLAudioElement["onerror"] = null;
  src = "";
  paused = false;
  playError = false;

  play() {
    if (this.playError) return Promise.reject(new Error("blocked"));
    queueMicrotask(() => this.onended?.call(asElement(this), new Event("ended")));
    return Promise.resolve();
  }

  pause() {
    this.paused = true;
  }
}

// Node has no audio element, so a stand-in with the used parts takes its place.
const asElement = (audio: PlayedAudio) => audio as HTMLAudioElement;

test("local voice ids select only registered engine-shaped names", () => {
  assert.equal(isLocalTtsVoiceName("piper-amy-medium-en-us"), true);
  assert.equal(isLocalTtsVoiceName("kokoro-af-heart"), true);
  assert.equal(isLocalTtsVoiceName("Samantha"), false);
  assert.equal(isLocalTtsVoiceName("../piper-amy"), false);
  assert.equal(isLocalTtsVoiceName(""), false);
});

test("local mouth posts a sentence chunk and plays/revokes returned audio", async () => {
  const requests: { url: string; init?: RequestInit }[] = [];
  const audio = new FakeAudio();
  const revoked: string[] = [];
  const mouth = createLocalTtsMouth({
    voiceName: "piper-amy-medium-en-us",
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), init });
      return new Response(new Uint8Array([82, 73, 70, 70]), {
        headers: { "content-type": "audio/wav" },
      });
    },
    createAudio: () => asElement(audio),
    createObjectUrl: () => "blob:local-voice",
    revokeObjectUrl: (url) => revoked.push(url),
  });

  await mouth.speak("A complete sentence for the speech-loop queue.");

  assert.equal(requests.length, 1);
  const [request] = requests;
  assert.equal(request.url, "/api/voice/local/tts");
  assert.equal(request.init?.method, "POST");
  assert.deepEqual(JSON.parse(String(request.init?.body)), {
    text: "A complete sentence for the speech-loop queue.",
    voiceName: "piper-amy-medium-en-us",
  });
  assert.equal(audio.src, "blob:local-voice");
  assert.deepEqual(revoked, ["blob:local-voice"]);
});

test("local mouth splits direct callers at the route limit without dropping text", async () => {
  const sentText: string[] = [];
  const mouth = createLocalTtsMouth({
    voiceName: "piper-amy-medium-en-us",
    fetchImpl: async (_url, init) => {
      sentText.push(JSON.parse(String(init?.body)).text);
      return new Response(new Blob(["wav"], { type: "audio/wav" }));
    },
    createAudio: () => asElement(new FakeAudio()),
    createObjectUrl: () => "blob:split",
    revokeObjectUrl: () => undefined,
  });

  await mouth.speak("x".repeat(LOCAL_TTS_MAX_CHARS + 50));
  assert.deepEqual(sentText.map((chunk) => chunk.length), [
    LOCAL_TTS_MAX_CHARS,
    50,
  ]);
  assert.equal(sentText.join(""), "x".repeat(LOCAL_TTS_MAX_CHARS + 50));
});

test("local TTS chunking prefers a sentence boundary", () => {
  const first = `${"x".repeat(LOCAL_TTS_MAX_CHARS - 4)}. `;
  assert.deepEqual(splitLocalTtsText(`${first}Next sentence.`), [
    first,
    "Next sentence.",
  ]);
});

test("local mouth surfaces sidecar errors with their actionable hint", async () => {
  const mouth = createLocalTtsMouth({
    voiceName: "piper-amy-medium-en-us",
    fetchImpl: async () =>
      Response.json(
        {
          ok: false,
          error: "local_tts_engine_unavailable",
          hint: "Install piper-tts.",
        },
        { status: 503 },
      ),
  });
  await assert.rejects(
    () => mouth.speak("Hello."),
    (error) =>
      error instanceof VoiceConnectError &&
      error.message === "local_tts_engine_unavailable" &&
      error.hint === "Install piper-tts.",
  );
});

test("cancel aborts in-flight synthesis without reporting a call error", async () => {
  let aborted = false;
  const mouth = createLocalTtsMouth({
    voiceName: "piper-amy-medium-en-us",
    fetchImpl: async (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener(
          "abort",
          () => {
            aborted = true;
            reject(new DOMException("Aborted", "AbortError"));
          },
          { once: true },
        );
      }),
  });

  const speaking = mouth.speak("This request should be cancelled.");
  await Promise.resolve();
  mouth.cancel();
  await speaking;
  assert.equal(aborted, true);
});

test("cancel aborts a WAV body that starts streaming after fetch resolves", async () => {
  let aborted = false;
  const mouth = createLocalTtsMouth({
    voiceName: "piper-amy-medium-en-us",
    fetchImpl: async (_url, init) =>
      new Response(
        new ReadableStream({
          start(controller) {
            init?.signal?.addEventListener(
              "abort",
              () => {
                aborted = true;
                controller.error(new DOMException("Aborted", "AbortError"));
              },
              { once: true },
            );
          },
        }),
        { headers: { "content-type": "audio/wav" } },
      ),
  });

  const speaking = mouth.speak("Cancel after Piper starts streaming audio.");
  await Promise.resolve();
  mouth.cancel();
  await speaking;
  assert.equal(aborted, true);
});

test("playback rejection becomes a stable local TTS error", async () => {
  const audio = new FakeAudio();
  audio.playError = true;
  const mouth = createLocalTtsMouth({
    voiceName: "piper-amy-medium-en-us",
    fetchImpl: async () =>
      new Response(new Blob(["wav"], { type: "audio/wav" })),
    createAudio: () => asElement(audio),
    createObjectUrl: () => "blob:bad-audio",
    revokeObjectUrl: () => undefined,
  });

  await assert.rejects(
    () => mouth.speak("Hello."),
    /local_tts_playback_failed/,
  );
});
