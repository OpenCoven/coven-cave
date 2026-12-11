import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./route.ts", import.meta.url), "utf8");

assert.match(
  source,
  /runProbe\(\s*launch\.command,\s*\[\.\.\.launch\.fixedArgs, "--no-auto-update", "models"\]/,
  "the harness catalog probe must not trigger Grok's automatic updater on routine UI refreshes",
);

assert.match(
  source,
  /pickWindowsLauncher\(found\.split\(\/\\r\?\\n\/\)\)/,
  "Windows discovery must choose one spawnable launcher from multi-line where output",
);

assert.match(
  source,
  /grokLaunchCommandForBinary\(path\)/,
  "Grok probes must run npm .cmd shims through their spawn-safe launch command",
);
assert.match(
  source,
  /if \(id === "hermes"\) \{[\s\S]*?const hermesLaunch = resolveHermesLaunch\(\{ env \}\);[\s\S]*?hermesLaunch,[\s\S]*?const hermesLaunch = runtime\.hermesLaunch;[\s\S]*?h\.id === "hermes"\s*\?\s*hermesLaunch\?\.state === "ready" \? hermesLaunch\.command : null/,
  "Hermes status must use the same resolved native launch plan as chat instead of a generic which/where shim result",
);
assert.match(
  source,
  /h\.id === "hermes"\s*\?\s*hermesLaunch\?\.state === "ready" \? hermesLaunch\.command : null\s*:\s*discoveredPaths\.get\(h\.binary\) \?\? null/,
  "an unready Hermes plan must not fall back to which/where and turn a Windows shim into a status path",
);
assert.match(
  source,
  /if \(id === "hermes"\) \{[\s\S]*?resolveHermesLaunch\(\{ env \}\)/,
  "the wire-safe runtime availability summary is derived from the Hermes resolver",
);
assert.match(
  source,
  /const env =\s*id === "opencode" \? openCodeSpawnEnv\(null\) : harnessSpawnEnv\(null\);[\s\S]*?const launch = openCodeLaunch\(\[\], process\.platform, env\);/,
  "OpenCode availability derives its Windows PowerShell host from the same scoped environment it probes",
);
assert.match(
  source,
  /if \(id === "codex"\) \{[\s\S]*?const launch = resolvedCovenLaunch\(\);[\s\S]*?if \(!launch\)[\s\S]*?await probeCodexRuntimeAvailability\(\{[\s\S]*?launch,[\s\S]*?env,[\s\S]*?\}\)/,
  "Codex status fails closed on a missing Coven CLI and otherwise probes the exact resolved plan",
);
assert.match(
  source,
  /h\.id === "codex" && availability\.state !== "ready"/,
  "a generic executable discovery result cannot mark an unavailable Codex-through-Coven route as installed",
);
assert.match(
  source,
  /const grokProbeEnv = h\.id === "grok" \? runtime\.spawnEnv : undefined;[\s\S]*?const grokReady = h\.id === "grok" && availability\.state === "ready";[\s\S]*?const readyGrokLaunch = grokReady \? grokLaunch : null;[\s\S]*?const version = h\.id === "grok" && !grokReady[\s\S]*?copilotLaunch\?\.env \?\? grokProbeEnv[\s\S]*?const grokCatalog = readyGrokLaunch \? await probeGrokModels\(readyGrokLaunch, grokProbeEnv\) : null;/,
  "Grok's version and authenticated catalog probes must only run after the shared launchability contract reports ready in the same scoped environment",
);
assert.match(
  source,
  /const resolvedBinary = h\.id === "grok"\s*\?\s*grokBin\(runtime\.spawnEnv\)\s*:\s*h\.id === "agy" \? agyBin\(runtime\.spawnEnv\) : h\.binary;[\s\S]*?\(h\.id === "grok" \|\| h\.id === "agy"\) && resolvedBinary !== h\.binary[\s\S]*?: discoveredPaths\.get\(h\.binary\) \?\? null/,
  "WSL must report a Windows grok.exe discovered by the native launcher even though Linux which does not use PATHEXT, and AGY its install folders that a GUI PATH can miss",
);
assert.match(
  source,
  /if \(id === "agy"\) \{[\s\S]*?const launch = agyLaunchCommand\(env\);[\s\S]*?runner: "agy",[\s\S]*?spawnEnv: env,/,
  "AGY readiness must check the direct AGY launcher chat uses, never `coven run` (#6855)",
);
assert.match(
  source,
  /const agyLaunch = h\.id === "agy" && availability\.state === "ready"[\s\S]*?\?\? agyLaunch\?\.command[\s\S]*?\?\? agyLaunch\?\.fixedArgs/,
  "AGY's version probe must run only once its launcher is ready, through that launcher",
);
assert.match(
  source,
  /async function adapterAvailability[\s\S]*?id === "copilot"[\s\S]*?const copilotLaunch = await resolveCopilotRuntimeLaunch\(stream\.executable,[\s\S]*?spawnEnv: \(discoveryDeadline\) =>[\s\S]*?harnessSpawnEnv\(null, \{ discoveryDeadline \}\)[\s\S]*?availability: summarizeRuntimeAvailability\(copilotLaunch\.availability\)[\s\S]*?copilotLaunch/,
  "Copilot availability retains the shared exact launch plan for internal catalog probes",
);
assert.match(
  source,
  /async function adapterAvailability[\s\S]*?if \(id === "copilot"\)[\s\S]*?resolveCopilotRuntimeLaunch[\s\S]*?const env = id === "opencode" \? openCodeSpawnEnv\(null\) : harnessSpawnEnv\(null\)/,
  "Copilot resolves its deadline-aware environment before any generic environment can populate the PATH cache",
);
assert.match(
  source,
  /export async function GET\(\) \{[\s\S]*?const copilotRuntime = await adapterAvailability\("copilot"\);[\s\S]*?Promise\.all\([\s\S]*?const runtime = h\.id === "copilot"[\s\S]*?\? copilotRuntime[\s\S]*?: await adapterAvailability\(h\.id\)/,
  "the harness catalog resolves Copilot before parallel generic adapter discovery can populate the PATH cache",
);
assert.match(
  source,
  /const runtime = h\.id === "copilot"[\s\S]*?\? copilotRuntime[\s\S]*?: await adapterAvailability\(h\.id\);[\s\S]*?const copilotLaunch = runtime\.copilotLaunch;[\s\S]*?const path =\s*copilotLaunch[\s\S]*?copilotLaunch\.availability\.state === "ready"[\s\S]*?copilotLaunch\.availability\.resolvedPath[\s\S]*?: discoveredPaths\.get\(h\.binary\) \?\? null/,
  "the harness catalog reports the resolved Copilot launch target without running an independent which probe",
);
assert.match(
  source,
  /const version = h\.id === "grok" && !grokReady[\s\S]*?copilotLaunch\?\.command[\s\S]*?copilotLaunch\?\.fixedArgs[\s\S]*?copilotLaunch\?\.env/,
  "Copilot version discovery uses the exact resolved command, fixed arguments, and credential-free environment",
);
assert.match(
  source,
  /function probeVersion\([\s\S]*?env: NodeJS\.ProcessEnv = covenSpawnEnv\(\)[\s\S]*?runProbe\(binary,[\s\S]*?\{\s*env,/,
  "version probing accepts the exact launch environment instead of always rebuilding one",
);
assert.doesNotMatch(
  source,
  /availability:\s*\{[\s\S]{0,200}\b(?:command|fixedArgs|env|resolvedPath)\b/,
  "the harness API never copies private Copilot launch-plan data onto availability",
);
assert.match(
  source,
  /listOpenClawAgents\(\)/,
  "OpenClaw status should count the live CLI registry used by chat resolution",
);
assert.doesNotMatch(
  source,
  /readdir\([\s\S]*?\.openclaw[\s\S]*?agents/,
  "stale OpenClaw agent directories must not be reported as runnable agents",
);

assert.match(
  source,
  /if \(id === "claude"\) \{[\s\S]*?evaluateCovenBackedRuntimeAvailability\(\{[\s\S]*?runner: "claude",[\s\S]*?covenCommand: launch\.command,[\s\S]*?env,[\s\S]*?unresolvedCovenWindowsShim: launch\.unresolvedWindowsShim === true/,
  "Claude runtime status must share the Coven-plus-Claude availability plan used by native chat",
);
assert.match(
  source,
  /const env =\s*id === "opencode" \? openCodeSpawnEnv\(null\) : harnessSpawnEnv\(null\);[\s\S]*?id === "claude"[\s\S]*?env,/,
  "Claude status probes the same scoped harness environment shape as a local chat launch",
);
assert.match(
  source,
  /resolveCopilotRuntimeLaunch\(stream\.executable,\s*\{\s*spawnEnv: \(discoveryDeadline\) =>[\s\S]*?harnessSpawnEnv\(null, \{ discoveryDeadline \}\)/,
  "Copilot status must resolve the same direct launcher in the shared harness environment as chat send",
);

console.log("harness route tests passed");
