import { isModelInCatalog, type RuntimeModelOption } from "./runtime-models.ts";
import { canonicalHarnessId } from "./harness-adapters.ts";
import { STANDARD_SPEED } from "./runtime-speeds.ts";
import { nearestThinkingLevel, thinkingLevelLabel } from "./thinking-levels.ts";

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
  /** The runtime's own words for the value. */
  description?: string;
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
  /** The value the runtime applies when nothing is sent, when it says so. */
  defaultValue?: string;
  /** What to offer instead when this runtime-CLI control cannot be forwarded
   * on the selected transport. Never sent to clients. */
  promptFallback?: ModelControlCapability;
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
  defaultValue?: string,
): ModelControlCapability => ({
  family: "reasoning",
  label: delivery === "prompt-only" ? "Reasoning guidance" : "Reasoning",
  delivery,
  values,
  validation: {},
  ...(parameter ? { parameter } : {}),
  ...(defaultValue && values.some((option) => option.value === defaultValue) ? { defaultValue } : {}),
});

/** Claude Code reads its effort level from this variable ahead of `--effort`
 * and of its saved setting ("CLAUDE_CODE_EFFORT_LEVEL overrides effort for
 * this session", 2.1.346). `coven run` passes the environment through to the
 * harness, so Cave sets it on the launch rather than on Coven's argv, whose
 * `--speed` maps onto only low, medium and high. */
export const CLAUDE_EFFORT_CONTROL_PARAMETER = "CLAUDE_CODE_EFFORT_LEVEL";

const levelValues = (levels: readonly string[]): ModelControlValue[] =>
  levels.map((value) => ({ value, label: thinkingLevelLabel(value) }));

/** The inventory row a selection names: its exact id, the id without its
 * provider prefix, or, for the runtime default (an empty selection), the row
 * the runtime marked as its default. */
function reportedModelFor(
  model: string,
  models: readonly RuntimeModelOption[] | undefined,
): RuntimeModelOption | undefined {
  if (!models?.length) return undefined;
  if (!model) return models.find((option) => option.runtimeDefault === true);
  const bare = (id: string) => id.slice(id.indexOf("/") + 1);
  return models.find((option) => option.id.toLowerCase() === model) ??
    models.find((option) => bare(option.id.toLowerCase()) === bare(model));
}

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

/** `coven run --speed`, which carries Claude's thinking level when Claude Code
 * doesn't list one for the model. Despite its name it isn't a speed: Coven maps
 * its three words onto Claude's `--effort low|medium|high`. The send route and
 * the model-state route gate it on the same `coven run` help probe. */
export const COVEN_SPEED_CONTROL_PARAMETER = "speed";
const COVEN_SPEED_WORDS: Readonly<Record<string, string>> = { low: "fast", medium: "balanced", high: "thorough" };

/** The word `coven run --speed` takes for a thinking level. */
export function covenSpeedForLevel(level: string | undefined): string | null {
  return (level && COVEN_SPEED_WORDS[level]) || null;
}

/** `codex -c service_tier=<id>`: how fast the same model replies (#7104). Only
 * the ids the selected model lists are offered, and sending none means
 * Standard. It is a separate setting from thinking. */
export const CODEX_SPEED_CONTROL_PARAMETER = "service_tier";

/** `coven run --fast-mode`: Claude Code's fast mode, the same model replying
 * quicker at a higher price (#7104). Leaving it out means Standard. */
export const CLAUDE_FAST_MODE_CONTROL_PARAMETER = "--fast-mode";

const listedSpeeds = (model: RuntimeModelOption | undefined, parameter: string): ModelControlCapability[] => model?.speeds?.length ? [{
  family: "performance",
  label: "Speed",
  delivery: "runtime-cli",
  values: model.speeds.map(({ id, name, description }) => ({ value: id, label: name, ...(description ? { description } : {}) })),
  validation: {},
  parameter,
}] : [];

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

  // When Claude Code's own model list reports the selected model's levels,
  // Thinking offers exactly those, delivered as CLAUDE_CODE_EFFORT_LEVEL. A
  // model reported with no levels takes none.
  //
  // Otherwise Claude launches through `coven run claude`, whose `--speed
  // fast|balanced|thorough` the daemon maps onto Claude's own `--effort
  // low|medium|high` (verified in coven-cli's harness tests). Those words set
  // thinking, so they are offered as the levels they are, never as a speed
  // (#7104). The flag is CLI-level, so it is offered for every Claude
  // selection; the route gates it on the installed CLI advertising it.
  //
  // Where the launch can carry neither (SSH, an older Coven), prompt guidance
  // stands in, for the runtime default and catalog models only, never for a
  // free-typed id whose behaviour is unknown.
  //
  // Fast mode is a separate choice, offered only where Claude lists it.
  if (canonicalRuntime === "claude") {
    const promptGuidance = canonicalModel === "" || isModelInCatalog("claude", canonicalModel)
      ? reasoning("prompt-only")
      : null;
    const reported = reportedModelFor(canonicalModel, options.models);
    const speed = listedSpeeds(reported, CLAUDE_FAST_MODE_CONTROL_PARAMETER);
    if (reported?.efforts) {
      if (reported.efforts.length === 0) return speed;
      return [{
        ...reasoning("runtime-cli", CLAUDE_EFFORT_CONTROL_PARAMETER, levelValues(reported.efforts), reported.defaultEffort),
        ...(promptGuidance ? { promptFallback: promptGuidance } : {}),
      }, ...speed];
    }
    return [{
      ...reasoning("runtime-cli", COVEN_SPEED_CONTROL_PARAMETER, levelValues(["low", "medium", "high"])),
      ...(promptGuidance ? { promptFallback: promptGuidance } : {}),
    }, ...speed];
  }

  // Codex and Copilot take a native reasoning level on the direct transports
  // Cave spawns itself (`codex exec -c model_reasoning_effort=…`,
  // `copilot --reasoning-effort …`). Both are CLI-level, so they are offered
  // for every model id; the routes gate them on the direct transport being
  // selected with the flag available (#5905).
  //
  // Both CLIs also list each model's own levels (`model/list`'s and
  // `models.list`'s `supportedReasoningEfforts`). When the selected model is
  // in that list, its levels are the only ones offered; the fixed lists below
  // stand in only for a model the list does not describe. Codex also lists the
  // speeds each model can reply at.
  if (canonicalRuntime === "codex" || canonicalRuntime === "copilot") {
    const parameter = canonicalRuntime === "codex" ? CODEX_REASONING_CONTROL_PARAMETER : COPILOT_REASONING_CONTROL_PARAMETER;
    const reported = reportedModelFor(canonicalModel, options.models);
    const speed = canonicalRuntime === "codex" ? listedSpeeds(reported, CODEX_SPEED_CONTROL_PARAMETER) : [];
    if (reported?.efforts) {
      return reported.efforts.length
        ? [reasoning("runtime-cli", parameter, levelValues(reported.efforts), reported.defaultEffort), ...speed]
        : speed;
    }
    return [reasoning(
      "runtime-cli",
      parameter,
      canonicalRuntime === "codex" ? CODEX_REASONING_VALUES : COPILOT_REASONING_VALUES,
    ), ...speed];
  }

  // AGY takes `--effort` only with an explicit model, and only an effort the
  // family lists (#6851). The runtime default and an id missing from the live
  // list have no effort control: AGY would reject a guess.
  if (canonicalRuntime === "agy") {
    const efforts = agyFamilyFor(canonicalModel, options.models)?.efforts ?? [];
    const values = efforts
      .filter((effort) => AGY_EFFORT_LABELS[effort])
      .map((effort) => ({ value: effort, label: thinkingLevelLabel(effort) }));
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
  return capabilities.flatMap((capability) => {
    const { promptFallback, ...offered } = capability;
    if (offered.delivery !== "runtime-cli") return [offered];
    if (offered.parameter !== undefined && forwardable.has(offered.parameter)) return [offered];
    return promptFallback ? [promptFallback] : [];
  });
}

/**
 * Carry picks onto a new capability report: a value still offered stays, a
 * reasoning level the new model lacks moves to its nearest level (never a
 * costlier one when two are equally close), and anything else is dropped.
 * `moved` names the families whose value changed, so the UI can say so.
 */
export function carryModelControlValues(
  capabilities: readonly ModelControlCapability[],
  values: ModelControlValues,
): { values: ModelControlValues; moved: Partial<Record<ModelControlFamily, { from: string; to: string }>> } {
  const carried: ModelControlValues = {};
  const moved: Partial<Record<ModelControlFamily, { from: string; to: string }>> = {};
  for (const [family, value] of Object.entries(values) as Array<[ModelControlFamily, string]>) {
    const capability = capabilities.find((candidate) => candidate.family === family);
    if (!capability || !value) continue;
    const offered = capability.values.map((option) => option.value);
    const next = offered.includes(value)
      ? value
      : family === "reasoning" ? nearestThinkingLevel(value, offered) : null;
    if (!next) continue;
    carried[family] = next;
    if (next !== value) moved[family] = { from: value, to: next };
  }
  return { values: carried, moved };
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
  const merged: Record<string, unknown> = { ...migrated, ...(typed as Record<string, unknown>) };
  // Standard is what sending no speed means, so naming it changes nothing.
  if (merged.performance === STANDARD_SPEED) delete merged.performance;
  // A Claude chat saved with a Speed pick (a retry, a queued turn, an older
  // client) keeps working: Speed's three words were always low, medium and
  // high on this setting. So does one saved with the prompt guidance's lowest
  // level, which `coven run` has no word for.
  const nativeClaudeEffort = reasoningCapability?.parameter === CLAUDE_EFFORT_CONTROL_PARAMETER ||
    reasoningCapability?.parameter === COVEN_SPEED_CONTROL_PARAMETER;
  if (reasoningCapability?.parameter === COVEN_SPEED_CONTROL_PARAMETER && merged.reasoning === "minimal") {
    merged.reasoning = "low";
  }
  if (
    reasoningCapability && nativeClaudeEffort &&
    typeof merged.performance === "string" &&
    !capabilities.some((capability) =>
      capability.family === "performance" && capability.values.some((option) => option.value === merged.performance))
  ) {
    const effort = SPEED_AS_EFFORT[merged.performance];
    const level = effort ? nearestThinkingLevel(effort, reasoningCapability.values.map((option) => option.value)) : null;
    if (level) {
      if (merged.reasoning === undefined) merged.reasoning = level;
      delete merged.performance;
    }
  }
  return merged;
}

const SPEED_AS_EFFORT: Readonly<Record<string, string>> = { fast: "low", balanced: "medium", thorough: "high" };

/** One of the three words Claude chats saved while its levels were called Speed. */
export function isClaudeSpeedWord(value: string): boolean {
  return Object.hasOwn(SPEED_AS_EFFORT, value);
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
