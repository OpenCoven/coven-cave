// Behaviour cover for Familiar → Projects (#6731). The source contract pins
// the wiring; this drives the page through the states the wiring exists for:
// a request latched before the page mounts, a request about a familiar the
// page is not on, and a page that is on no single familiar at all.
import type { ComponentProps, ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { ChatFamiliarCapabilities } from "./chat-familiar-capabilities";
import { FAMILIAR_OPEN_PROJECTS_EVENT, consumeFamiliarProjectsPending, markFamiliarProjectsPending } from "@/lib/familiar-projects-events";
import { markFamiliarSettingsPending } from "@/lib/chat-tab-events";
import type { Familiar } from "@/lib/types";

vi.mock("@/lib/use-viewport", () => ({ useVisualViewport: () => ({ height: 900, offsetTop: 0 }) }));
vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("@/components/ui/skeleton", () => ({ SkeletonRows: () => null }));
vi.mock("@/components/familiar-avatar", () => ({ FamiliarAvatar: () => null }));
vi.mock("@/components/ui/button", () => ({ Button: ({ children }: { children?: ReactNode }) => <button>{children}</button> }));
vi.mock("@/components/ui/select", () => ({ StandardSelect: () => null }));
vi.mock("@/components/ui/tabs", () => ({
  PageTabs: ({ value, items, onChange }: { value: string; items: { id: string; label: ReactNode }[]; onChange: (id: string) => void }) => (
    <div data-tabs={items.map((item) => item.id).join(",")} data-value={value}>
      {items.map((item) => <button key={item.id} data-tab={item.id} onClick={() => onChange(item.id)}>{item.label}</button>)}
    </div>
  ),
}));
vi.mock("@/lib/familiar-resolve", () => ({ useResolvedFamiliars: (familiars: Familiar[]) => familiars }));
vi.mock("@/components/lazy-surfaces", () => ({
  ProjectsView: ({ activeFamiliarId, lockFamiliar }: { activeFamiliarId?: string | null; lockFamiliar?: boolean }) => <div data-projects data-familiar={activeFamiliarId ?? "none"} data-locked={lockFamiliar ? "yes" : "no"} />,
}));
vi.mock("@/lib/familiar-studio-context", () => ({ openFamiliarStudioSettingsTab: vi.fn() }));
vi.mock("@/lib/voice/registry", () => ({ listVoiceProviders: () => [] }));
vi.mock("@/lib/use-runtime-model-options", () => ({
  inventoryProvenanceLabel: () => "",
  useRuntimeModelInventory: () => ({ models: [], loading: false, provenance: null, defaultOwner: "cave" }),
}));
vi.mock("@/components/familiar-tab-skills", () => ({ FamiliarSkillsSection: () => null }));
vi.mock("@/components/familiar-tab-identity", () => ({ FamiliarIdentitySection: () => <div data-identity /> }));
vi.mock("@/components/familiar-tab-mcp", () => ({ FamiliarMcpSection: () => null }));
vi.mock("@/components/familiar-tab-settings", () => ({ FamiliarSettingsSection: () => <div data-settings /> }));
vi.mock("@/lib/startup-gate", () => ({ whenStartupSettled: () => new Promise(() => {}) }));
vi.mock("@/lib/shared-json-fetch", () => ({ sharedJsonFetch: vi.fn() }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const nova: Familiar = { id: "nova", display_name: "Nova", name: "nova", role: "Builder", harness: "codex" };
const sage: Familiar = { id: "sage", display_name: "Sage", name: "sage", role: "Reviewer", harness: "codex" };

let events: EventTarget;
beforeEach(() => {
  events = new EventTarget();
  const storage = new Map<string, string>();
  vi.stubGlobal("CustomEvent", class extends Event { detail: unknown; constructor(type: string, options: CustomEventInit = {}) { super(type); this.detail = options.detail; } });
  vi.stubGlobal("ResizeObserver", undefined);
  vi.stubGlobal("window", {
    addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events), setTimeout, clearTimeout,
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  });
});
afterEach(() => { consumeFamiliarProjectsPending(); vi.unstubAllGlobals(); });

function page(overrides: Partial<ComponentProps<typeof ChatFamiliarCapabilities>> = {}) {
  const onFamiliarScopeChange = vi.fn();
  const base = { familiar: nova, familiars: [nova, sage], selectedFamiliarIds: new Set(["nova"]), onFamiliarScopeChange };
  return { props: { ...base, ...overrides }, onFamiliarScopeChange };
}
const projects = (renderer: ReactTestRenderer) => renderer.root.findAllByProps({ "data-projects": true });
const tabs = (renderer: ReactTestRenderer) => renderer.root.find((node) => node.props["data-tabs"] !== undefined);

test("Familiar opens on Identity and offers Projects between MCP and Settings", async () => {
  const { props } = page();
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<ChatFamiliarCapabilities {...props} />); });
  expect(tabs(renderer).props["data-tabs"]).toBe("identity,skills,mcp,projects,settings");
  expect(tabs(renderer).props["data-value"]).toBe("identity");
  expect(projects(renderer)).toHaveLength(0);

  await act(async () => { renderer.root.findByProps({ "data-tab": "projects" }).props.onClick(); });
  expect(projects(renderer)[0].props, "the page's familiar drives the console, which is locked to it").toMatchObject({ "data-familiar": "nova", "data-locked": "yes" });
  await act(async () => { renderer.unmount(); });
});

test("a Projects request latched before the page mounts opens Projects, once", async () => {
  // ⌘9, /projects, global search and the Board inspector all fire from a
  // surface where this page is not mounted.
  markFamiliarProjectsPending();
  const { props, onFamiliarScopeChange } = page();
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<ChatFamiliarCapabilities {...props} />); });
  expect(tabs(renderer).props["data-value"]).toBe("projects");
  expect(projects(renderer)[0].props["data-familiar"]).toBe("nova");
  expect(onFamiliarScopeChange, "no familiar was named, so the page stays where it is").not.toHaveBeenCalled();

  // The request was consumed: leaving Projects sticks, and so does a remount.
  await act(async () => { renderer.root.findByProps({ "data-tab": "identity" }).props.onClick(); });
  expect(tabs(renderer).props["data-value"]).toBe("identity");
  await act(async () => { renderer.unmount(); });
  await act(async () => { renderer = create(<ChatFamiliarCapabilities {...props} />); });
  expect(projects(renderer), "a later visit starts on Identity again").toHaveLength(0);
  await act(async () => { renderer.unmount(); });
});

test("the live event opens Projects on a page that is already mounted", async () => {
  const { props } = page();
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<ChatFamiliarCapabilities {...props} />); });
  await act(async () => {
    markFamiliarProjectsPending();
    window.dispatchEvent(new CustomEvent(FAMILIAR_OPEN_PROJECTS_EVENT, { detail: { familiarId: null } }));
  });
  expect(tabs(renderer).props["data-value"]).toBe("projects");
  expect(consumeFamiliarProjectsPending(), "the event path clears the latch too").toBeNull();
  await act(async () => { renderer.unmount(); });
});

test("a request about another familiar moves the page to that familiar before Projects opens", async () => {
  // #6451: a refused split or side chat can belong to a different familiar
  // from the one the sidebar has active. Grants shown are the page familiar's.
  markFamiliarProjectsPending("sage");
  const { props, onFamiliarScopeChange } = page();
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<ChatFamiliarCapabilities {...props} />); });
  expect(onFamiliarScopeChange).toHaveBeenCalledWith("sage", { preserveSurface: true });
  expect(projects(renderer), "Nova's page never shows the console for a request about Sage").toHaveLength(0);

  // The Workspace applies the scope change.
  await act(async () => {
    renderer.update(<ChatFamiliarCapabilities {...props} familiar={sage} selectedFamiliarIds={new Set(["sage"])} />);
  });
  expect(tabs(renderer).props["data-value"]).toBe("projects");
  expect(projects(renderer)[0].props).toMatchObject({ "data-familiar": "sage", "data-locked": "yes" });
  await act(async () => { renderer.unmount(); });
});

test("switching familiar while Projects is open shows the next familiar's access", async () => {
  // The console has no picker on this page: the sidebar is the picker. A
  // switch must not send the person back to Identity to reopen Projects.
  const { props } = page();
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<ChatFamiliarCapabilities {...props} />); });
  await act(async () => { renderer.root.findByProps({ "data-tab": "projects" }).props.onClick(); });
  await act(async () => {
    renderer.update(<ChatFamiliarCapabilities {...props} familiar={sage} selectedFamiliarIds={new Set(["sage"])} />);
  });
  expect(projects(renderer)[0].props).toMatchObject({ "data-familiar": "sage", "data-locked": "yes" });

  // Widening to all familiars keeps Projects too, now with its own picker.
  await act(async () => {
    renderer.update(<ChatFamiliarCapabilities {...props} familiar={null} selectedFamiliarIds={new Set()} />);
  });
  expect(projects(renderer)[0].props["data-locked"]).toBe("no");

  // Any other section still resets to Identity on a switch, as before.
  await act(async () => { renderer.root.findByProps({ "data-tab": "familiars" }).props.onClick(); });
  await act(async () => {
    renderer.update(<ChatFamiliarCapabilities {...props} familiar={nova} selectedFamiliarIds={new Set(["nova"])} />);
  });
  expect(tabs(renderer).props["data-value"]).toBe("identity");
  await act(async () => { renderer.unmount(); });
});

test("a request naming a familiar that cannot be shown opens Projects for the page familiar", async () => {
  markFamiliarProjectsPending("gone");
  const { props, onFamiliarScopeChange } = page();
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<ChatFamiliarCapabilities {...props} />); });
  expect(onFamiliarScopeChange).not.toHaveBeenCalled();
  expect(projects(renderer)[0].props["data-familiar"]).toBe("nova");
  await act(async () => { renderer.unmount(); });
});

test("with all familiars in scope, Projects is a section beside the roster and keeps its picker", async () => {
  const { props, onFamiliarScopeChange } = page({ familiar: null, selectedFamiliarIds: new Set() });
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<ChatFamiliarCapabilities {...props} />); });
  expect(tabs(renderer).props["data-tabs"]).toBe("familiars,projects");
  expect(tabs(renderer).props["data-value"]).toBe("familiars");

  await act(async () => {
    markFamiliarProjectsPending("sage");
    window.dispatchEvent(new CustomEvent(FAMILIAR_OPEN_PROJECTS_EVENT, { detail: { familiarId: "sage" } }));
  });
  expect(tabs(renderer).props["data-value"]).toBe("projects");
  expect(projects(renderer)[0].props, "the named familiar is preselected, and the scope is left alone").toMatchObject({ "data-familiar": "sage", "data-locked": "no" });
  expect(onFamiliarScopeChange).not.toHaveBeenCalled();
  await act(async () => { renderer.unmount(); });
});

test("with no familiar summoned, a Projects request still has somewhere to land", async () => {
  markFamiliarProjectsPending();
  const { props } = page({ familiar: null, familiars: [], selectedFamiliarIds: new Set() });
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<ChatFamiliarCapabilities {...props} />); });
  expect(tabs(renderer).props["data-value"]).toBe("projects");
  expect(projects(renderer)[0].props).toMatchObject({ "data-familiar": "none", "data-locked": "no" });
  await act(async () => { renderer.root.findByProps({ "data-tab": "familiars" }).props.onClick(); });
  expect(renderer.root.findAllByProps({ "aria-label": "Empty familiar roster" }).length, "the summon prompt is the other section").toBeGreaterThan(0);
  await act(async () => { renderer.unmount(); });
});

test("a request waits out a roster that is still loading", async () => {
  markFamiliarProjectsPending();
  const { props } = page({ familiar: null, familiars: [], selectedFamiliarIds: new Set(["nova"]), familiarsLoaded: false });
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<ChatFamiliarCapabilities {...props} />); });
  expect(projects(renderer)).toHaveLength(0);
  await act(async () => {
    renderer.update(<ChatFamiliarCapabilities {...props} familiar={nova} familiars={[nova, sage]} familiarsLoaded />);
  });
  expect(projects(renderer)[0].props["data-familiar"]).toBe("nova");
  await act(async () => { renderer.unmount(); });
});

test("a stored projects Settings target selects the Projects section, not Settings", async () => {
  markFamiliarSettingsPending("projects");
  const { props } = page();
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<ChatFamiliarCapabilities {...props} />); });
  expect(tabs(renderer).props["data-value"]).toBe("projects");
  expect(renderer.root.findAllByProps({ "data-settings": true })).toHaveLength(0);
  await act(async () => { renderer.unmount(); });
});
