import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const route = [
  await readFile(new URL("./route.ts", import.meta.url), "utf8"),
  await readFile(new URL("./chat-send-attempt.ts", import.meta.url), "utf8"),
  await readFile(new URL("./chat-send-post-turn.ts", import.meta.url), "utf8"),
].join("\n");

assert.match(
  route,
  /const env = covenWrapperSpawnEnv\(harnessSpawnEnv\(body\.familiarId\)\);[\s\S]*?let launch: CovenLaunchCommand;[\s\S]*?launch = covenLaunchCommand\(\);[\s\S]*?runner: "coven",[\s\S]*?launch,[\s\S]*?const codexLaunchPlan =[\s\S]*?command: localRuntimePlan\.command,[\s\S]*?fixedArgs: localRuntimePlan\.fixedArgs,[\s\S]*?env: localRuntimePlan\.env/,
  "Codex preflight owns the exact resolved Coven plan and familiar-scoped wrapper environment",
);
assert.match(
  route,
  /const availability =[\s\S]*?runner: localPlan\.runner,[\s\S]*?command: localPlan\.command,[\s\S]*?env: localPlan\.env,[\s\S]*?const command = openCodeLaunchCommand[\s\S]*?command: localPlan\.command,[\s\S]*?args: \[\.\.\.localPlan\.fixedArgs, \.\.\.spawnArgs\],[\s\S]*?let launchEnv = localPlan\.env;[\s\S]*?const spawnOptions = \{[\s\S]*?env: launchEnv,/,
  "the Codex child starts from the preflight command and environment before applying the selected authentication mode",
);
assert.match(
  route,
  /await probeCodexRuntimeAvailability\(\{[\s\S]*?launch: codexLaunchPlan,[\s\S]*?env: localRuntimePlan\.env,[\s\S]*?\}\)[\s\S]*?if \(availability\.state !== "ready"\)[\s\S]*?push\(\{ kind: "error", code: availability\.code, message: availability\.message \}\)/,
  "an unavailable Codex route emits a structured error before any model attempt",
);
assert.match(
  route,
  /if \(!launchFailure\) \{[\s\S]*?await runAttempt\(/,
  "a failed Codex preflight bypasses the process launch path entirely",
);
assert.match(
  route,
  /codexAdapterFailureAvailability\([\s\S]*?launchFailure = \{ code: adapterFailure\.code, message: adapterFailure\.message \}[\s\S]*?else if \(!assistantText\.trim\(\) && !launchFailure\)/,
  "a post-preflight Codex adapter failure suppresses generic authentication/no-output copy",
);

console.log("harness-routing-codex-preflight.test.ts: ok");
