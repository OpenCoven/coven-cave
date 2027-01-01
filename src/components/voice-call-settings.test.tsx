import type { ComponentProps, ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi, type Mock } from "vitest";
import type { Familiar } from "@/lib/types";
const mocks = vi.hoisted(() => ({ announce: vi.fn() }));
vi.mock("@/components/ui/live-region", () => ({ useAnnouncer: () => ({ announce: mocks.announce }) }));
vi.mock("@/components/ui/modal", () => ({ Modal: ({ children, footerActions }: { children?: ReactNode; footerActions?: ReactNode }) => <div>{children}{footerActions}</div> }));
vi.mock("@/components/ui/button", () => ({ Button: (props: ComponentProps<"button">) => <button {...props} /> }));
vi.mock("@/components/ui/select", () => ({ StandardSelect: (props: Record<string, unknown>) => <select {...props} /> }));
import { VoiceCallSettings, type FamiliarVoiceSelection } from "./voice-call-settings";
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
type SavedVoice = { voiceProvider: string; voiceModel: string | null; voiceName: string | null };
let renderer: ReactTestRenderer | null = null;
let saved: Mock<(selection: FamiliarVoiceSelection) => void>;
let closed: Mock<() => void>;
let configRequests: { familiars: Record<string, SavedVoice> }[];
const familiar: Familiar = { id: "f1", display_name: "Salem", role: "Companion", voiceProvider: "openai", voiceModel: "gpt-realtime", voiceName: "verse" };
beforeEach(() => {
  saved = vi.fn(); closed = vi.fn(); configRequests = [];
  vi.stubGlobal("window", { dispatchEvent: vi.fn() });
  vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (url, init) => {
    if (url === "/api/config") { configRequests.push(JSON.parse(String(init?.body))); return Response.json({ ok: true }); }
    return Response.json({ ok: true, voices: [{ id: "21m00Tcm4TlvDq8ikWAM", name: "Rachel" }, { id: "EXAVITQu4vr4xnSDxMaL", name: "Bella" }], models: [{ id: "eleven_v3_conversational", name: "v3 Conversational" }, { id: "eleven_flash_v2_5", name: "Flash" }] });
  }));
});
afterEach(async () => { await act(async () => renderer?.unmount()); renderer = null; vi.unstubAllGlobals(); });
async function mount(value: Familiar = familiar) { await act(async () => { renderer = create(<VoiceCallSettings familiar={value} onSaved={saved} onClose={closed} />); }); }
function root() {
  if (!renderer) throw new Error("Nothing is mounted");
  return renderer.root;
}
function select(label: string) {
  const found = root().findByType("div").findAllByType("select").find((n) => n.props.label === label);
  if (!found) throw new Error(`No "${label}" menu`);
  return found;
}
const findButton = (text: string) => root().findAllByType("button").find((n) => n.props.children === text);
function button(text: string) {
  const found = findButton(text);
  if (!found) throw new Error(`No "${text}" button`);
  return found;
}

test("provider switch saves compatible defaults atomically and refreshes the familiar", async () => {
  await mount();
  await act(async () => select("Voice provider").props.onChange("elevenlabs"));
  expect(select("Voice delivery").props.value).toBe("eleven_v3_conversational");
  await act(async () => select("Familiar voice").props.onChange("EXAVITQu4vr4xnSDxMaL"));
  await act(async () => button("Save and reconnect").props.onClick());
  expect(configRequests).toEqual([{ familiars: { f1: { voiceProvider: "elevenlabs", voiceModel: "eleven_v3_conversational", voiceName: "EXAVITQu4vr4xnSDxMaL" } } }]);
  expect(saved).toHaveBeenCalledWith({ voiceProvider: "elevenlabs", voiceModel: "eleven_v3_conversational", voiceName: "EXAVITQu4vr4xnSDxMaL" });
  expect(window.dispatchEvent).toHaveBeenCalled();
});

test("opening settings preserves an explicitly saved model and voice", async () => {
  await mount();
  await act(async () => button("Save and reconnect").props.onClick());
  expect(saved).toHaveBeenCalledWith({ voiceProvider: "openai", voiceModel: "gpt-realtime", voiceName: "verse" });
});

test("failed save keeps the call and selection intact for retry", async () => {
  await mount();
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ok: false }, { status: 500 }));
  await act(async () => button("Save and reconnect").props.onClick());
  expect(saved).not.toHaveBeenCalled();
  expect(root().findByProps({ role: "alert" }).props.children).toMatch(/Couldn't confirm/);
  expect(select("Familiar voice").props.value).toBe("verse");
  await act(async () => button("Save and reconnect").props.onClick());
  expect(saved).toHaveBeenCalledTimes(1);
});

test("catalog errors offer recovery and cannot be saved as an empty catalog", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ok: false, error: "vault_key_unresolved", missingKey: "ELEVENLABS_API_KEY" }, { status: 503 }));
  await mount({ ...familiar, voiceProvider: "elevenlabs", voiceModel: undefined, voiceName: undefined });
  expect(button("Save and reconnect").props.disabled).toBe(true);
  expect(findButton("Retry voices")).toBeDefined();
  await act(async () => button("Retry voices").props.onClick());
  expect(select("Familiar voice").props.options.length).toBe(2);
});

test.each(["familiar", "local"])("%s keeps system speech available during a local catalog outage", async provider => {
  await mount();
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ok: false }, { status: 503 }));
  await act(async () => select("Voice provider").props.onChange(provider));
  expect(select("Familiar voice").props.value).toBe("");
  expect(button("Save and reconnect").props.disabled).toBe(false);
  expect(findButton("Retry voices")).toBeDefined();
  await act(async () => button("Save and reconnect").props.onClick());
  expect(configRequests[0].familiars.f1).toEqual({ voiceProvider: provider, voiceModel: provider === "local" ? "llama3.2" : null, voiceName: null });
});

test("a catalog outage preserves an explicit local voice until the user chooses system speech", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ok: false }, { status: 503 }));
  await mount({ ...familiar, voiceProvider: "familiar", voiceModel: undefined, voiceName: "piper-amy-medium-en-us" });
  expect(select("Familiar voice").props.value).toBe("piper-amy-medium-en-us");
  expect(button("Save and reconnect").props.disabled).toBe(true);
  await act(async () => button("Save and reconnect").props.onClick());
  expect(saved).not.toHaveBeenCalled();
  await act(async () => select("Familiar voice").props.onChange(""));
  expect(button("Save and reconnect").props.disabled).toBe(false);
  await act(async () => button("Save and reconnect").props.onClick());
  expect(configRequests[0].familiars.f1.voiceName).toBe(null);
});

test("unmount cancels an outstanding save and cannot reconnect later", async () => {
  await mount();
  const { promise, resolve: finish } = Promise.withResolvers<Response>();
  let signal!: AbortSignal | null | undefined;
  vi.mocked(fetch).mockImplementationOnce((_url, init) => { signal = init?.signal; return promise; });
  await act(async () => button("Save and reconnect").props.onClick());
  await act(async () => renderer?.unmount()); renderer = null;
  expect(signal?.aborted).toBe(true);
  await act(async () => finish(Response.json({ ok: true })));
  expect(saved).not.toHaveBeenCalled();
});
