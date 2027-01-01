import { SegmentedRadioGroup } from "@opencoven/ui/components/ui/segmented-control";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Button } from "@/components/ui/button";
import { LiveRegionProvider } from "@/components/ui/live-region";
import { SPEED_COST_NOTE, type ChatSpeed } from "@/lib/chat-speed";
import { useChatSpeed } from "@/lib/use-chat-speed";
import { ChatSpeedSwitch } from "./chat-speed-switch";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SPEED: ChatSpeed = {
  label: "Speed", defaultValue: "standard",
  values: [
    { value: "standard", label: "Standard" },
    { value: "priority", label: "Fast", description: "2x speed, increased usage", mayCostMore: true },
  ],
};

let renderer: ReactTestRenderer | null = null;
let stored: Map<string, string>;
beforeEach(() => {
  stored = new Map();
  const storage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  };
  vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage: storage }));
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", () => {});
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  vi.unstubAllGlobals();
});

function renderSwitch(value: string | null = null) {
  const change = vi.fn();
  act(() => { renderer = create(<LiveRegionProvider><ChatSpeedSwitch speed={SPEED} value={value} onChange={change} /></LiveRegionProvider>); });
  const group = () => renderer!.root.findByType(SegmentedRadioGroup);
  const button = (name: string) => renderer!.root.findAllByType(Button).find((node) => [node.props.children].flat().join("") === name);
  const text = () => JSON.stringify(renderer!.toJSON());
  return { change, group, button, text, pick: (next: string) => act(() => group().props.onValueChange(next)) };
}

test("the first use of a speed that can cost more shows its cost and waits for a yes", () => {
  const { change, group, button, text, pick } = renderSwitch();
  expect(group().props.value).toBe("standard");
  expect(text()).not.toContain(SPEED_COST_NOTE);

  pick("priority");
  expect(change).not.toHaveBeenCalled();
  expect(group().props.value).toBe("standard");
  expect(text()).toContain("Codex describes Fast as “2x speed, increased usage”.");
  expect(text()).toContain(SPEED_COST_NOTE);

  act(() => button("Keep Standard")!.props.onClick());
  expect(change).not.toHaveBeenCalled();
  expect(button("Use Fast")).toBeUndefined();

  pick("priority");
  act(() => button("Use Fast")!.props.onClick());
  expect(change).toHaveBeenCalledTimes(1);
  expect(change).toHaveBeenLastCalledWith("priority");
});

test("after that yes, the speed is one press, and its cost stays in view while it is on", () => {
  stored.set("cave:speed-cost-seen", JSON.stringify(["priority"]));
  const first = renderSwitch();
  first.pick("priority");
  expect(first.change).toHaveBeenLastCalledWith("priority");
  act(() => renderer!.unmount());

  const on = renderSwitch("priority");
  expect(on.text()).toContain(SPEED_COST_NOTE);
  on.pick("standard");
  expect(on.change).toHaveBeenLastCalledWith(null);
});

function renderHook(familiarId: string, sessionId: string | null) {
  let state!: ReturnType<typeof useChatSpeed>;
  function Probe(props: { familiarId: string | null; sessionId: string | null; }) { state = useChatSpeed(props.familiarId, props.sessionId); return null; }
  act(() => { renderer = create(<Probe familiarId={familiarId} sessionId={sessionId} />); });
  return {
    get state() { return state; },
    open: (nextFamiliar: string | null, nextSession: string | null) => act(() => renderer!.update(<Probe familiarId={nextFamiliar} sessionId={nextSession} />)),
    run: (use: (speed: ReturnType<typeof useChatSpeed>) => void) => act(() => use(state)),
  };
}

test("a speed is used only once this chat's model is known to offer it", () => {
  stored.set("cave:chat-speed:one", JSON.stringify({ value: "priority", label: "Fast" }));
  const chat = renderHook("nova", "one");
  expect(chat.state.value).toBeNull();
  expect(chat.state.notice).toBeNull();
  chat.run((speed) => speed.report(SPEED));
  expect(chat.state.value).toBe("priority");
});

test("a new chat's speed follows it onto its session, and reaches no other chat", () => {
  const chat = renderHook("nova", null);
  chat.run((speed) => speed.report(SPEED));
  chat.run((speed) => speed.choose("priority"));
  expect(chat.state.value).toBe("priority");
  chat.run((speed) => speed.adopt("minted"));
  chat.open("nova", "minted");
  expect(chat.state.value).toBe("priority");

  chat.open("nova", "other");
  expect(chat.state.value).toBeNull();
  chat.run((speed) => speed.report(SPEED));
  expect(chat.state.value).toBeNull();
  chat.open("nova", null);
  chat.run((speed) => speed.report(SPEED));
  expect(chat.state.value).toBeNull();

  chat.open("nova", "minted");
  chat.run((speed) => speed.report(SPEED));
  expect(chat.state.value).toBe("priority");
});

test("another chat's model never resets this chat's speed", () => {
  stored.set("cave:chat-speed:fast", JSON.stringify({ value: "priority", label: "Fast" }));
  const chat = renderHook("nova", "plain");
  chat.run((speed) => speed.report(null));
  chat.open("nova", "fast");
  expect(chat.state.notice).toBeNull();
  expect(stored.get("cave:chat-speed:fast")).toBeDefined();
});

test("a model without the chosen speed puts the chat back to Standard, says so, and stays there", () => {
  const chat = renderHook("nova", "one");
  chat.run((speed) => speed.report(SPEED));
  chat.run((speed) => speed.choose("priority"));
  chat.run((speed) => speed.report(undefined));
  expect(chat.state.notice).toBeNull();
  chat.run((speed) => speed.report(null));
  expect(chat.state.value).toBeNull();
  expect(chat.state.notice).toBe("Speed is back to Standard. Fast isn’t available for this chat’s model right now.");
  expect(stored.has("cave:chat-speed:one")).toBe(false);
  // The model that has it doesn't turn it back on by itself.
  chat.run((speed) => speed.report(SPEED));
  expect(chat.state.value).toBeNull();
  chat.run((speed) => speed.dismissNotice());
  expect(chat.state.notice).toBeNull();
});
