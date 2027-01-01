// A podcast transcript names the voice each speaker was rendered in. The
// render config stores provider voice ids, and the transcript used to print
// them raw ("21m00Tcm4TlvDq8ikWAM"). It now shows the voice's display name
// when the local or ElevenLabs catalog knows it, and nothing otherwise
// (Cave #6919).

import type { ComponentProps } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";

import { textContent } from "../../../tests/fixtures/react-rendered-text.ts";
import { PodcastTranscript } from "./podcast-transcript";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const RACHEL = "21m00Tcm4TlvDq8ikWAM";
const DOMI = "AZnzlk1XvdvUeBnXmlld";
const SCRIPT: ComponentProps<typeof PodcastTranscript>["script"] = [
  { id: "s1", speaker: "host", text: "Welcome back." },
  { id: "s2", speaker: "guest", text: "Glad to be here." },
];

function stubCatalogs({ local = [], eleven = null }: {
  local?: { id: string; name: string; engine: string; ready: boolean; verified: boolean }[];
  eleven?: { id: string; name: string }[] | null;
} = {}) {
  const fetcher = vi.fn(async (url) => {
    if (String(url) === "/api/voice/engines") {
      return new Response(JSON.stringify({
        ok: true,
        ttsVoices: local,
        runtimes: { piper: { available: true }, kokoro: { available: false } },
      }));
    }
    if (String(url) === "/api/voice/elevenlabs/catalog") {
      return eleven
        ? new Response(JSON.stringify({ ok: true, voices: eleven, models: [] }))
        : new Response(JSON.stringify({ ok: false, error: "vault_key_unresolved" }), { status: 400 });
    }
    throw new Error(`unexpected fetch ${url}`);
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

async function render(props: Partial<ComponentProps<typeof PodcastTranscript>>) {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<PodcastTranscript script={SCRIPT} {...props} />);
  });
  // Let the catalog lookups settle.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return renderer;
}

afterEach(() => vi.unstubAllGlobals());

test("the cast shows ElevenLabs display names, never voice ids", async () => {
  stubCatalogs({ eleven: [{ id: RACHEL, name: "Rachel" }, { id: DOMI, name: "Domi" }] });
  const renderer = await render({ voices: { host: RACHEL, guest: DOMI }, voice: RACHEL });
  const cast = textContent(renderer.root.findByProps({ className: "podcast-transcript__cast" }).children);
  expect(cast).toBe("HostRachelGuestDomi");
  expect(cast).not.toContain(RACHEL);
  await act(async () => renderer.unmount());
});

test("an unknown voice shows nothing rather than its id", async () => {
  // A catalog entry whose name is only its id counts as unknown too.
  stubCatalogs({ eleven: [{ id: DOMI, name: DOMI }] });
  const renderer = await render({ voices: { host: RACHEL, guest: DOMI } });
  const cast = textContent(renderer.root.findByProps({ className: "podcast-transcript__cast" }).children);
  expect(cast).toBe("HostGuest");
  await act(async () => renderer.unmount());
});

test("a local narrator voice reads by its catalog name", async () => {
  stubCatalogs({ local: [{ id: "piper-amy", name: "Amy", engine: "piper", ready: true, verified: true }] });
  const renderer = await render({
    script: [{ id: "s1", text: "A single narrator." }],
    voice: "piper-amy",
  });
  const cast = textContent(renderer.root.findByProps({ className: "podcast-transcript__cast" }).children);
  expect(cast).toBe("Single narratorAmy");
  await act(async () => renderer.unmount());
});
