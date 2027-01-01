import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import type { CovenSpawnEnvOptions } from "./coven-bin.ts";
import {
  canonicalProbeSpawnEnv,
  restoreAllowedGitHubTokenEnv,
  restoreGrantedVaultEnv,
  restoreGrantedVaultGitHubTokenEnv,
  subtractScopedVaultKeys,
  vaultFreeDiscoveryEnv,
  warmHarnessSpawnPath,
} from "./harness-spawn-env.ts";
import { isVaultKeyGrantedTo, loadVaultMap, normalizeVaultScope, saveVaultMap, type VaultMap } from "./vault.ts";
import { setLocalEncryptedSecret } from "./local-encrypted-vault.ts";

// ── scope normalization ───────────────────────────────────────────────────────

assert.equal(normalizeVaultScope(undefined), "shared");
assert.equal(normalizeVaultScope(null), "shared");
assert.equal(normalizeVaultScope("shared"), "shared");
assert.equal(normalizeVaultScope("  SHARED "), "shared");
assert.equal(normalizeVaultScope(""), "shared");
assert.deepEqual(normalizeVaultScope("nova"), ["nova"], "bare familiar name becomes a one-item grant list");
assert.deepEqual(normalizeVaultScope(["Nova", " sage "]), ["nova", "sage"]);
assert.deepEqual(normalizeVaultScope(["nova", 42, ""]), ["nova"], "non-string grant members are dropped");
assert.deepEqual(normalizeVaultScope([]), []);
assert.deepEqual(normalizeVaultScope({ nova: true }), [], "malformed scope fails closed (nobody granted)");
assert.deepEqual(normalizeVaultScope(7), [], "malformed scope fails closed (nobody granted)");

// ── grant checks ──────────────────────────────────────────────────────────────

assert.equal(isVaultKeyGrantedTo({ ref: "op://a/b/c" }, "nova"), true, "unscoped entry is shared");
assert.equal(isVaultKeyGrantedTo({ ref: "op://a/b/c", scope: "shared" }, undefined), true);
assert.equal(isVaultKeyGrantedTo({ scope: ["nova"] }, "nova"), true);
assert.equal(isVaultKeyGrantedTo({ scope: ["nova"] }, "NOVA"), true, "familiar id match is case-insensitive");
assert.equal(isVaultKeyGrantedTo({ scope: ["nova"] }, "sage"), false);
assert.equal(isVaultKeyGrantedTo({ scope: ["nova"] }, undefined), false, "no familiar context gets shared keys only");
assert.equal(isVaultKeyGrantedTo({ scope: ["nova"] }, "  "), false);
assert.equal(isVaultKeyGrantedTo({ scope: [] }, "nova"), false, "empty grant list grants nobody");
assert.equal(isVaultKeyGrantedTo(undefined, "nova"), true, "keys absent from the vault map are untouched");

// ── spawn-env subtraction ─────────────────────────────────────────────────────

const spawnEnv = (vars: Record<string, string> = {}): NodeJS.ProcessEnv => ({ NODE_ENV: "test", ...vars });

const map: VaultMap = {
  SHARED_TOKEN: { ref: "op://a/b/c" },
  NOVA_ONLY: { storage: "encrypted", scope: ["nova"] },
  SAGE_ONLY: { storage: "encrypted", scope: ["sage"] },
  NOBODY: { ref: "op://a/b/d", scope: [] },
};
const baseEnv = () => spawnEnv({
  PATH: "/usr/bin",
  HOME: "/Users/example",
  SHARED_TOKEN: "s",
  NOVA_ONLY: "n",
  SAGE_ONLY: "g",
  NOBODY: "x",
  UNRELATED: "keep",
});

{
  const sourceEnv = baseEnv();
  const sourceSnapshot = { ...sourceEnv };
  const discoveryEnv = vaultFreeDiscoveryEnv(sourceEnv, map);
  assert.deepEqual(
    discoveryEnv,
    {
      PATH: "/usr/bin",
      HOME: "/Users/example",
      NODE_ENV: "test",
      UNRELATED: "keep",
    },
    "discovery removes every shared and familiar-scoped vault key while preserving ordinary env",
  );
  assert.notEqual(discoveryEnv, sourceEnv, "discovery returns a scrubbed copy");
  assert.deepEqual(sourceEnv, sourceSnapshot, "discovery does not mutate its source env");
}

{
  const windowsSource = spawnEnv({
    Path: "C:\\Windows\\System32",
    OpenAI_Api_Key: "vault-secret",
    cOvEn_CaVe_AuTh_ToKeN: "sidecar-secret",
    gItHuB_tOkEn: "github-secret",
    Ordinary_Value: "keep",
  });
  const windowsSnapshot = { ...windowsSource };
  assert.deepEqual(
    vaultFreeDiscoveryEnv(
      windowsSource,
      { OPENAI_API_KEY: { ref: "op://a/b/c" } },
      "win32",
    ),
    {
      Path: "C:\\Windows\\System32",
      NODE_ENV: "test",
      Ordinary_Value: "keep",
    },
    "Windows discovery compares Vault, sidecar, and forbidden aliases case-insensitively",
  );
  assert.deepEqual(
    windowsSource,
    windowsSnapshot,
    "Windows case-insensitive discovery still leaves its source untouched",
  );
}

for (const platform of ["linux", "darwin"] as const) {
  const posixSource = spawnEnv({
    PATH: "/usr/bin",
    OpenAI_Api_Key: "differently-cased-vault-name",
    Coven_Cave_Auth_Token: "differently-cased-sidecar-name",
    Github_Token: "differently-cased-github-name",
    Ordinary_Value: "keep",
  });
  assert.deepEqual(
    vaultFreeDiscoveryEnv(
      posixSource,
      { OPENAI_API_KEY: { ref: "op://a/b/c" } },
      platform,
    ),
    posixSource,
    `${platform} discovery keeps differently-cased env names`,
  );
}

{
  let mapLoads = 0;
  let discoveryCalls = 0;
  const probeSource = spawnEnv({
    PATH: "/launch-path",
    SHARED_TOKEN: "shared-secret",
    NOVA_ONLY: "scoped-secret",
    COVEN_CAVE_AUTH_TOKEN: "sidecar-secret",
    UNRELATED: "keep",
  });
  const probeEnv = canonicalProbeSpawnEnv(
    { discoveryDeadline: 2_500, now: () => 1_000 },
    {
      sourceEnv: probeSource,
      loadMap: () => {
        mapLoads += 1;
        return map;
      },
      spawnEnv: (options) => {
        discoveryCalls += 1;
        assert.ok(options);
        assert.equal(options.discoveryDeadline, 2_500);
        assert.equal(options.discoveryEnv?.SHARED_TOKEN, undefined);
        assert.equal(options.discoveryEnv?.NOVA_ONLY, undefined);
        assert.equal(options.discoveryEnv?.COVEN_CAVE_AUTH_TOKEN, undefined);
        assert.equal(options.discoveryEnv?.PATH, "/launch-path");
        return {
          ...probeSource,
          PATH: "/canonical-path",
        };
      },
    },
  );
  assert.equal(mapLoads, 1, "the probe uses one Vault-map snapshot for discovery and final scrub");
  assert.equal(discoveryCalls, 1);
  assert.deepEqual(
    probeEnv,
    {
      PATH: "/canonical-path",
      NODE_ENV: "test",
      UNRELATED: "keep",
    },
    "the probe preserves canonical PATH and unrelated values while stripping every mapped/sidecar key",
  );
}

const forNova = subtractScopedVaultKeys(baseEnv(), map, "nova");
assert.equal(forNova.SHARED_TOKEN, "s");
assert.equal(forNova.NOVA_ONLY, "n", "granted familiar keeps its scoped key");
assert.equal("SAGE_ONLY" in forNova, false, "non-granted scoped key is subtracted");
assert.equal("NOBODY" in forNova, false);
assert.equal(forNova.PATH, "/usr/bin", "denylist subtraction leaves PATH intact");
assert.equal(forNova.UNRELATED, "keep", "non-vault env vars pass through");

const forNoFamiliar = subtractScopedVaultKeys(baseEnv(), map, undefined);
assert.equal(forNoFamiliar.SHARED_TOKEN, "s");
assert.equal("NOVA_ONLY" in forNoFamiliar, false, "probes/runners/daemon get shared keys only");
assert.equal("SAGE_ONLY" in forNoFamiliar, false);

// A scoped key that was never resolved into the env stays absent — no throw.
const sparse = subtractScopedVaultKeys(spawnEnv({ PATH: "/usr/bin" }), map, "sage");
assert.equal("NOVA_ONLY" in sparse, false);
assert.equal(sparse.PATH, "/usr/bin");

// ── scope survives a saveVaultMap → loadVaultMap round trip ──────────────────

const dir = mkdtempSync(join(tmpdir(), "vault-scope-"));
process.env.COVEN_VAULT_FILE = join(dir, "vault.yaml");
try {
  const { loadVaultMap, saveVaultMap } = await import("./vault.ts");
  saveVaultMap({
    SHARED_TOKEN: { ref: "op://a/b/c" },
    NOVA_ONLY: { storage: "encrypted", scope: ["Nova", "bad name!"] },
    NOBODY: { ref: "op://a/b/d", scope: [] },
  });
  const raw = readFileSync(process.env.COVEN_VAULT_FILE, "utf8");
  assert.match(raw, /NOVA_ONLY:[\s\S]*?scope: \["nova"\]/, "grants persist normalized to lowercase ids");
  assert.doesNotMatch(raw, /bad name!/, "grant names outside the familiar-id charset are not written");
  assert.match(raw, /NOBODY:[\s\S]*?scope: \[\]/, "an explicit empty grant list persists");
  assert.match(raw, /SHARED_TOKEN:\n  ref: "op:\/\/a\/b\/c"\n\n/, "shared stays implicit — no scope line");
  const reloaded = loadVaultMap(true);
  assert.deepEqual(reloaded.NOVA_ONLY.scope, ["nova"]);
  assert.deepEqual(reloaded.NOBODY.scope, []);
  assert.equal(reloaded.SHARED_TOKEN.scope, undefined);
} finally {
  delete process.env.COVEN_VAULT_FILE;
  rmSync(dir, { recursive: true, force: true });
}

// ── wiring: harness spawn sites subtract, none regress to covenSpawnEnv ──────

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

const chatSendSource = [
  read("../app/api/chat/send/route.ts"),
  read("../app/api/chat/send/chat-send-attempt.ts"),
].join("\n");
assert.match(chatSendSource, /env: harnessSpawnEnv\(body\.familiarId\)/, "familiar chat spawn injects only granted keys");
assert.doesNotMatch(chatSendSource, /covenSpawnEnv/, "chat/send no longer forwards the unscoped spawn env");

// The one-shot spawn moved into a shared runner when the reader's Rewrite
// control needed it too (cave-xailn). Asserted end to end: the runner scopes
// the env by familiar, and every caller hands it a familiar id — a runner that
// scopes correctly is worthless if a caller passes nothing.
const oneShotSource = read("./server/coven-oneshot.ts");
assert.match(
  oneShotSource,
  /const env = covenWrapperSpawnEnv\(harnessSpawnEnv\(familiarId\)\);\s*launch\.applyEnv\?\.\(env\);[\s\S]*?\benv,\n/,
  "one-shot Coven wrapper spawn stays familiar-scoped and opts into hidden native launch",
);
assert.doesNotMatch(oneShotSource, /covenSpawnEnv/);

const enrichSource = read("../app/api/board/enrich-steps/route.ts");
assert.match(
  enrichSource,
  /runCovenOneShot\(args, req\.signal, workspace, familiarId\)/,
  "enrich-steps runs through the shared runner with its familiar id",
);
assert.doesNotMatch(enrichSource, /covenSpawnEnv/);

const rewriteSource = read("../app/api/chat/rewrite/route.ts");
assert.match(
  rewriteSource,
  /runCovenOneShot\(args, req\.signal, workspace, familiarId\)/,
  "reader rewrite runs through the shared runner with its familiar id",
);
const rewritePermissionIndex = rewriteSource.search(/['"]--permission['"]\s*,\s*['"]read-only['"]/);
const rewriteSeparatorIndex = rewriteSource.search(/['"]--['"]\s*,/);
assert.notEqual(
  rewritePermissionIndex,
  -1,
  "reader rewrite includes a read-only permission flag in the harness args",
);
assert.notEqual(
  rewriteSeparatorIndex,
  -1,
  "reader rewrite includes the prompt separator in the harness args",
);
assert.ok(
  rewritePermissionIndex < rewriteSeparatorIndex,
  "reader rewrite constrains untrusted answer text to a read-only harness run",
);
assert.doesNotMatch(rewriteSource, /covenSpawnEnv/);

const assistSource = read("./server/assist-runner.ts");
assert.match(assistSource, /env: harnessSpawnEnv\(\)/, "assist runs no longer inherit the full process env");

const daemonStartSource = read("./daemon-start.ts");
assert.match(
  daemonStartSource,
  /spawnEnvironment = harnessSpawnEnv[\s\S]*?const spawnEnv = spawnEnvironment\(\);[\s\S]*?env: covenWrapperSpawnEnv\(\{\s*\.\.\.daemonLaunchEnv\(spawnEnv\),[\s\S]*?COVEN_CAVE_CORRELATION_ID/,
  "the daemon keeps its scoped environment seam (minus the Next server's runtime settings, #5730), adds only diagnostics, and opts the Coven wrapper into hidden launch",
);
assert.doesNotMatch(daemonStartSource, /covenSpawnEnv/);

const vaultRouteSource = read("../app/api/vault/route.ts");
assert.match(
  vaultRouteSource,
  /input\.scope === undefined[\s\S]*?\? map\[key\]\?\.scope[\s\S]*?: normalizeVaultScope\(input\.scope\)/,
  "/api/vault edits preserve existing grants unless the caller supplies a scope",
);

assert.match(read("../app/api/github/pat/route.ts"), /saveGitHubConnection\(/, "PAT updates use the common GitHub credential store");
const githubPatSource = read("./server/save-github-connection.ts");
assert.match(githubPatSource, /scope: map\[PAT_KEY\]\?\.scope/, "GitHub PAT re-save preserves existing grants");

const asanaPatSource = read("../app/api/asana/pat/route.ts");
assert.match(asanaPatSource, /scope: map\[PAT_KEY\]\?\.scope/, "Asana PAT re-save preserves existing grants");

const helperSource = read("./harness-spawn-env.ts");
assert.match(helperSource, /loadVaultMap\(true\)/, "the vault map is re-read per spawn so tightened scopes apply immediately");
assert.match(
  helperSource,
  /COVEN_HARNESS_ALLOW_ENV_KEYS/,
  "any supported harness can explicitly opt into a launcher-provided credential without making generic child processes inherit it",
);
assert.match(
  helperSource,
  /for \(const key of GITHUB_HARNESS_TOKEN_ENV_KEYS\)[\s\S]*!allowed\.has\(key\)[\s\S]*\(key === "GITHUB_PAT" && hasCaveManagedGitHubPat\(managedKeys\)\)[\s\S]*process\.env\[key\]\?\.trim\(\)/,
  "the shared opt-in restores accepted launcher aliases while retaining Cave-owned PATs",
);
assert.match(
  helperSource,
  /restoreGrantedVaultGitHubTokenEnv[\s\S]*isVaultKeyGrantedTo\(entry, familiarId\)[\s\S]*entry\.storage === "environment"[\s\S]*resolveVaultManagedSecret\(key, entry, resolution\)\?\.trim\(\)/,
  "a Vault-managed GitHub alias is restored only for the granted familiar after the generic child-env scrub",
);
assert.match(
  helperSource,
  /restoreGrantedVaultEnv[\s\S]*isForbiddenSpawnEnvKey\(key\)[\s\S]*canMirrorVaultKeyToProcessEnv\(key\)[\s\S]*isVaultKeyGrantedTo\(entry, familiarId\)[\s\S]*resolveCachedVaultManagedSecret\(key, entry, resolution\)\?\.trim\(\)/,
  "every safe generic Vault key is materialized only for a granted familiar",
);
{
  const helperStart = helperSource.indexOf("export function canonicalProbeSpawnEnv");
  const helperEnd = helperSource.indexOf("/**\n * `covenSpawnEnv()` minus scoped", helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart, "the canonical probe helper is present");
  const probeHelperSource = helperSource.slice(helperStart, helperEnd);
  assert.doesNotMatch(
    probeHelperSource,
    /restoreGrantedVaultEnv|restoreGrantedVaultGitHubTokenEnv|restoreAllowedGitHubTokenEnv|resolveVaultManagedSecret/,
    "probe environment construction never restores or materializes familiar/shared credentials",
  );
}

// Generic harnesses (Codex, Hermes, OpenCode, etc.) must receive a granted
// Vault token rather than a same-named launcher variable.
const tokenDir = mkdtempSync(join(tmpdir(), "harness-github-token-"));
const tokenOriginal = {
  COVEN_VAULT_FILE: process.env.COVEN_VAULT_FILE,
  COVEN_CAVE_LOCAL_VAULT_FILE: process.env.COVEN_CAVE_LOCAL_VAULT_FILE,
  COVEN_CAVE_LOCAL_VAULT_KEY_FILE: process.env.COVEN_CAVE_LOCAL_VAULT_KEY_FILE,
  COVEN_CAVE_ENV_FILE: process.env.COVEN_CAVE_ENV_FILE,
  GITHUB_PAT: process.env.GITHUB_PAT,
  GH_TOKEN: process.env.GH_TOKEN,
  COVEN_GENERIC_ENV: process.env.COVEN_GENERIC_ENV,
  COVEN_CAVE_AUTH_TOKEN: process.env.COVEN_CAVE_AUTH_TOKEN,
  __NEXT_PRIVATE_TEST_TOKEN: process.env.__NEXT_PRIVATE_TEST_TOKEN,
  PATH: process.env.PATH,
  COVEN_CAVE_REF_READ_TIMEOUT_MS: process.env.COVEN_CAVE_REF_READ_TIMEOUT_MS,
  COVEN_CAVE_REF_READ_RETRY_TIMEOUT_MS: process.env.COVEN_CAVE_REF_READ_RETRY_TIMEOUT_MS,
};
process.env.COVEN_VAULT_FILE = join(tokenDir, "vault.yaml");
process.env.COVEN_CAVE_LOCAL_VAULT_FILE = join(tokenDir, "local-vault.enc.json");
process.env.COVEN_CAVE_LOCAL_VAULT_KEY_FILE = join(tokenDir, "local-vault.key");
process.env.COVEN_CAVE_ENV_FILE = join(tokenDir, ".env.local");
process.env.GITHUB_PAT = "launcher-pat";
process.env.GH_TOKEN = "launcher-token";
process.env.COVEN_GENERIC_ENV = "launcher-generic";
process.env.COVEN_CAVE_AUTH_TOKEN = "side";
process.env.__NEXT_PRIVATE_TEST_TOKEN = "next";
try {
  assert.equal(
    restoreAllowedGitHubTokenEnv(spawnEnv(), new Set(["GITHUB_PAT"]), new Set()).GITHUB_PAT,
    "launcher-pat",
    "an explicitly opted-in launcher GITHUB_PAT reaches every supported harness",
  );

  saveVaultMap({
    GH_TOKEN: { storage: "encrypted", scope: ["nova"] },
    GITHUB_PAT: { storage: "encrypted", scope: ["nova"] },
  });
  setLocalEncryptedSecret("GH_TOKEN", "vault-token");
  setLocalEncryptedSecret("GITHUB_PAT", "vault-pat");
  assert.equal(
    restoreGrantedVaultGitHubTokenEnv(spawnEnv(), loadVaultMap(true), "nova").GH_TOKEN,
    "vault-token",
    "a granted harness gets its Vault value rather than a same-named launcher token",
  );
  assert.equal(
    restoreGrantedVaultGitHubTokenEnv(spawnEnv(), loadVaultMap(true), "nova").GITHUB_PAT,
    "vault-pat",
    "a granted harness receives a Cave-managed GitHub PAT without exposing it to other familiars",
  );
  assert.equal(
    restoreAllowedGitHubTokenEnv(spawnEnv(), new Set(["GITHUB_PAT"]), new Set(Object.keys(loadVaultMap(true)))).GITHUB_PAT,
    undefined,
    "an opt-in cannot replace a Vault-managed GitHub PAT with the launcher's same-named value",
  );
  saveVaultMap({
    GH_TOKEN: { storage: "environment", scope: ["nova"] },
  });
  assert.equal(
    restoreGrantedVaultGitHubTokenEnv(spawnEnv(), loadVaultMap(true), "nova").GH_TOKEN,
    "launcher-token",
    "a granted environment mapping keeps launcher custody while applying familiar scope",
  );
  assert.equal(
    restoreGrantedVaultGitHubTokenEnv(spawnEnv(), loadVaultMap(true), "sage").GH_TOKEN,
    undefined,
    "an environment-owned GitHub token remains hidden from an ungranted familiar",
  );
  saveVaultMap({
    COVEN_GENERIC_ENV: { storage: "environment", scope: ["nova"] },
    COVEN_GENERIC_SECRET: { storage: "encrypted", scope: ["nova"] },
    COVEN_CAVE_AUTH_TOKEN: { storage: "environment", scope: ["nova"] },
    __NEXT_PRIVATE_TEST_TOKEN: { storage: "environment", scope: ["nova"] },
    NODE_OPTIONS: { storage: "environment", scope: ["nova"] },
    // An `environment` entry reads the server's own value: with the server in
    // development mode it would hand that mode back to the harness (#5731).
    NODE_ENV: { storage: "environment", scope: ["nova"] },
    INIT_CWD: { storage: "environment", scope: ["nova"] },
  });
  setLocalEncryptedSecret("COVEN_GENERIC_SECRET", "safe");
  const previousNodeEnv = process.env.NODE_ENV;
  const previousInitCwd = process.env.INIT_CWD;
  Object.assign(process.env, { NODE_ENV: "development" });
  process.env.INIT_CWD = "/somewhere/else";
  try {
    assert.deepEqual(
      restoreGrantedVaultEnv(spawnEnv(), loadVaultMap(true), "nova"),
      {
        NODE_ENV: "test",
        COVEN_GENERIC_ENV: "launcher-generic",
        COVEN_GENERIC_SECRET: "safe",
      },
      "generic granted environment and encrypted keys materialize without runtime-control or process-mode keys",
    );
  } finally {
    if (previousNodeEnv === undefined) Reflect.deleteProperty(process.env, "NODE_ENV");
    else Object.assign(process.env, { NODE_ENV: previousNodeEnv });
    if (previousInitCwd === undefined) delete process.env.INIT_CWD;
    else process.env.INIT_CWD = previousInitCwd;
  }
  assert.deepEqual(
    restoreGrantedVaultEnv(spawnEnv(), loadVaultMap(true), "sage"),
    { NODE_ENV: "test" },
    "generic Vault keys remain hidden from an ungranted familiar",
  );

  const fakeBin = join(tokenDir, "bin");
  const fakeOp = join(fakeBin, "op");
  await import("node:fs/promises").then(({ mkdir }) => mkdir(fakeBin));
  writeFileSync(
    fakeOp,
    "#!/usr/bin/env node\nsetTimeout(() => process.stdout.write('late-secret\\n'), 2000);\n",
  );
  chmodSync(fakeOp, 0o755);
  process.env.PATH = `${fakeBin}${delimiter}${process.env.PATH ?? ""}`;
  process.env.COVEN_CAVE_REF_READ_TIMEOUT_MS = "5000";
  process.env.COVEN_CAVE_REF_READ_RETRY_TIMEOUT_MS = "5000";
  const providerMap = {
    FIRST_PROVIDER_SECRET: { ref: "op://Dev/First/credential", scope: ["nova"] },
    SECOND_PROVIDER_SECRET: { ref: "op://Dev/Second/credential", scope: ["nova"] },
  };
  const providerStartedAt = Date.now();
  assert.deepEqual(
    restoreGrantedVaultEnv(
      spawnEnv(),
      providerMap,
      "nova",
      { deadlineMs: providerStartedAt + 150 },
    ),
    { NODE_ENV: "test" },
    "provider timeouts fail closed without injecting partial credentials",
  );
  assert.ok(
    Date.now() - providerStartedAt < 1_000,
    "one aggregate deadline bounds all provider resolution during harness startup",
  );
} finally {
  for (const [key, value] of Object.entries(tokenOriginal)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  loadVaultMap(true);
  rmSync(tokenDir, { recursive: true, force: true });
}

// ── #5448: the spawn-PATH warm-up runs off the event loop, credential-free ────
{
  const seen: (CovenSpawnEnvOptions | undefined)[] = [];
  await warmHarnessSpawnPath({
    sourceEnv: spawnEnv({ PATH: "/launch-path", SHARED_TOKEN: "shared-secret", NOVA_ONLY: "scoped", UNRELATED: "keep" }),
    loadMap: () => map,
    spawnEnvAsync: async (options) => {
      seen.push(options);
      return spawnEnv();
    },
  });
  assert.equal(seen.length, 1, "one async discovery");
  const discoveryEnv = seen[0]?.discoveryEnv;
  assert.ok(discoveryEnv);
  assert.equal(discoveryEnv.PATH, "/launch-path");
  assert.equal(discoveryEnv.SHARED_TOKEN, undefined, "vault keys never reach the login shell");
  assert.equal(discoveryEnv.NOVA_ONLY, undefined);
  assert.equal(discoveryEnv.UNRELATED, "keep");

  // Concurrent callers join one warm-up rather than each starting a shell.
  let discoveries = 0;
  const { promise: gate, resolve: release } = Promise.withResolvers<void>();
  const joined = [1, 2, 3].map(() =>
    warmHarnessSpawnPath({
      loadMap: () => map,
      spawnEnvAsync: async () => {
        discoveries += 1;
        await gate;
        return spawnEnv();
      },
    }),
  );
  release();
  await Promise.all(joined);
  assert.equal(discoveries, 1, "three concurrent warm-ups share one discovery");
  // Once settled, a later warm-up runs again (the PATH cache, not this, makes it cheap).
  await warmHarnessSpawnPath({ loadMap: () => map, spawnEnvAsync: async () => { discoveries += 1; return spawnEnv(); } });
  assert.equal(discoveries, 2);

  // Best effort: a failing discovery or vault read never throws to the request.
  await warmHarnessSpawnPath({ loadMap: () => map, spawnEnvAsync: async () => { throw new Error("shell failed"); } });
  await warmHarnessSpawnPath({ loadMap: () => { throw new Error("vault unreadable"); }, spawnEnvAsync: async () => spawnEnv() });
}

console.log("harness-spawn-env.test.ts: ok");
