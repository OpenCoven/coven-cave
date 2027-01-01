// Behaviour cover for the Familiar page's quick binding selects (#6772). Local
// Codex backends (Ollama, LM Studio) have no harness default, so the Model
// select offers only real models there, as the composer chip does; every other
// harness keeps its default row. The Harness select is single-choice and says so.
import type { ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { StandardSelectOption } from "@/components/ui/select";
import type { Familiar } from "@/lib/types";
import { ChatFamiliarCapabilities } from "./chat-familiar-capabilities";

vi.mock("@/lib/use-viewport", () => ({ useVisualViewport: () => ({ height: 900, offsetTop: 0 }) }));
vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("@/components/ui/skeleton", () => ({ SkeletonRows: () => null }));
vi.mock("@/components/familiar-avatar", () => ({ FamiliarAvatar: () => null }));
vi.mock("@/components/ui/button", () => ({ Button: ({ children }: { children: ReactNode }) => <button>{children}</button> }));
vi.mock("@/components/ui/select", () => ({
  StandardSelect: ({ label, value, options, placeholder }: {
    label: string;
    value: string;
    options: StandardSelectOption<string>[];
    placeholder?: string;
  }) => (
    <div data-select={label} data-value={value} data-placeholder={placeholder ?? ""} data-options={JSON.stringify(options)} />
  ),
}));
vi.mock("@/components/ui/tabs", () => ({ PageTabs: () => null }));
vi.mock("@/lib/familiar-resolve", () => ({ useResolvedFamiliars: (familiars: Familiar[]) => familiars }));
vi.mock("@/components/lazy-surfaces", () => ({ ProjectsView: () => null }));
vi.mock("@/lib/familiar-studio-context", () => ({ openFamiliarStudioSettingsTab: vi.fn() }));
vi.mock("@/lib/voice/registry", () => ({ listVoiceProviders: () => [] }));
vi.mock("@/lib/use-runtime-model-options", () => ({
  inventoryProvenanceLabel: () => "Live",
  useRuntimeModelInventory: (harness: string) => ({
    models: harness.startsWith("codex-")
      ? [{ id: "qwen3:8b", label: "Qwen3 8B" }]
      : [{ id: "gpt-5.5", label: "GPT-5.5" }],
    loading: false,
    provenance: "live",
    defaultOwner: "runtime",
  }),
}));
vi.mock("@/components/familiar-tab-skills", () => ({ FamiliarSkillsSection: () => null }));
vi.mock("@/components/familiar-tab-identity", () => ({ FamiliarIdentitySection: () => null }));
vi.mock("@/components/familiar-tab-mcp", () => ({ FamiliarMcpSection: () => null }));
vi.mock("@/components/familiar-tab-settings", () => ({ FamiliarSettingsSection: () => null }));
vi.mock("@/lib/startup-gate", () => ({ whenStartupSettled: () => new Promise(() => {}) }));
vi.mock("@/lib/shared-json-fetch", () => ({ sharedJsonFetch: vi.fn() }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  const events = new EventTarget();
  vi.stubGlobal("CustomEvent", class extends Event {
    detail: unknown;
    constructor(type: string, options: CustomEventInit = {}) { super(type); this.detail = options.detail; }
  });
  vi.stubGlobal("ResizeObserver", undefined);
  vi.stubGlobal("window", {
    addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events), setTimeout, clearTimeout,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

type ShownSelect = { value: string; placeholder: string; options: StandardSelectOption<string>[] };

async function selects(familiar: Familiar): Promise<Record<string, ShownSelect>> {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      <ChatFamiliarCapabilities
        familiar={familiar}
        familiars={[familiar]}
        selectedFamiliarIds={new Set([familiar.id])}
        onFamiliarScopeChange={vi.fn()}
      />,
    );
  });
  const found = renderer.root.findAll((node) => typeof node.props["data-select"] === "string");
  const byLabel = Object.fromEntries(found.map((node) => [node.props["data-select"], {
    value: node.props["data-value"],
    placeholder: node.props["data-placeholder"],
    options: JSON.parse(node.props["data-options"]),
  }]));
  await act(async () => { renderer.unmount(); });
  return byLabel;
}

const familiar = (harness: string, model: string): Familiar => ({ id: "nova", display_name: "Nova", name: "nova", role: "Orchestrator", harness, model });
const modelSelect = (byLabel: Record<string, ShownSelect>) => {
  const label = Object.keys(byLabel).find((key) => key.startsWith("Model"));
  if (!label) throw new Error("no Model select is shown");
  return byLabel[label];
};

test.each(["codex-ollama", "codex-lmstudio"])("%s offers only its models, with no harness default", async (harness) => {
  const model = modelSelect(await selects(familiar(harness, "")));
  expect(model.options.map((option) => option.value)).toEqual(["qwen3:8b"]);
  expect(model.options.some((option) => /default/i.test(option.label))).toBe(false);
  expect(model.placeholder, "an unset local model asks for a choice, as the composer chip does").toBe("Choose model");
});

test("a harness with a default keeps the Harness default row", async () => {
  const model = modelSelect(await selects(familiar("codex", "")));
  expect(model.options[0]).toMatchObject({ value: "", label: "Harness default" });
  expect(model.options.map((option) => option.value)).toEqual(["", "gpt-5.5"]);
});

test("a saved local model outside the inventory stays visible but not selectable", async () => {
  const model = modelSelect(await selects(familiar("codex-ollama", "llama3:70b")));
  expect(model.options.map((option) => option.value)).toEqual(["qwen3:8b", "llama3:70b"]);
  expect(model.options.at(-1)).toMatchObject({ disabled: true, detail: "Saved selection · not in current inventory" });
});

test("the single-choice harness select is labelled Harness", async () => {
  const byLabel = await selects(familiar("codex", ""));
  expect(Object.keys(byLabel)).toContain("Harness");
  expect(Object.keys(byLabel)).not.toContain("Harnesses");
});
