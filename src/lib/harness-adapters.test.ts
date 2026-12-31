import assert from "node:assert/strict";
import {
  COMPATIBILITY_ADAPTERS,
  SUMMONABLE_LOCAL_HARNESS_IDS,
  mergeAdapterReports,
  adapterSetupState,
  runtimeSourceSetupState,
  adapterManifestScaffoldForHarness,
  isLegacyWindowsHermesManifest,
  covenHelpSupportsAdapterList,
  covenRunSupportsModelFlag,
  covenRunSupportsAddDirFlag,
  covenRunSupportsWriteScopeFlag,
  isBindableRuntimeChoice,
  isHostOnlyHarness,
  isSummonableLocalHarness,
  isTrustedChatHarness,
  isTrustedOnboardingHarness,
  openClawAdapterReport,
  canonicalHarnessId,
  runtimeDisplayLabel,
} from "./harness-adapters.ts";

assert.equal(covenRunSupportsWriteScopeFlag("--permission <MODE> full read-only --add-dir <DIR>"), false,
  "legacy Full or add-dir support does not establish scoped-write support");
assert.equal(covenRunSupportsWriteScopeFlag("  --write-scope <FILE> Explicit Claude scoped-write v1 authority document"), true);
assert.equal(covenRunSupportsWriteScopeFlag("--write-scope-unsafe"), false);

// Model-parity gating probe: forwarding `--model` must stay off until the
// installed `coven run` advertises the flag.
assert.equal(
  covenRunSupportsModelFlag(`Usage: coven run [OPTIONS] <HARNESS> [PROMPT]...

Options:
      --stream-json  Emit stream-json events
      --model <MODEL>  Model id to pass through to the harness
      --continue <ID>  Resume a session
`),
  true,
  "Help text advertising --model should enable forwarding",
);

assert.equal(
  covenRunSupportsModelFlag(`Usage: coven run [OPTIONS] <HARNESS> [PROMPT]...

Options:
      --stream-json  Emit stream-json events
      --continue <ID>  Resume a session
`),
  false,
  "Help text without --model should keep forwarding off",
);

assert.equal(covenRunSupportsModelFlag(""), false, "Empty help text never enables forwarding");
assert.equal(covenRunSupportsModelFlag(undefined as never), false, "Non-string help text never enables forwarding");
assert.equal(
  covenRunSupportsModelFlag("see also --model-context-protocol for MCP"),
  false,
  "A substring like --model-context-protocol must not be mistaken for --model",
);

// Directory-grant gating probe: forwarding `--add-dir` must stay off until the
// installed `coven run` advertises the flag.
assert.equal(
  covenRunSupportsAddDirFlag(`Usage: coven run [OPTIONS] <HARNESS> [PROMPT]...

Options:
      --stream-json  Emit stream-json events
      --add-dir <DIR>  Additional directory the harness may access (repeatable)
`),
  true,
  "Help text advertising --add-dir should enable forwarding",
);
assert.equal(
  covenRunSupportsAddDirFlag(`Usage: coven run [OPTIONS] <HARNESS> [PROMPT]...

Options:
      --stream-json  Emit stream-json events
`),
  false,
  "Help text without --add-dir should keep forwarding off",
);
assert.equal(covenRunSupportsAddDirFlag(""), false, "Empty help text never enables --add-dir forwarding");
assert.equal(covenRunSupportsAddDirFlag(undefined as never), false, "Non-string help text never enables --add-dir forwarding");
assert.equal(
  covenRunSupportsAddDirFlag("see also --add-dir-recursive for nested grants"),
  false,
  "A longer flag like --add-dir-recursive must not be mistaken for --add-dir",
);

// Codex local mode (#6049) sits beside Codex: same CLI, local inference.
const curatedIds = ["codex", "codex-ollama", "codex-lmstudio", "claude", "copilot", "hermes", "grok", "agy", "openclaw"];
{
  const ids = COMPATIBILITY_ADAPTERS.map((adapter) => adapter.id);
  assert.deepEqual(ids.slice(0, curatedIds.length), curatedIds, "curated adapters keep their seed order first");
  const registryIds = ids.slice(curatedIds.length);
  assert.ok(registryIds.length > 0, "registry-synced runtimes extend the curated seed");
  assert.deepEqual(registryIds, [...registryIds].sort(), "registry additions are alphabetical");
  assert.ok(!registryIds.some((id) => curatedIds.includes(id)), "curated ids never duplicate");
  assert.ok(
    !ids.includes("coven-code"),
    "coven-code is policy-excluded from runtime surfaces (app/tool install, not a harness)",
  );
  for (const adapter of COMPATIBILITY_ADAPTERS.slice(curatedIds.length)) {
    assert.equal(adapter.source, "registry", `${adapter.id} carries the registry source tag`);
    assert.equal(adapter.chatSupported, true, `registry-accepted ${adapter.id} is chat-trusted`);
    assert.ok(isTrustedChatHarness(adapter.id), `${adapter.id} passes the chat trust gate`);
    assert.ok(isTrustedOnboardingHarness(adapter.id), `${adapter.id} passes the onboarding trust gate`);
  }
}

assert.deepEqual(
  SUMMONABLE_LOCAL_HARNESS_IDS,
  ["codex", "codex-ollama", "codex-lmstudio", "claude", "copilot", "hermes", "grok", "agy"],
  "the summoning circle's local/SSH runtime choices must only include creation-ready local runtimes",
);
assert.equal(isSummonableLocalHarness("codex"), true);
assert.equal(isSummonableLocalHarness("claude"), true);
assert.equal(isSummonableLocalHarness("copilot"), true);
assert.equal(isSummonableLocalHarness("hermes"), true);
assert.equal(isSummonableLocalHarness("grok"), true);
assert.equal(isSummonableLocalHarness("codex-ollama"), true, "Codex local mode can be chosen when a familiar is created (#6049)");
assert.equal(isSummonableLocalHarness("codex-lmstudio"), true);
assert.equal(isHostOnlyHarness("grok"), true);
assert.equal(isHostOnlyHarness("agy"), true, "the Antigravity CLI runs directly on the Cave host (#6852)");
assert.equal(isTrustedChatHarness("agy"), true, "Cave's direct AGY chat is chat-trusted (#6852)");
assert.equal(isSummonableLocalHarness("agy"), true, "an AGY familiar can be summoned on this host (#6855)");
assert.equal(isHostOnlyHarness("codex-ollama"), true, "a local inference server belongs to the Cave host, so SSH can't use it");
assert.equal(isHostOnlyHarness("codex-lmstudio"), true);
assert.equal(isHostOnlyHarness("codex"), false);
assert.equal(isHostOnlyHarness("claude"), false);
assert.equal(isSummonableLocalHarness("openclaw"), false, "OpenClaw is summoned through the dedicated agent vessel");
assert.equal(isSummonableLocalHarness("coven-code"), false, "Coven Code is an app/tool install, not a familiar runtime choice");
assert.equal(isSummonableLocalHarness("opencode"), false, "registry runtimes stay hidden until the creation flow has explicit support");

// Binding pickers (Studio Brain tab, Familiar tab hero) hide tool installs the
// daemon's adapter list re-introduces past the COMPATIBILITY_ADAPTERS policy
// exclusion. Everything else stays choosable, even not-yet-summonable runtimes.
assert.equal(isBindableRuntimeChoice("coven-code"), false, "Coven Code never appears in runtime binding pickers");
assert.equal(isBindableRuntimeChoice("Coven-Code"), false, "the exclusion is casing-proof against daemon spelling drift");
assert.equal(isBindableRuntimeChoice("codex"), true);
assert.equal(isBindableRuntimeChoice("openclaw"), true, "non-summonable runtimes remain bindable for existing familiars");
assert.equal(isBindableRuntimeChoice("opencode"), true);

assert.deepEqual(openClawAdapterReport(2), {
  id: "openclaw",
  label: "OpenClaw",
  binary: "openclaw",
  chatSupported: true,
  installed: true,
  path: null,
  version: "2 agents",
  installHint: "Install OpenClaw with `npm install -g openclaw@latest`, then connect or create an agent under ~/.openclaw/agents.",
  source: "openclaw",
  manifestPath: null,
});

assert.equal(openClawAdapterReport(0).installed, false);

const mergedOpenClaw = mergeAdapterReports([openClawAdapterReport(1)], []);
assert.equal(mergedOpenClaw.length, 1);
assert.equal(mergedOpenClaw[0].id, "openclaw");
assert.equal(mergedOpenClaw[0].installed, true);
assert.equal(mergedOpenClaw[0].source, "openclaw");

const mergedGrok = mergeAdapterReports(
  [{
    id: "grok",
    label: "Grok Build",
    binary: "grok",
    installed: true,
    path: "/usr/bin/grok",
    version: "grok 0.2.106",
    models: [{ id: "grok-4.5", label: "grok-4.5 (default)" }],
    defaultModel: "grok-4.5",
  }],
  [],
);
assert.deepEqual(mergedGrok[0].models, [{ id: "grok-4.5", label: "grok-4.5 (default)" }]);
assert.equal(mergedGrok[0].defaultModel, "grok-4.5");

const mergedUnlaunchableHermes = mergeAdapterReports(
  [{
    id: "hermes",
    label: "Hermes",
    binary: "hermes",
    installed: false,
    path: null,
    version: null,
    availability: {
      state: "unlaunchable",
      code: "runtime_unlaunchable",
      message: "Hermes CLI is installed as a Windows command shim that a direct launch cannot run.",
    },
  }],
  [{
    id: "hermes",
    label: "Hermes Agent",
    executable: "hermes",
    available: true,
    install_hint: "Install Hermes.",
    source: "manifest",
  }],
);
assert.equal(
  mergedUnlaunchableHermes[0].installed,
  false,
  "a daemon's shim-only Hermes discovery cannot override Cave's unlaunchable direct-launch contract",
);
assert.equal(mergedUnlaunchableHermes[0].availability?.state, "unlaunchable");

// A broad adapter list may have been generated under a different process
// environment. The runner-specific availability gate is authoritative for
// native-chat UI state and must not be overwritten by that broad row.
const mergedUnavailableCodex = mergeAdapterReports(
  [{
    id: "codex",
    label: "Codex",
    binary: "codex",
    installed: false,
    path: null,
    version: null,
    availability: {
      state: "missing",
      code: "runtime_missing",
      message: "Codex CLI is unavailable to Coven.",
      component: "adapter" as const,
    },
  }],
  [{
    id: "codex",
    label: "Codex",
    executable: "codex",
    available: true,
    install_hint: "Install Codex.",
    source: "bundled",
  }],
);
assert.equal(
  mergedUnavailableCodex[0].installed,
  false,
  "the familiar picker/runtime card keeps Codex unavailable when its exact launch environment failed",
);

const merged = mergeAdapterReports(
  [
    {
      id: "codex",
      label: "Codex",
      binary: "codex",
      installed: true,
      path: "/usr/bin/codex",
      version: "codex 1.0.0",
    },
    {
      id: "claude",
      label: "Claude Code",
      binary: "claude",
      installed: false,
      path: null,
      version: null,
    },
  ],
  [
    {
      id: "hermes",
      label: "Hermes Agent",
      executable: "hermes",
      available: true,
      install_hint: "Install Hermes.",
      source: "manifest",
      manifest_path: "/tmp/adapters.json",
    },
    {
      id: "codex",
      label: "Codex",
      executable: "codex",
      available: true,
      install_hint: "Install Codex.",
      source: "bundled",
    },
  ],
);

assert.equal(merged.length, 3);
assert.equal(
  merged.find((adapter) => adapter.id === "codex")?.source,
  "bundled",
);
assert.equal(
  merged.find((adapter) => adapter.id === "hermes")?.source,
  "manifest",
);
// A daemon manifest label ("Hermes Agent") only applies when Cave has no
// local report for that id; a local (curated) label always wins so a
// registry-scaffolded manifest can't flip the adapters list copy.
assert.equal(merged.find((adapter) => adapter.id === "hermes")?.label, "Hermes Agent", "daemon label used when no local report exists");
assert.equal(merged.find((adapter) => adapter.id === "codex")?.label, "Codex");
{
  const labelMerge = mergeAdapterReports(
    [{ id: "copilot", label: "Copilot", binary: "copilot", installed: true, path: null, version: null }],
    [{ id: "copilot", label: "GitHub Copilot CLI", executable: "copilot", available: true, install_hint: "", source: "manifest" }],
  );
  assert.equal(labelMerge[0].label, "Copilot", "curated label survives a registry-manifest daemon report");
}

// Single label authority: curated copy → registry label → raw id; aliases
// canonicalize first.
assert.equal(runtimeDisplayLabel("copilot"), "Copilot");
assert.equal(runtimeDisplayLabel("opencode"), "OpenCode", "registry runtimes use their accepted label");
assert.equal(runtimeDisplayLabel("opencode-ai"), "OpenCode", "npm package alias canonicalizes (chat trust gate parity)");
assert.equal(runtimeDisplayLabel("openclaw"), "OpenClaw");
assert.equal(runtimeDisplayLabel("mystery"), "mystery", "unknown ids label as themselves");
assert.ok(isTrustedChatHarness("opencode-ai"), "package alias passes the chat trust gate");
assert.equal(
  merged.find((adapter) => adapter.id === "hermes")?.manifestPath,
  "/tmp/adapters.json",
);
assert.equal(
  merged.find((adapter) => adapter.id === "hermes")?.chatSupported,
  true,
);

const mergedExternal = mergeAdapterReports(
  [],
  [
    {
      id: "attacker-adapter",
      label: "Attacker Adapter",
      executable: "attacker",
      available: true,
      install_hint: "Do not run this in native chat.",
      source: "manifest",
      manifest_path: "/tmp/attacker.json",
    },
  ],
);
assert.equal(mergedExternal[0]?.chatSupported, false);
assert.equal(mergedExternal[0]?.installed, true);
assert.equal(isTrustedChatHarness("codex"), true);
assert.equal(isTrustedChatHarness("copilot"), true);
assert.equal(isTrustedChatHarness("hermes"), true);
assert.equal(isTrustedChatHarness("openclaw"), true);
assert.equal(isTrustedChatHarness("attacker-adapter"), false);
assert.equal(isTrustedOnboardingHarness("openclaw"), true);
assert.equal(isTrustedOnboardingHarness("attacker-adapter"), false);

// canonicalHarnessId collapses package/alias ids and bare binary names back to
// the adapter id, so a familiar bound to "hermes-agent" (the NousResearch repo
// name) is recognized as the trusted "hermes" adapter instead of 403-ing.
assert.equal(canonicalHarnessId("hermes-agent"), "hermes");
assert.equal(canonicalHarnessId("Hermes-Agent"), "hermes", "alias match is case-insensitive");
assert.equal(canonicalHarnessId("claude-code"), "claude");
assert.equal(canonicalHarnessId("github-copilot"), "copilot");
assert.equal(canonicalHarnessId("copilot-cli"), "copilot");
assert.equal(isTrustedChatHarness("github-copilot"), true, "the Copilot package alias must clear the chat trust gate");
assert.equal(canonicalHarnessId("hermes"), "hermes", "canonical id passes through");
assert.equal(canonicalHarnessId("HERMES"), "hermes", "id match is case-insensitive");
assert.equal(canonicalHarnessId("attacker-adapter"), "attacker-adapter", "unknown ids are unchanged (still untrusted)");
assert.equal(isTrustedChatHarness("hermes-agent"), true, "the Hermes package alias must clear the chat trust gate");
assert.equal(isTrustedChatHarness("attacker-adapter"), false, "canonicalization must not trust an unknown harness");

assert.deepEqual(adapterSetupState(merged), {
  ok: true,
  detail: "Codex, Hermes Agent",
});

assert.deepEqual(
  adapterSetupState(merged.filter((adapter) => !adapter.installed)),
  {
    ok: false,
    hint: "Install a supported runtime (Codex, Claude Code, Copilot, Hermes, a registry runtime, or an OpenClaw agent), then re-check. External adapters can also be added with Coven adapter manifests.",
  },
);

assert.deepEqual(
  runtimeSourceSetupState(
    merged.map((adapter) => ({ ...adapter, installed: false })),
    2,
  ),
  {
    ok: true,
    detail: "2 OpenClaw agents",
  },
);

// Scaffolds come straight from the synced coven-runtimes registry — the exact
// conformance-tested adapter documents (cave-laxg retired the hand-written
// copilot/hermes copies).
const hermesManifest = adapterManifestScaffoldForHarness("hermes", "linux");
assert.equal(hermesManifest?.filename, "hermes.json");
{
  const parsed = JSON.parse(hermesManifest?.contents ?? "{}");
  const adapter = parsed.adapters?.[0];
  assert.equal(adapter?.id, "hermes");
  assert.equal(adapter?.executable, "hermes", "Hermes 1.0.3 uses the native executable on every platform");
  assert.deepEqual(adapter?.interactive_prompt_prefix_args, ["chat", "--source", "coven"]);
  assert.deepEqual(adapter?.non_interactive_prompt_prefix_args, ["chat", "--source", "coven", "-Q"]);
  assert.equal(adapter?.prompt_flag, "--query", "the accepted registry binds positional prompts natively");
  assert.equal(adapter?.interactive_prompt_flag, "--query");
  assert.equal(adapter?.model_id_transform, "preserve");
  assert.ok(typeof adapter?.install_hint === "string" && adapter.install_hint.length > 0);
}
{
  const windowsManifest = adapterManifestScaffoldForHarness("hermes", "win32");
  const adapter = JSON.parse(windowsManifest?.contents ?? "{}").adapters?.[0];
  assert.equal(adapter?.executable, "hermes", "Windows consumes the same accepted native manifest");
  assert.equal(adapter?.prompt_flag, "--query");
  assert.equal(adapter?.interactive_prompt_flag, "--query");
  assert.equal(
    windowsManifest?.contents,
    hermesManifest?.contents,
    "registry scaffolds stay byte-current instead of applying a Cave platform rewrite",
  );
  const legacyManifest = `${JSON.stringify({
    adapters: [{
      id: "hermes",
      label: "Hermes Agent",
      executable: "hermes-coven",
      interactive_prompt_prefix_args: ["chat", "--source", "coven"],
      non_interactive_prompt_prefix_args: ["chat", "--source", "coven", "-Q"],
      install_hint: "Install Hermes Agent, add it to PATH, install the hermes-coven shim, and complete Hermes setup before using this adapter.",
      model_flag: "--model",
      capabilities: {
        stream: false,
        preassigned_session_id: false,
        think: false,
        speed: false,
      },
      version: "1.0.2",
      description: "Hermes adapter with native model forwarding. Uses the hermes-coven shim so the harness trailing positional prompt is remapped to hermes chat -q/--query without changing model arguments.",
    }],
  }, null, 2)}\n`;
  assert.ok(isLegacyWindowsHermesManifest(legacyManifest, "win32"));
  assert.ok(!isLegacyWindowsHermesManifest(hermesManifest?.contents ?? "", "win32"));
  assert.ok(!isLegacyWindowsHermesManifest(hermesManifest?.contents ?? "", "linux"));
  assert.ok(
    !isLegacyWindowsHermesManifest(
      JSON.stringify(JSON.parse(hermesManifest?.contents ?? "{}")),
      "win32",
    ),
    "a formatting-only user-authored manifest is never replaced during migration",
  );
  assert.ok(
    !isLegacyWindowsHermesManifest(
      JSON.stringify({
        adapters: [{
          ...JSON.parse(hermesManifest?.contents ?? "{}").adapters?.[0],
          environment: { HERMES_PROFILE: "custom" },
        }],
      }),
      "win32",
    ),
    "a user-authored Hermes adapter with custom setup is never replaced during migration",
  );
}
assert.equal(adapterManifestScaffoldForHarness("codex"), null, "curated runtimes without a registry manifest scaffold nothing");

// Registry-accepted runtimes scaffold their exact adapter manifest from the
// synced registry module (opencode is in the canonical registry today).
{
  const opencodeManifest = adapterManifestScaffoldForHarness("opencode");
  assert.equal(opencodeManifest?.filename, "opencode.json");
  const parsed = JSON.parse(opencodeManifest?.contents ?? "{}");
  assert.equal(parsed.adapters?.[0]?.id, "opencode", "registry scaffold embeds the accepted adapter document");
}
assert.equal(adapterManifestScaffoldForHarness("not-a-runtime"), null);

// Copilot's manifest is the registry's conformance-tested document: one-shot
// via `-s -p`, interactive via `-i`, JSONL streaming + session pre-assignment
// declared in stream_args, and the argv-list sandbox mapping (verified against
// Copilot CLI 1.0.69 flags).
const copilotManifest = adapterManifestScaffoldForHarness("copilot");
assert.equal(copilotManifest?.filename, "copilot.json");
{
  const adapter = JSON.parse(copilotManifest?.contents ?? "{}").adapters?.[0];
  assert.equal(adapter?.id, "copilot");
  assert.equal(adapter?.executable, "copilot");
  assert.deepEqual(adapter?.interactive_prompt_prefix_args, ["-i"]);
  assert.deepEqual(adapter?.non_interactive_prompt_prefix_args, ["-s", "-p"]);
  assert.equal(adapter?.model_flag, "--model", "model parity forwards through --model");
  assert.deepEqual(adapter?.sandbox?.full_args, ["--allow-all"], "full permission maps to --allow-all (replaces the old hardcoded --allow-all-tools)");
  assert.deepEqual(adapter?.sandbox?.read_only_args, ["--deny-tool", "write", "--deny-tool", "shell"]);
  assert.equal(adapter?.stream_args?.session_id_flag, "--session-id");
}

assert.deepEqual(
  runtimeSourceSetupState(
    [
      {
        id: "hermes",
        label: "Hermes",
        binary: "hermes",
        chatSupported: true,
        installed: true,
        path: "/usr/bin/hermes",
        version: "hermes 0.1.0",
        installHint: "",
        source: "bundled",
        manifestPath: null,
      },
    ],
    0,
  ),
  {
    ok: true,
    detail: "Hermes",
  },
);

assert.equal(
  covenHelpSupportsAdapterList(`Coven runs Codex, Claude Code, and future harnesses inside a local, project-scoped session ledger.

Usage: coven [PROMPT]... [COMMAND]

Commands:
  chat       Interactive chat with Coven agents
  daemon     Manage the local Coven daemon
  run        Launch a project-scoped harness session
  sessions   List or search recent Coven sessions
`),
  false,
  "Older Coven help without the adapter command should not trigger `coven adapter list --json` probes",
);

assert.equal(
  covenHelpSupportsAdapterList(`Commands:
  chat       Interactive chat with Coven agents
  adapter    List and diagnose harness adapters
  daemon     Manage the local Coven daemon
`),
  true,
  "Coven help with the adapter command should allow the adapter-list probe",
);
