import assert from "node:assert/strict";
import { test } from "node:test";
import { playPcmStream } from "./pcm-playback.ts";

const RATE = 100;
const secondAndAHalf = () => new Uint8Array(RATE * 3);
const settle = () => new Promise(setImmediate);

function speaker() {
  const playing: { at: number; stopped: boolean; end: () => void }[] = [];
  const context = {
    currentTime: 0,
    destination: {},
    createBuffer: (_channels: number, length: number, rate: number) => {
      const data = new Float32Array(length);
      return { duration: length / rate, getChannelData: () => data };
    },
    createBufferSource: () => {
      const source = {
        buffer: null,
        onended: null as (() => void) | null,
        connect() {},
        disconnect() {},
        start(at: number) { playing.push(entry); entry.at = at; },
        stop() { entry.stopped = true; },
      };
      const entry = { at: 0, stopped: false, end: () => source.onended?.() };
      return source;
    },
  };
  return { playing, context: context as unknown as AudioContext };
}

const threeParts = () => new Response(new ReadableStream({
  start(controller) {
    for (let part = 0; part < 3; part += 1) controller.enqueue(secondAndAHalf());
    controller.close();
  },
}));

test("a long reply queues about two seconds ahead, with no gap between parts", async () => {
  const { playing, context } = speaker();
  const done = playPcmStream(threeParts(), context, new AbortController().signal, RATE);
  await settle();
  assert.deepEqual(playing.map((part) => part.at), [0.025, 1.525]);
  playing[0].end();
  await settle();
  assert.deepEqual(playing.map((part) => part.at), [0.025, 1.525, 3.025]);
  playing[1].end();
  playing[2].end();
  await done;
});

test("interrupting a reply that is waiting for room stops what is queued", async () => {
  const { playing, context } = speaker();
  const stop = new AbortController();
  const done = playPcmStream(threeParts(), context, stop.signal, RATE);
  await settle();
  stop.abort();
  await assert.rejects(done, { name: "AbortError" });
  assert.deepEqual(playing.map((part) => part.stopped), [true, true]);
});

test("a reply with no audio says so", async () => {
  const { context } = speaker();
  await assert.rejects(playPcmStream(new Response(null), context, new AbortController().signal), {
    message: "audio_playback_failed",
    hint: "The voice service returned no audio. Retry the call.",
  });
});
