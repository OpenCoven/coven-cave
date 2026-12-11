import { isModelInCatalog, type RuntimeModelOption } from "./runtime-models.ts";
import { canonicalHarnessId } from "./harness-adapters.ts";

/**
 * A runtime-neutral description of controls that may be offered for one
 * selected model.  This is deliberately separate from model inventory: an
 * inventory answer says what can be selected, while this contract says what a
 * selected model can actually honour for this turn.
 */
export type ModelControlFamily =
  | "reasoning"
  | "performance"
  | "verbosity"
  | "output-limit"
  | "modalities"
  | "tool-support";

export type ModelControlDelivery =
  | "native-provider"
  | "runtime-cli"
  | "prompt-only"
  | "unsupported";

export type ModelControlValue = {
  value: string;
  label: string;
};

export type ModelControlValidation = {
  incompatibleWith?: readonly ModelControlFamily[];
};

export type ModelControlCapability = {
  family: ModelControlFamily;
  label: string;
  delivery: ModelControlDelivery;
  values: readonly ModelControlValue[];
  validation: ModelControlValidation;
  /** Provider/CLI wire name. Never expose this as user-facing copy. */
  parameter?: string;
};

export type ModelControlValues = Partial<Record<ModelControlFamily, string>>;

export type LegacyModelControlInput = {
  reasoningEffort?: unknown;
  responseSpeed?: unknown;
};

const MODEL_CONTROL_FAMILIES = new Set<ModelControlFamily>([
  "reasoning",
  "performance",
  "verbosity",
  "output-limit",
  "modalities",
  "tool-support",
]);

const DEFAULT_REASONING_VALUES: readonly ModelControlValue[] = [
  { value: "minimal", label: "Minimal" },
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
];

/** `codex exec -c model_reasoning_effort=<value>`: Codex's own documented
 * levels (CLI 0.162 accepts the key on fresh and resume launches). */
export const CODEX_REASONING_CONTROL_PARAMETER = "model_reasoning_effort";
const CODEX_REASONING_VALUES: readonly ModelControlValue[] = [
  ...DEFAULT_REASONING_VALUES,
  { value: "xhigh", label: "Extra high" },
];

/** `copilot --reasoning-effort <level>` (CLI 1.0.94 help). "none" is not
 * offered: Auto already means "send nothing". */
export const COPILOT_REASONING_CONTROL_PARAMETER = "--reasoning-effort";
const COPILOT_REASONING_VALUES: readonly ModelControlValue[] = [
  ...CODEX_REASONING_VALUES,
  { value: "max", label: "Max" },
];

/** `agy --effort <level>`: the levels come from the selected family's own
 * `agy models` entries (#6851), so a family offers only what it accepts. */
export const AGY_EFFORT_CONTROL_PARAMETER = "--effort";
const AGY_EFFORT_LABELS: Readonly<Record<string, string>> = {
  none: "None",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};

/** The AGY family a selected id names: the family itself, or a legacy
 * effort-suffixed id saved before families (`gemini-4-neon-low`). */
function agyFamilyFor(
  model: string,
  models: readonly RuntimeModelOption[] | undefined,
): RuntimeModelOption | undefined {
  const id = model.replace(/^google\//, "");
  if (!id || !models) return undefined;
  return models.find((option) => option.id.toLowerCase() === id) ??
    models.find((option) => (option.efforts ?? []).some((effort) => `${option.id}-${effort}`.toLowerCase() === id));
}

const reasoning = (
  delivery: ModelControlDelivery,
  parameter?: string,
  values: readonly ModelControlValue[] = DEFAULT_REASONING_VALUES,
): ModelControlCapability => ({
  family: "reasoning",
  label: delivery === "prompt-only" ? "Reasoning guidance" : "Reasoning",
  delivery,
  values,
  validation: {},
  ...(parameter ? { parameter } : {}),
});

const verbosity = (delivery: ModelControlDelivery, parameter?: string): ModelControlCapability => ({
  family: "verbosity",
  label: delivery === "prompt-only" ? "Verbosity guidance" : "Verbosity",
  delivery,
  values: [
    { value: "low", label: "Low" },
    { value: "medium", label: "Medium" },
    { value: "high", label: "High" },
  ],
  validation: {},
  ...(parameter ? { parameter } : {}),
});

/** The values are `coven run --speed`'s own vocabulary: the daemon maps them
 * onto the harness's native effort flag (Claude `--effort low|medium|high`),
 * so Cave never has to translate a Cave-only word at the launch boundary. */
const performance = (delivery: ModelControlDelivery, parameter?: string): ModelControlCapability => ({
  family: "performance",
  label: delivery === "prompt-only" ? "Speed guidance" : "Speed",
  delivery,
  values: [
    { value: "fast", label: "Fast" },
    { value: "balanced", label: "Balanced" },
    { value: "thorough", label: "Thorough" },
  ],
  validation: {},
  ...(parameter ? { parameter } : {}),
});

/** The one runtime-CLI control Cave forwards today, and the wire flag the
 * send route and the model-state route both gate on the same `coven run`
 * help probe. */
export const COVEN_SPEED_CONTROL_PARAMETER = "speed";

/**
 * Return only controls Cave can truthfully deliver for this runtime/model.
 * Unknown and legacy runtime/model pairs intentionally have no controls: that
 * is safer than silently presenting prompt prose as a provider setting.
 */
export function modelControlCapabilities(
  runtime: string,
  model: string | null | undefined,
  /** The runtime's live inventory, for runtimes whose controls depend on it
   * (AGY efforts are per family). Without it those runtimes offer none. */
  options: { models?: readonly RuntimeModelOption[] } = {},
): readonly ModelControlCapability[] {
  // Bindings can retain package/binary aliases from older setup flows. The
  // inventory and launch paths already canonicalize those aliases; controls
  // must use the same identity or a Claude/Hermes capability can disappear
  // only on one surface.
  const canonicalRuntime = canonicalHarnessId(runtime);
  const canonicalModel = model?.trim().toLowerCase() ?? "";

  // Hermes's Responses API transport is OpenAI-compatible only for explicit
  // OpenAI GPT-5 selections. The send route additionally requires that API
  // transport before it emits either parameter.
  if (
    canonicalRuntime === "hermes" &&
    isModelInCatalog("hermes", canonicalModel) &&
    /^openai\/gpt-5(?:[.-]|$)/.test(canonicalModel)
  ) {
    return [
      reasoning("native-provider", "reasoning.effort"),
      verbosity("native-provider", "text.verbosity"),
    ];
  }

  // Claude launches through `coven run claude`, whose `--speed fast|balanced|
  // thorough` the daemon maps onto Claude's own `--effort low|medium|high`
  // (verified in coven-cli's harness tests). That flag is CLI-level, so it is
  // offered for every Claude selection, including the runtime default. The
  // route still gates it on the installed CLI advertising `--speed`.
  //
  // Thinking guidance stays prompt-only: Cave has no verified per-turn flag
  // for Claude's extended thinking. It applies to the runtime default and to
  // catalog models, never to a free-typed id whose behaviour is unknown.
  if (canonicalRuntime === "claude") {
    return [
      ...(canonicalModel === "" || isModelInCatalog("claude", canonicalModel)
        ? [reasoning("prompt-only")]
        : []),
      performance("runtime-cli", COVEN_SPEED_CONTROL_PARAMETER),
    ];
  }

  // Codex and Copilot take a native reasoning level on the direct transports
  // Cave spawns itself (`codex exec -c model_reasoning_effort=…`,
  // `copilot --reasoning-effort …`). Both are CLI-level, so they are offered
  // for every model id; the routes gate them on the direct transport being
  // selected with the flag available (#5905).
  if (canonicalRuntime === "codex") {
    return [reasoning("runtime-cli", CODEX_REASONING_CONTROL_PARAMETER, CODEX_REASONING_VALUES)];
  }
  if (canonicalRuntime === "copilot") {
    return [reasoning("runtime-cli", COPILOT_REASONING_CONTROL_PARAMETER, COPILOT_REASONING_VALUES)];
  }

  // AGY takes `--effort` only with an explicit model, and only an effort the
  // family lists (#6851). The runtime default and an id missing from the live
  // list have no effort control: AGY would reject a guess.
  if (canonicalRuntime === "agy") {
    const efforts = agyFamilyFor(canonicalModel, options.models)?.efforts ?? [];
    const values = efforts
      .filter((effort) => AGY_EFFORT_LABELS[effort])
      .map((effort) => ({ value: effort, label: AGY_EFFORT_LABELS[effort]! }));
    return values.length ? [reasoning("runtime-cli", AGY_EFFORT_CONTROL_PARAMETER, values)] : [];
  }

  return [];
}

/** Drop runtime-CLI controls whose wire flag the selected transport cannot
 * forward, so a client never renders (or sends) a setting the launch could
 * not deliver. `forwardable` names the parameters the launch will honour;
 * the model-state and send routes compute it from the same probes. */
export function withForwardableRuntimeCliControls(
  capabilities: readonly ModelControlCapability[],
  forwardable: ReadonlySet<string>,
): readonly ModelControlCapability[] {
  return capabilities.filter((capability) =>
    capability.delivery !== "runtime-cli" ||
    (capability.parameter !== undefined && forwardable.has(capability.parameter)),
  );
}

export function validateModelControlValues(
  capabilities: readonly ModelControlCapability[],
  values: unknown,
): { values: ModelControlValues; rejected: string[] } {
  if (values === undefined) {
    return { values: {}, rejected: [] };
  }
  if (!values || typeof values !== "object" || Array.isArray(values)) {
    return { values: {}, rejected: ["modelControls"] };
  }
  const requested = values as Record<string, unknown>;
  const allowed = new Map(capabilities.map((capability) => [capability.family, capability]));
  const accepted: ModelControlValues = {};
  const rejected: string[] = [];
  for (const [family, value] of Object.entries(requested)) {
    const capability = allowed.get(family as ModelControlFamily);
    if (!capability || capability.delivery === "unsupported" || typeof value !== "string") {
      rejected.push(family);
      continue;
    }
    if (!capability.values.some((candidate) => candidate.value === value)) {
      rejected.push(family);
      continue;
    }
    accepted[capability.family] = value;
  }
  const rejectedSet = new Set(rejected);
  for (const capability of capabilities) {
    if (accepted[capability.family] === undefined) continue;
    for (const incompatibleFamily of capability.validation.incompatibleWith ?? []) {
      if (accepted[incompatibleFamily] === undefined) continue;
      delete accepted[capability.family];
      delete accepted[incompatibleFamily];
      rejectedSet.add(capability.family);
      rejectedSet.add(incompatibleFamily);
    }
  }
  return { values: accepted, rejected: [...rejectedSet] };
}

/**
 * Translate the historical `reasoningEffort` request field only when the
 * selected model advertises a matching typed capability. This keeps old
 * clients useful for verified reasoning controls. The legacy `responseSpeed`
 * field is never migrated: older clients send its default ("fast") on every
 * turn, and now that Speed is a real runtime flag for Claude, migrating it
 * would silently pin every such turn to the lowest effort. Only an explicit
 * typed `performance` value reaches the launch. Explicit typed values win
 * over the legacy field.
 */
export function modelControlInputWithLegacy(
  capabilities: readonly ModelControlCapability[],
  legacy: LegacyModelControlInput,
  typed: unknown,
): unknown {
  const migrated: ModelControlValues = {};
  const reasoningCapability = capabilities.find((capability) => capability.family === "reasoning");
  if (
    reasoningCapability &&
    typeof legacy.reasoningEffort === "string" &&
    reasoningCapability.values.some((option) => option.value === legacy.reasoningEffort)
  ) {
    migrated.reasoning = legacy.reasoningEffort;
  }
  if (typed === undefined) return migrated;
  if (!typed || typeof typed !== "object" || Array.isArray(typed)) return typed;
  return { ...migrated, ...(typed as Record<string, unknown>) };
}

/**
 * Prompt-only controls are recorded as guidance, not as a runtime/provider
 * acknowledgement. Only capabilities Cave can verify at the delivery boundary
 * may appear in `appliedControls` after a successful run.
 */
export function appliedModelControls(
  capabilities: readonly ModelControlCapability[],
  values: ModelControlValues,
): ModelControlValues {
  const appliedFamilies = new Set(
    capabilities
      .filter((capability) =>
        capability.delivery === "native-provider" || capability.delivery === "runtime-cli",
      )
      .map((capability) => capability.family),
  );
  return Object.fromEntries(
    Object.entries(values).filter(([family]) => appliedFamilies.has(family as ModelControlFamily)),
  ) as ModelControlValues;
}

/**
 * Keep persisted client snapshots structurally safe without pretending that a
 * historical selection is supported by the model selected later. The send
 * boundary performs the capability-specific validation before delivery.
 */
export function cleanModelControlValues(values: unknown): ModelControlValues {
  if (!values || typeof values !== "object" || Array.isArray(values)) return {};
  const clean: ModelControlValues = {};
  for (const [family, value] of Object.entries(values as Record<string, unknown>)) {
    if (!MODEL_CONTROL_FAMILIES.has(family as ModelControlFamily)) continue;
    if (typeof value !== "string" || !value.trim() || value.length > 80) continue;
    clean[family as ModelControlFamily] = value;
  }
  return clean;
}

export function promptOnlyModelControls(
  capabilities: readonly ModelControlCapability[],
  values: ModelControlValues,
): ModelControlValues {
  const promptFamilies = new Set(
    capabilities
      .filter((capability) => capability.delivery === "prompt-only")
      .map((capability) => capability.family),
  );
  return Object.fromEntries(
    Object.entries(values).filter(([family]) => promptFamilies.has(family as ModelControlFamily)),
  ) as ModelControlValues;
}
