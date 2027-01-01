import { test } from "node:test";
import assert from "node:assert/strict";
import type { VoiceSessionGrant } from "./types.ts";

let captured: { url: string; init: RequestInit }[] = [];
let nextResponse: Response = new Response("{}", { status: 200 });

globalThis.fetch = async (url, init) => {
  captured.push({ url: String(url), init: init ?? {} });
  return nextResponse;
};

// Minimal WebRTC stubs so clientAdapter.connect runs under node.
let channelReadyState = "open";
let peerClosed = 0;
/** An event the adapter sends to the provider. */
type SentEvent = { type: string; item?: { content: unknown } };
type FakeDataChannel = {
  onopen?: () => void;
  onmessage: ((ev: { data: unknown }) => void) | null;
  readyState: string;
  sent: SentEvent[];
  send(payload: string): void;
  close(): void;
};
let lastDataChannel: FakeDataChannel | null = null;
class FakePeerConnection {
  ontrack: unknown = null;
  onconnectionstatechange: unknown = null;
  addTrack() {}
  createDataChannel() {
    lastDataChannel = {
      onmessage: null,
      readyState: channelReadyState,
      sent: [],
      send(payload) { this.sent.push(JSON.parse(payload)); },
      close() {},
    };
    return lastDataChannel;
  }
  async createOffer() { return { type: "offer", sdp: "v=0\r\n" }; }
  async setLocalDescription() {}
  async setRemoteDescription() {}
  close() { peerClosed++; }
}
class FakeMediaStream {
  addTrack() {}
  getAudioTracks() { return []; }
}
Object.assign(globalThis, { RTCPeerConnection: FakePeerConnection, MediaStream: FakeMediaStream });

const fakeMic = new MediaStream();
const noopCallbacks = {
  onUserTranscriptFinal() {},
  onAssistantTranscriptFinal() {},
  onPartialTranscript() {},
  onError() {},
  onDisconnect() {},
};
const sdpGrant: VoiceSessionGrant = {
  provider: "openai",
  clientSecret: "ek_test",
  expiresAt: new Date().toISOString(),
  connection: { kind: "openai-realtime", url: "https://api.openai.com/v1/realtime/calls" },
};

const { openaiRealtimeProvider } = await import("./openai-realtime.ts");
const { VoiceConnectError } = await import("./types.ts");

test("mintSession POSTs to /v1/realtime/client_secrets with bearer auth", async () => {
  captured = [];
  nextResponse = new Response(
    JSON.stringify({ value: "ek_123", expires_at: 1750000000 }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
  await openaiRealtimeProvider.mintSession("sk-test", {
    familiarId: "m",
    model: "gpt-realtime",
    voice: "alloy",
    instructions: "you are Milo",
    conversationSeed: [],
  });
  assert.equal(captured.length, 1);
  assert.equal(captured[0].url, "https://api.openai.com/v1/realtime/client_secrets");
  assert.equal(captured[0].init.method, "POST");
  const headers = new Headers(captured[0].init.headers as HeadersInit);
  assert.equal(headers.get("authorization"), "Bearer sk-test");
  assert.equal(headers.get("content-type"), "application/json");
});

test("mintSession wraps model/voice/instructions/transcription inside session.audio", async () => {
  captured = [];
  nextResponse = new Response(
    JSON.stringify({ value: "ek_x", expires_at: 1 }),
    { status: 200 },
  );
  await openaiRealtimeProvider.mintSession("sk-test", {
    familiarId: "m",
    model: "gpt-realtime",
    voice: "verse",
    instructions: "be brief",
  });
  const body = JSON.parse(captured[0].init.body as string);
  assert.ok(body.session, "request body must wrap fields in a `session` object");
  assert.equal(body.session.type, "realtime");
  assert.equal(body.session.model, "gpt-realtime");
  assert.equal(body.session.instructions, "be brief");
  assert.equal(body.session.audio.output.voice, "verse");
  assert.ok(body.session.audio.input.transcription, "transcription must be requested");
});

test("mintSession returns grant with provider, clientSecret, expiresAt, connection.kind", async () => {
  nextResponse = new Response(
    JSON.stringify({ value: "ek_42", expires_at: 1751111111 }),
    { status: 200 },
  );
  const grant = await openaiRealtimeProvider.mintSession("sk-x", {
    familiarId: "m",
    model: "gpt-realtime",
    voice: "alloy",
    instructions: "",
  });
  assert.equal(grant.provider, "openai");
  assert.equal(grant.clientSecret, "ek_42");
  assert.equal(typeof grant.expiresAt, "string");
  assert.equal(grant.connection.kind, "openai-realtime");
  assert.equal(grant.connection.model, "gpt-realtime");
});

test("mintSession grant points SDP exchange at GA /v1/realtime/calls without ?model=", async () => {
  nextResponse = new Response(
    JSON.stringify({ value: "ek_ga", expires_at: 1 }),
    { status: 200 },
  );
  const grant = await openaiRealtimeProvider.mintSession("sk-x", {
    familiarId: "m",
    model: "gpt-realtime",
    voice: "alloy",
    instructions: "",
  });
  // Legacy `/v1/realtime?model=` returns beta_api_shape_disabled; the token is
  // model-bound so the GA calls URL must carry no query string.
  assert.equal(grant.connection.url, "https://api.openai.com/v1/realtime/calls");
});

test("mintSession surfaces provider error message verbatim on non-2xx", async () => {
  nextResponse = new Response(
    JSON.stringify({ error: { message: "model not enabled for this account" } }),
    { status: 403 },
  );
  await assert.rejects(
    () => openaiRealtimeProvider.mintSession("sk-x", {
      familiarId: "m", model: "x", voice: "x", instructions: "",
    }),
    /model not enabled for this account/,
  );
});

test("connect: failed SDP exchange throws VoiceConnectError with provider detail as hint", async () => {
  captured = [];
  nextResponse = new Response(
    JSON.stringify({ error: { message: 'Model "mock-model" is not supported in realtime mode.', code: "invalid_model" } }),
    { status: 400 },
  );
  await assert.rejects(
    () => openaiRealtimeProvider.clientAdapter.connect(sdpGrant, fakeMic, noopCallbacks),
    (err: unknown) => {
      assert.ok(err instanceof VoiceConnectError, "throws VoiceConnectError");
      assert.equal(err.message, "sdp_exchange_failed_400");
      assert.match(err.hint ?? "", /mock-model.*not supported in realtime mode/);
      return true;
    },
  );
});

test("connect: failed SDP exchange with non-JSON body still throws coded error, no hint", async () => {
  captured = [];
  nextResponse = new Response("<html>bad gateway</html>", { status: 502 });
  await assert.rejects(
    () => openaiRealtimeProvider.clientAdapter.connect(sdpGrant, fakeMic, noopCallbacks),
    (err: unknown) => {
      assert.ok(err instanceof VoiceConnectError);
      assert.equal(err.message, "sdp_exchange_failed_502");
      assert.equal(err.hint, undefined);
      return true;
    },
  );
});

test("data-channel error events surface provider message as hint under a stable code", async () => {
  captured = [];
  nextResponse = new Response("v=0\r\n", { status: 201 });
  let seen: unknown;
  await openaiRealtimeProvider.clientAdapter.connect(sdpGrant, fakeMic, {
    ...noopCallbacks,
    onError(err: unknown) { seen = err; },
  });
  lastDataChannel?.onmessage?.({
    data: JSON.stringify({ type: "error", error: { message: "session expired" } }),
  });
  assert.ok(seen instanceof VoiceConnectError, "onError receives VoiceConnectError");
  assert.equal(seen.message, "provider_error");
  assert.equal(seen.hint, "session expired");
});

// ── Live transcript + typed replies (cave-zr9dx) ──────────────────────────

test("assistant deltas accumulate into whole-turn partials and a speaking signal", async () => {
  nextResponse = new Response("v=0\r\n", { status: 201 });
  const partials: [string, string][] = [];
  const speaking: (string | null)[] = [];
  const finals: string[] = [];
  await openaiRealtimeProvider.clientAdapter.connect(sdpGrant, fakeMic, {
    ...noopCallbacks,
    onPartialTranscript(role: string, text: string) { partials.push([role, text]); },
    onSpeaking(utterance: string | null) { speaking.push(utterance); },
    onAssistantTranscriptFinal(text: string) { finals.push(text); },
  });
  const deltas = ["The candles ", "are lit."];
  for (const delta of deltas) {
    lastDataChannel?.onmessage?.({
      data: JSON.stringify({ type: "response.output_audio_transcript.delta", delta }),
    });
  }
  // Every other provider reports the accumulated turn; this adapter owes the
  // same contract so the live transcript renders by replacement.
  assert.deepEqual(partials, [
    ["assistant", "The candles "],
    ["assistant", "The candles are lit."],
  ]);
  assert.deepEqual(speaking, ["The candles ", "The candles are lit."]);

  lastDataChannel?.onmessage?.({
    data: JSON.stringify({
      type: "response.output_audio_transcript.done",
      transcript: "The candles are lit.",
    }),
  });
  assert.deepEqual(finals, ["The candles are lit."]);
  assert.equal(speaking[speaking.length - 1], null, "the highlight clears when the turn ends");
});

test("a second response starts from empty, not from the previous turn's text", async () => {
  nextResponse = new Response("v=0\r\n", { status: 201 });
  const partials: string[] = [];
  await openaiRealtimeProvider.clientAdapter.connect(sdpGrant, fakeMic, {
    ...noopCallbacks,
    onPartialTranscript(_role: string, text: string) { partials.push(text); },
  });
  const delta = (delta: string) =>
    lastDataChannel?.onmessage?.({
      data: JSON.stringify({ type: "response.output_audio_transcript.delta", delta }),
    });
  delta("First.");
  lastDataChannel?.onmessage?.({
    data: JSON.stringify({ type: "response.output_audio_transcript.done", transcript: "First." }),
  });
  delta("Second.");
  assert.deepEqual(partials, ["First.", "Second."]);
});

test("sendText queues a user item, asks for a response, and reports the turn", async () => {
  nextResponse = new Response("v=0\r\n", { status: 201 });
  const userFinals: string[] = [];
  const session = await openaiRealtimeProvider.clientAdapter.connect(sdpGrant, fakeMic, {
    ...noopCallbacks,
    onUserTranscriptFinal(text: string) { userFinals.push(text); },
  });
  assert.ok(session.sendText);
  session.sendText("  say that again  ");
  assert.deepEqual(
    lastDataChannel?.sent.map((ev) => ev.type),
    ["conversation.item.create", "response.create"],
  );
  assert.deepEqual(lastDataChannel?.sent[0].item?.content, [
    { type: "input_text", text: "say that again" },
  ]);
  // A typed turn never passes through input-audio transcription, so the
  // adapter is the only thing that can put it in the transcript.
  assert.deepEqual(userFinals, ["say that again"]);
  session.sendText("   ");
  assert.equal(lastDataChannel?.sent.length, 2, "a blank reply sends nothing");
});

test("a typed reply mid-answer cancels the response first, and never otherwise", async () => {
  nextResponse = new Response("v=0\r\n", { status: 201 });
  const session = await openaiRealtimeProvider.clientAdapter.connect(sdpGrant, fakeMic, noopCallbacks);
  assert.ok(session.sendText && session.interrupt);
  // Nothing in flight: `response.cancel` with no active response comes back as
  // an error event, so it must not be sent.
  session.interrupt();
  assert.deepEqual(lastDataChannel?.sent.map((ev) => ev.type), []);

  lastDataChannel?.onmessage?.({
    data: JSON.stringify({ type: "response.output_audio_transcript.delta", delta: "Once upon" }),
  });
  session.sendText("stop");
  assert.deepEqual(
    lastDataChannel?.sent.map((ev) => ev.type),
    ["response.cancel", "output_audio_buffer.clear", "conversation.item.create", "response.create"],
  );
});

const emitRealtime = (event: Record<string, unknown>) => lastDataChannel?.onmessage?.({ data: JSON.stringify(event) });

test("interrupt cancels and clears a response before its first playback notification arrives", async () => {
  nextResponse = new Response("v=0\r\n", { status: 201 });
  const session = await openaiRealtimeProvider.clientAdapter.connect(sdpGrant, fakeMic, noopCallbacks);
  assert.ok(session.interrupt);
  emitRealtime({ type: "response.created", response: { id: "r1" } });
  session.interrupt();
  assert.deepEqual(lastDataChannel?.sent.map((e) => e.type), ["response.cancel", "output_audio_buffer.clear"]);
});

test("a typed replacement clears old audio even when its started event is delayed", async () => {
  nextResponse = new Response("v=0\r\n", { status: 201 });
  const partials: string[] = [];
  const session = await openaiRealtimeProvider.clientAdapter.connect(sdpGrant, fakeMic, {
    ...noopCallbacks, onPartialTranscript: (_role, text) => partials.push(text),
  });
  assert.ok(session.sendText);
  emitRealtime({ type: "response.created", response: { id: "r1" } });
  session.sendText("New question");
  assert.deepEqual(lastDataChannel?.sent.map((e) => e.type), [
    "response.cancel", "output_audio_buffer.clear", "conversation.item.create", "response.create",
  ]);
  emitRealtime({ type: "output_audio_buffer.started", response_id: "r1" });
  emitRealtime({ type: "response.output_audio_transcript.delta", response_id: "r1", delta: "Old answer" });
  assert.deepEqual(partials, []);
});

test("stop clears buffered audio after generation has finished", async () => {
  nextResponse = new Response("v=0\r\n", { status: 201 });
  const speaking: (string | null)[] = [];
  const session = await openaiRealtimeProvider.clientAdapter.connect(sdpGrant, fakeMic, {
    ...noopCallbacks, onSpeaking(text: string | null) { speaking.push(text); },
  });
  assert.ok(session.interrupt);
  emitRealtime({ type: "response.created", response: { id: "r1" } });
  emitRealtime({ type: "output_audio_buffer.started", response_id: "r1" });
  emitRealtime({ type: "response.output_audio_transcript.delta", response_id: "r1", delta: "Still being heard." });
  emitRealtime({ type: "response.output_audio_transcript.done", response_id: "r1", transcript: "Still being heard." });
  emitRealtime({ type: "response.done", response: { id: "r1", status: "completed" } });
  assert.equal(speaking.at(-1), "Still being heard.", "generation completion must not hide Stop speaking");
  session.interrupt();
  assert.deepEqual(lastDataChannel?.sent.map((e) => e.type), ["output_audio_buffer.clear"]);
  assert.equal(speaking.at(-1), null);
});

test("interrupt cancels generation and clears playback before a typed turn", async () => {
  nextResponse = new Response("v=0\r\n", { status: 201 });
  const session = await openaiRealtimeProvider.clientAdapter.connect(sdpGrant, fakeMic, noopCallbacks);
  assert.ok(session.sendText);
  emitRealtime({ type: "response.created", response: { id: "r1" } });
  emitRealtime({ type: "output_audio_buffer.started", response_id: "r1" });
  session.sendText("New question");
  assert.deepEqual(lastDataChannel?.sent.map((e) => e.type), [
    "response.cancel", "output_audio_buffer.clear", "conversation.item.create", "response.create",
  ]);
});

test("a failed response surfaces its provider error even without an error event", async () => {
  nextResponse = new Response("v=0\r\n", { status: 201 });
  const errors: Error[] = [];
  await openaiRealtimeProvider.clientAdapter.connect(sdpGrant, fakeMic, { ...noopCallbacks, onError(error: Error) { errors.push(error); } });
  emitRealtime({ type: "response.done", response: { status: "failed", status_details: { error: { message: "Quota exhausted" } } } });
  assert.equal(errors.length, 1);
  assert.ok(errors[0] instanceof VoiceConnectError);
  assert.equal(errors[0].hint, "Quota exhausted");
});

test("connect waits for the data channel before exposing a live session", async () => {
  nextResponse = new Response("v=0\r\n", { status: 201 });
  channelReadyState = "connecting";
  let connected = false;
  const pending = openaiRealtimeProvider.clientAdapter.connect(sdpGrant, fakeMic, noopCallbacks).then((session) => { connected = true; return session; });
  await new Promise(setImmediate);
  try {
    assert.equal(connected, false);
  } finally {
    assert.ok(lastDataChannel);
    lastDataChannel.readyState = "open";
    lastDataChannel.onopen?.();
    channelReadyState = "open";
    await pending;
  }
});

test("aborting a pending connection closes the peer and rejects", async () => {
  nextResponse = new Response("v=0\r\n", { status: 201 });
  channelReadyState = "connecting";
  peerClosed = 0;
  const abort = new AbortController();
  const pending = openaiRealtimeProvider.clientAdapter.connect(sdpGrant, fakeMic, noopCallbacks, abort.signal);
  await new Promise(setImmediate);
  abort.abort();
  channelReadyState = "open";
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(peerClosed, 1);
});

test("interrupted and superseded responses cannot revive speech or finish a newer turn", async () => {
  const { createRealtimeEventStream } = await import("./openai-realtime.ts");
  const spoken: (string | null)[] = [];
  const finals: string[] = [];
  const stream = createRealtimeEventStream({
    ...noopCallbacks,
    onSpeaking(text) { spoken.push(text); },
    onAssistantTranscriptFinal(text) { finals.push(text); },
  });
  const emit = (event: unknown) => stream.handle(JSON.stringify(event));
  emit({ type: "response.created", response: { id: "old" } });
  emit({ type: "response.output_audio_transcript.delta", response_id: "old", delta: "Old" });
  stream.interrupt();
  emit({ type: "output_audio_buffer.started", response_id: "old" });
  emit({ type: "response.output_audio_transcript.delta", response_id: "old", delta: " unheard" });
  emit({ type: "response.output_audio_transcript.done", response_id: "old", transcript: "Old unheard" });
  assert.equal(spoken.at(-1), null);
  assert.equal(stream.isPlaying(), false);
  assert.deepEqual(finals, []);
  emit({ type: "response.created", response: { id: "new" } });
  emit({ type: "response.output_audio_transcript.delta", response_id: "new", delta: "New" });
  emit({ type: "output_audio_buffer.started", response_id: "new" });
  emit({ type: "response.done", response: { id: "old" } });
  emit({ type: "output_audio_buffer.cleared", response_id: "old" });
  assert.equal(stream.isResponding(), true);
  assert.equal(stream.isPlaying(), true);
  assert.equal(spoken.at(-1), "New");
});

test("transcript item keys survive interleaving and interrupted prefixes settle without persistence", async () => {
  const { createRealtimeEventStream } = await import("./openai-realtime.ts");
  const { applyPartial, applyFinal, applyInterrupted, emptyTranscript } = await import("./call-transcript.ts");
  let transcript = emptyTranscript;
  const persisted: string[] = [];
  const stream = createRealtimeEventStream({
    ...noopCallbacks,
    onPartialTranscript(role, text, key) { transcript = applyPartial(transcript, role, text, key); },
    onAssistantTranscriptFinal(text, key) { persisted.push(text); transcript = applyFinal(transcript, "assistant", text, key); },
    onUserTranscriptFinal(text, key) { transcript = applyFinal(transcript, "user", text, key); },
    onTranscriptInterrupted(role, key) { transcript = applyInterrupted(transcript, role, key); },
  });
  const emit = (event: unknown) => stream.handle(JSON.stringify(event));
  emit({ type: "response.created", response: { id: "r1" } });
  emit({ type: "response.output_audio_transcript.delta", response_id: "r1", item_id: "a1", content_index: 0, delta: "Hello" });
  emit({ type: "conversation.item.input_audio_transcription.completed", item_id: "u1", content_index: 0, transcript: "Next question" });
  emit({ type: "response.output_audio_transcript.done", response_id: "r1", item_id: "a1", content_index: 0, transcript: "Hello Val." });
  assert.deepEqual(transcript.turns.map(t => [t.role, t.text, t.final]), [["assistant", "Hello Val.", true], ["user", "Next question", true]]);
  emit({ type: "response.created", response: { id: "r2" } });
  emit({ type: "response.output_audio_transcript.delta", response_id: "r2", item_id: "a2", delta: "Interrupted prefix" });
  stream.interrupt();
  assert.equal(transcript.turns.at(-1)?.final, true);
  assert.deepEqual(persisted, ["Hello Val."], "settling an interrupted caption must not persist it as a completed turn");
  emit({ type: "response.created", response: { id: "r3" } });
  emit({ type: "response.output_audio_transcript.delta", response_id: "r3", item_id: "a3", delta: "New reply" });
  emit({ type: "response.output_audio_transcript.done", response_id: "r2", item_id: "a2", transcript: "Old late final" });
  assert.deepEqual(transcript.turns.slice(-2).map(t => [t.text, t.final]), [["Interrupted prefix", true], ["New reply", false]]);
});

test("a late user completion does not clear another item's accumulated caption", async () => {
  const { createRealtimeEventStream } = await import("./openai-realtime.ts");
  const partials: string[] = [];
  const stream = createRealtimeEventStream({ ...noopCallbacks,
    onPartialTranscript(_role, text) { partials.push(text); },
  });
  const emit = (event: unknown) => stream.handle(JSON.stringify(event));
  emit({ type: "conversation.item.input_audio_transcription.delta", item_id: "u1", delta: "First" });
  emit({ type: "conversation.item.input_audio_transcription.delta", item_id: "u2", delta: "Second question " });
  emit({ type: "conversation.item.input_audio_transcription.completed", item_id: "u1", transcript: "First." });
  emit({ type: "conversation.item.input_audio_transcription.delta", item_id: "u2", delta: "continues" });
  assert.equal(partials.at(-1), "Second question continues");
});
