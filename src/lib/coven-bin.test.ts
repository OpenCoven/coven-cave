// Windows npm installs create command shims in %APPDATA%\npm and expose
// executables through semicolon-delimited PATH entries. Cave must preserve
// that shape when launched as a desktop app, otherwise /api/onboarding/status
// can find `coven` while later spawns still fail with ENOENT.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, copyFile, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { COVEN_WINDOWS_HIDE_NATIVE_WINDOW_ENV, caveToolSpawnEnv, covenAdapterDirsEnvValue, covenBinaryFromEnvironment, covenLaunchCommandForBinary, covenOverrideRejection, covenSpawnEnv, covenWrapperSpawnEnv, isWindowsRemoteExecutablePath, pickWindowsLauncher, refreshCovenSpawnEnv, runnableNodeToolchainDirs, scrubSidecarInternalEnv, windowsPathFromRegQuery, withCovenWrapperWindowPolicy, withSearchPath } from "./coven-bin.ts";
import { scrubInheritedProcessModeEnv, scrubLauncherClaudeSessionEnv } from "./child-spawn-env.ts";
import { harnessSpawnEnv } from "./harness-spawn-env.ts";
import { escapeRegExp } from "./string-literals.ts";

const source = await readFile(new URL("./coven-bin.ts", import.meta.url), "utf8");
const childSpawnEnvSource = await readFile(
  new URL("./child-spawn-env.ts", import.meta.url),
  "utf8",
);

assert.equal(isWindowsRemoteExecutablePath("\\\\server\\share\\coven.exe"), true);
assert.equal(isWindowsRemoteExecutablePath("\\\\?\\UNC\\server\\share\\coven.exe"), true);
assert.equal(isWindowsRemoteExecutablePath("\\\\?\\C:\\Tools\\coven.exe"), false);
// Spellings the two-regex denylist admitted. Each was measured on Windows 11
// reading `\\localhost\C$\Windows\win.ini` with the host spelled `localhost`,
// so each would have sourced and spawned coven.exe from another machine.
for (const admitted of [
  String.raw`\\.\UNC\remote-host\share\coven.exe`,
  String.raw`\\?\GLOBALROOT\Device\Mup\remote-host\share\coven.exe`,
  String.raw`\\?\GLOBALROOT\Device\LanmanRedirector\remote-host\share\coven.exe`,
  String.raw`\\?\GLOBALROOT\??\UNC\remote-host\share\coven.exe`,
  String.raw`\\.\C:\..\..\UNC\remote-host\share\coven.exe`,
  // The `\\?\` prefix does not make a `..` inert for a *file* path, whatever
  // it does for a pipe name — this one read the remote file just as the `\\.\`
  // spelling above it did. The traversal refusal is load-bearing under both
  // prefixes, so do not narrow it to one of them.
  String.raw`\\?\C:\..\..\UNC\remote-host\share\coven.exe`,
]) {
  assert.equal(
    isWindowsRemoteExecutablePath(admitted),
    true,
    `${admitted} reaches another machine and must not be eligible`,
  );
}
// Forward slashes reach the same object-manager routes, and the value is read
// as written, before anything else trims it.
assert.equal(isWindowsRemoteExecutablePath("//./UNC/remote-host/share/coven.exe"), true);
assert.equal(isWindowsRemoteExecutablePath("  \\\\remote-host\\share\\coven.exe  "), true);
// The edge-whitespace fold is spelled out because `String.prototype.trim` and
// Rust's `str::trim` disagree on exactly two characters: JS folds U+FEFF and
// not U+0085, Rust the reverse. A differential over 203 spellings found both,
// and each was a value one copy refused while the other admitted it, so the
// union is pinned on both sides.
for (const [name, code] of [["U+0085 NEL", 0x85], ["U+FEFF BOM", 0xfeff]] as const) {
  assert.equal(
    isWindowsRemoteExecutablePath(`${String.fromCharCode(code)}\\\\remote-host\\share\\coven.exe`),
    true,
    `a leading ${name} is folded on both sides, so the TS and Rust copies agree`,
  );
}
// The pipe device stays on this machine, but no launcher lives there, so the
// executable boundary is one notch tighter than the daemon-socket one.
assert.equal(isWindowsRemoteExecutablePath("\\\\.\\pipe\\coven"), true);
// Local spellings stay eligible: a plain drive letter is not rooted at `\\` at
// all, and a drive behind either device prefix is on this machine.
assert.equal(isWindowsRemoteExecutablePath("C:\\Tools\\coven.exe"), false);
assert.equal(isWindowsRemoteExecutablePath("\\\\.\\C:\\Tools\\coven.exe"), false);
assert.equal(isWindowsRemoteExecutablePath("coven.exe"), false);
assert.match(
  source,
  /const canonical = realpathSync[\s\S]*isWindowsRemoteExecutablePath\(canonical\)[\s\S]*return st\.isFile\(\) \? canonical : null/,
  "Windows launchers are canonicalized before a reparse target can cross the UNC boundary",
);

assert.equal(
  withCovenWrapperWindowPolicy({ NODE_ENV: "test" }, "win32")[COVEN_WINDOWS_HIDE_NATIVE_WINDOW_ENV],
  "1",
  "every Cave-owned Coven wrapper invocation opts into hidden native Windows children",
);
assert.equal(
  withCovenWrapperWindowPolicy(
    { NODE_ENV: "test", [COVEN_WINDOWS_HIDE_NATIVE_WINDOW_ENV]: "1" },
    "linux",
  )[COVEN_WINDOWS_HIDE_NATIVE_WINDOW_ENV],
  undefined,
  "the wrapper opt-in is Windows-only",
);
assert.deepEqual(
  withCovenWrapperWindowPolicy(
    { NODE_ENV: "test", coven_windows_hide_native_window: "1" },
    "win32",
    false,
  ),
  { NODE_ENV: "test" },
  "user-selected project tools never inherit Cave's wrapper window policy",
);
assert.equal(
  covenWrapperSpawnEnv({ NODE_ENV: "test" }, "win32")[COVEN_WINDOWS_HIDE_NATIVE_WINDOW_ENV],
  "1",
  "the semantic helper opts one exact Coven wrapper launch into native window suppression",
);

{
  const previous = process.env[COVEN_WINDOWS_HIDE_NATIVE_WINDOW_ENV];
  process.env[COVEN_WINDOWS_HIDE_NATIVE_WINDOW_ENV] = "inherited";
  try {
    refreshCovenSpawnEnv({ discoveryDeadline: 0, now: () => 0 });
    assert.equal(
      covenSpawnEnv()[COVEN_WINDOWS_HIDE_NATIVE_WINDOW_ENV],
      undefined,
      "the generic Coven-derived environment scrubs an inherited wrapper signal",
    );
    assert.equal(
      harnessSpawnEnv()[COVEN_WINDOWS_HIDE_NATIVE_WINDOW_ENV],
      undefined,
      "direct harnesses never inherit the Coven-wrapper-only signal",
    );
    assert.equal(
      caveToolSpawnEnv()[COVEN_WINDOWS_HIDE_NATIVE_WINDOW_ENV],
      undefined,
      "project tools never inherit the Coven-wrapper-only signal",
    );
  } finally {
    if (previous === undefined) delete process.env[COVEN_WINDOWS_HIDE_NATIVE_WINDOW_ENV];
    else process.env[COVEN_WINDOWS_HIDE_NATIVE_WINDOW_ENV] = previous;
    refreshCovenSpawnEnv();
  }
}

assert.match(
  source,
  /process\.platform === "win32"[\s\S]*APPDATA[\s\S]*"npm"/,
  "Windows discovery includes the npm global shim directory under %APPDATA%\\npm",
);

{
  const previousPath = process.env.PATH;
  process.env.PATH = ["/queue-launch-path", "/usr/bin"].join(path.delimiter);
  refreshCovenSpawnEnv();
  assert.equal(
    caveToolSpawnEnv().PATH?.split(path.delimiter)[0],
    "/queue-launch-path",
    "Queue tools preserve the desktop launch PATH before Cave fallback directories",
  );
  if (previousPath === undefined) delete process.env.PATH;
  else process.env.PATH = previousPath;
  refreshCovenSpawnEnv();
}

if (process.platform !== "win32") {
  const vaultDiscoveryDir = await mkdtemp(path.join(os.tmpdir(), "coven-bin-vault-free-"));
  const fakeHome = path.join(vaultDiscoveryDir, "home");
  const fakeBin = path.join(fakeHome, ".nvm", "versions", "node", "v99.0.0", "bin");
  const captureFile = path.join(vaultDiscoveryDir, "probe-env.txt");
  const vaultFile = path.join(vaultDiscoveryDir, "vault.yaml");
  const originalEnv = {
    HOME: process.env.HOME,
    COVEN_BIN: process.env.COVEN_BIN,
    COVEN_VAULT_FILE: process.env.COVEN_VAULT_FILE,
    COVEN_TEST_CAPTURE_FILE: process.env.COVEN_TEST_CAPTURE_FILE,
    COVEN_TEST_NON_GITHUB_SECRET: process.env.COVEN_TEST_NON_GITHUB_SECRET,
  };
  await mkdir(fakeBin, { recursive: true });
  await writeFile(
    path.join(fakeBin, "node"),
    [
      "#!/bin/sh",
      'printf \'node:%s\\n\' "${COVEN_TEST_NON_GITHUB_SECRET-unset}" >> "$COVEN_TEST_CAPTURE_FILE"',
    ].join("\n"),
  );
  await writeFile(
    path.join(fakeBin, "npm"),
    [
      "#!/bin/sh",
      'printf \'npm:%s\\n\' "${COVEN_TEST_NON_GITHUB_SECRET-unset}" >> "$COVEN_TEST_CAPTURE_FILE"',
    ].join("\n"),
  );
  await writeFile(path.join(fakeBin, "coven"), "#!/bin/sh\nexit 0\n");
  await Promise.all([
    chmod(path.join(fakeBin, "node"), 0o755),
    chmod(path.join(fakeBin, "npm"), 0o755),
    chmod(path.join(fakeBin, "coven"), 0o755),
  ]);
  await writeFile(
    vaultFile,
    'COVEN_TEST_NON_GITHUB_SECRET:\n  ref: "op://Test/Secret/value"\n',
  );
  process.env.HOME = fakeHome;
  delete process.env.COVEN_BIN;
  process.env.COVEN_VAULT_FILE = vaultFile;
  process.env.COVEN_TEST_CAPTURE_FILE = captureFile;
  process.env.COVEN_TEST_NON_GITHUB_SECRET = "non-github-vault-secret";
  try {
    const isolatedCovenBin = await import(`./coven-bin.ts?vault-free=${Date.now()}`);
    assert.equal(
      isolatedCovenBin.covenBin(),
      await realpath(path.join(fakeBin, "coven")),
      "the isolated default binary discovery exercises the fake NVM toolchain",
    );
    assert.equal(
      await readFile(captureFile, "utf8"),
      "node:unset\nnpm:unset\n",
      "default covenBin Node/npm discovery removes non-GitHub Vault-mapped credentials",
    );
  } finally {
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(vaultDiscoveryDir, { recursive: true, force: true });
  }
}

{
  const expiredPath = path.join(os.tmpdir(), "coven-expired-discovery");
  const healthyPath = path.join(os.tmpdir(), "coven-healthy-discovery");
  const baseDiscoveryEnv = {
    ...process.env,
    SHELL: path.join(os.tmpdir(), "missing-coven-discovery-shell"),
  };
  try {
    const expired = refreshCovenSpawnEnv({
      discoveryEnv: { ...baseDiscoveryEnv, PATH: expiredPath },
      discoveryDeadline: 1_000,
      now: () => 1_000,
    });
    const healthy = covenSpawnEnv({
      discoveryEnv: { ...baseDiscoveryEnv, PATH: healthyPath },
      discoveryDeadline: 10_000,
      now: () => 2_000,
    });
    assert.notEqual(
      healthy.PATH,
      expired.PATH,
      "an expired cold discovery result is returned once but not cached",
    );
    assert.ok(
      healthy.PATH?.split(path.delimiter).includes(healthyPath),
      "the next call rebuilds PATH from its healthy discovery snapshot",
    );
    assert.equal(
      healthy.PATH?.split(path.delimiter).includes(expiredPath),
      false,
      "the incomplete first PATH does not poison the canonical cache",
    );
  } finally {
    refreshCovenSpawnEnv();
  }
}

assert.match(
  source,
  /path\.join\([^\n]*HOME, "\.grok", "bin"\)/,
  "spawn PATH includes Grok Build's official ~/.grok/bin install location on macOS, Linux, and Windows",
);

assert.match(
  source,
  /process\.platform === "win32"[\s\S]*"coven\.cmd"/,
  "Windows discovery checks the npm coven.cmd shim, not only the POSIX coven file",
);

assert.match(
  source,
  /split\(path\.delimiter\)/,
  "spawn PATH parsing uses the platform delimiter instead of hard-coded ':'",
);

assert.match(
  source,
  /join\(path\.delimiter\)/,
  "spawn PATH joining uses the platform delimiter instead of hard-coded ':'",
);

assert.match(
  childSpawnEnvSource,
  /FORBIDDEN_SPAWN_ENV_KEYS = \[[\s\S]*"GITHUB_PAT",[\s\S]*"GITHUB_TOKEN",[\s\S]*"COVEN_GITHUB_TOKEN",[\s\S]*"GH_TOKEN",[\s\S]*"GITHUB_PERSONAL_ACCESS_TOKEN"/,
  "coven child processes strip every GitHub credential alias Cave accepts",
);

// ── cave-o01k: sidecar-internal env never reaches children ────────────────────
// Packaged-app children inherited __NEXT_PRIVATE_STANDALONE_CONFIG (breaks any
// `next build`/dev server a session runs — the JSON config has no
// generateBuildId function and bakes CI paths) and COVEN_CAVE_* auth/bundle
// state (401-gates an inherited dev server; the tokens are secrets).
assert.match(
  childSpawnEnvSource,
  /SIDECAR_INTERNAL_ENV_PREFIXES = \["COVEN_CAVE_", "__NEXT_PRIVATE_"\]/,
  "the sidecar-internal namespaces are scrubbed by prefix, so new COVEN_CAVE_* vars stay contained",
);
assert.match(
  source,
  /return withCovenWrapperWindowPolicy\(\s*scrubSidecarInternalEnv\(scrubLauncherClaudeSessionEnv\(scrubInheritedProcessModeEnv\(env\)\)\),[\s\S]*process\.platform,[\s\S]*false,[\s\S]*\);/,
  "the shared spawn baseline scrubs the wrapper-only Windows signal",
);
assert.match(
  source,
  /export function covenWrapperSpawnEnv\([\s\S]*return withCovenWrapperWindowPolicy\(env, platform, true\)/,
  "only the exact Coven wrapper helper restores the Windows no-window opt-in",
);
{
  const env = scrubSidecarInternalEnv({
    NODE_ENV: "test",
    PATH: "/usr/bin",
    HOME: "/Users/witch",
    SHELL: "/bin/zsh",
    COVEN_CAVE_BUNDLE: "1",
    COVEN_CAVE_AUTH_TOKEN: "sidecar-secret",
    COVEN_CAVE_ACCESS_TOKEN: "mobile-secret",
    COVEN_CAVE_PTY_DETACH_GRACE_MS: "1000",
    __NEXT_PRIVATE_STANDALONE_CONFIG: "{\"distDir\":\"/Users/runner/work\"}",
    __NEXT_PRIVATE_ORIGIN: "http://127.0.0.1:3000",
    GITHUB_PAT: "ghp_x",
    GITHUB_TOKEN: "github-token",
    COVEN_GITHUB_TOKEN: "coven-github-token",
    GH_TOKEN: "gh-token",
    GITHUB_PERSONAL_ACCESS_TOKEN: "marketplace-token",
    NODE_OPTIONS: "--require=attacker.cjs",
    NPM_CONFIG_NODE_OPTIONS: "--require=attacker.cjs",
    COVEN_BIN: "/tmp/attacker-bin",
    COVEN_VAULT_FILE: "/tmp/attacker-vault.yaml",
    MY_APP_TOKEN: "kept",
  });
  assert.deepEqual(
    env,
    {
      NODE_ENV: "test",
      PATH: "/usr/bin",
      HOME: "/Users/witch",
      SHELL: "/bin/zsh",
      MY_APP_TOKEN: "kept",
    },
    "scrubSidecarInternalEnv drops sidecar secrets and runtime-control keys while keeping the user environment intact",
  );
}
{
  const env = scrubSidecarInternalEnv({
    NODE_ENV: "test",
    PATH: "C:\\Windows\\System32",
    HOME: "C:\\Users\\witch",
    CoVeN_CaVe_Auth_Token: "sidecar-mixed-case-secret",
    __next_private_origin: "next-mixed-case-secret",
    GitHub_Pat: "ghp_mixed_case",
    Node_Options: "--require=attacker.cjs",
    Npm_Config_Node_Options: "--require=attacker.cjs",
    Coven_Bin: "C:\\attacker\\coven.exe",
    Coven_Vault_File: "C:\\attacker\\vault.yaml",
    MY_APP_TOKEN: "kept",
  }, "win32");
  assert.deepEqual(
    env,
    {
      NODE_ENV: "test",
      PATH: "C:\\Windows\\System32",
      HOME: "C:\\Users\\witch",
      MY_APP_TOKEN: "kept",
    },
    "Windows scrubbing compares internal, credential, and runtime-control keys case-insensitively",
  );
}
// Every other spawn site that spreads process.env wraps it in the scrub —
// gh/bd/npx/tailscale/vault children run user-visible (or arbitrary,
// via npx postinstall) code and must not see sidecar secrets either.
for (const rel of [
  "../app/api/skills/directory/install/route.ts",
  "../app/api/skills/directory/use/route.ts",
  "./branch-pr-context.ts",
  "./mobile-handoff.ts",
  "./vault.ts",
]) {
  const spawnSite = await readFile(new URL(rel, import.meta.url), "utf8");
  assert.match(
    spawnSite,
    /scrubSidecarInternalEnv\(\{\s*\.\.\.process\.env/,
    `${rel} scrubs sidecar-internal env before spawning`,
  );
  assert.doesNotMatch(
    spawnSite,
    /env: \{ \.\.\.process\.env/,
    `${rel} has no unscrubbed process.env spread left`,
  );
}

// Queue subprocesses must use the same login-shell PATH as onboarding. A
// packaged Finder/Spotlight launch otherwise finds Git during setup but loses
// git/gh when Queue performs its own repository work.
for (const rel of [
  // Queue pull request reads use this module's runGh.
  "./server/github-issue-queue.ts",
  "./server/issue-worktree-provision.ts",
  "./queue-project-readiness.ts",
]) {
  const spawnSite = await readFile(new URL(rel, import.meta.url), "utf8");
  // The async variant (#5621) composes the same PATH off the event loop.
  assert.match(spawnSite, /caveToolSpawnEnv(?:Async)?\(\)/, `${rel} uses Cave's augmented, scrubbed launch PATH`);
}

assert.match(
  source,
  /export function refreshCovenSpawnEnv\([^)]*CovenSpawnEnvOptions[\s\S]*?invalidatePathCaches\(\);[\s\S]*?return covenSpawnEnv\(options\)/,
  "desktop install retries can refresh Cave's cached PATH after Node/npm is installed",
);

// A newer version-manager directory can remain after its runtime becomes
// unusable. It must not shadow the healthy Node/npm pair that the user's
// ordinary shell would otherwise resolve.
{
  const broken = path.join("/virtual", "nvm", "v25.9.0", "bin");
  const healthy = path.join("/virtual", "nvm", "v24.15.0", "bin");
  const brokenNpm = path.join("/virtual", "nvm", "v24.14.0", "bin");
  const missingNpm = path.join("/virtual", "nvm", "v23.0.0", "bin");
  const existing = new Set([
    path.join(broken, "node"),
    path.join(broken, "npm"),
    path.join(healthy, "node"),
    path.join(healthy, "npm"),
    path.join(brokenNpm, "node"),
    path.join(brokenNpm, "npm"),
    path.join(missingNpm, "node"),
  ]);
  const probed: string[] = [];
  const runnable = runnableNodeToolchainDirs(
    [broken, healthy, brokenNpm, missingNpm],
    {
      platform: "linux",
      exists: (file) => existing.has(file),
      probe: (command) => {
        probed.push(command);
        if (command === path.join(broken, "node")) {
          throw new Error("error while loading shared libraries: libatomic.so.1");
        }
        if (command === path.join(brokenNpm, "npm")) {
          throw new Error("npm launcher failed");
        }
      },
    },
  );
  assert.deepEqual(runnable, [healthy], "only a runnable Node directory with npm survives");
  assert.deepEqual(
    probed,
    [
      path.join(broken, "node"),
      path.join(healthy, "node"),
      path.join(healthy, "npm"),
      path.join(brokenNpm, "node"),
      path.join(brokenNpm, "npm"),
    ],
    "both launchers are probed and missing npm is rejected before attempting Node",
  );
}

{
  const windowsDir = path.join("/virtual", "fnm", "v24.15.0", "bin");
  const existing = new Set([
    path.join(windowsDir, "node.exe"),
    path.join(windowsDir, "npm.cmd"),
  ]);
  const calls: Array<{ command: string; shell?: boolean }> = [];
  const runnable = runnableNodeToolchainDirs([windowsDir], {
    platform: "win32",
    exists: (file) => existing.has(file),
    probe: (command, _args, options) => calls.push({ command, shell: options.shell }),
  });
  assert.deepEqual(runnable, [windowsDir], "a healthy Windows Node/npm toolchain survives");
  assert.deepEqual(calls, [
    { command: path.join(windowsDir, "node.exe"), shell: undefined },
    { command: path.join(windowsDir, "npm.cmd"), shell: true },
  ], "Windows npm.cmd is health-checked through its supported shell launch path");
}

// The Windows probe env has the same one-key requirement as every other
// environment built here: npm.cmd resolves `node` from its own PATH, so a
// second stale key ahead of the prepended directory would health-check a
// different toolchain than the one being admitted (cave-6bb4m).
{
  // `runnableNodeToolchainDirs` joins with the AMBIENT `path`, not a
  // platform-aware one, so the fixture must too — the sibling win32 case above
  // does the same. Building the set with `path.win32` instead passes on
  // Windows and finds nothing on Linux.
  const probeDir = path.join("/virtual", "fnm", "v24.15.0", "bin");
  const existing = new Set([
    path.join(probeDir, "node.exe"),
    path.join(probeDir, "npm.cmd"),
  ]);
  const seen: NodeJS.ProcessEnv[] = [];
  runnableNodeToolchainDirs([probeDir], {
    platform: "win32",
    exists: (file) => existing.has(file),
    env: { NODE_ENV: "test", Path: "C:\\stale", USERPROFILE: "C:\\u" },
    probe: (_command, _args, options) => seen.push(options.env),
  });
  assert.ok(seen.length > 0, "the toolchain was probed");
  for (const env of seen) {
    const keys = Object.keys(env).filter((key) => key.toUpperCase() === "PATH");
    assert.deepEqual(keys, ["Path"], "exactly one search-path key reaches the probe");
    assert.equal(
      env.Path,
      [probeDir, "C:\\stale"].join(path.delimiter),
      "the directory under test leads, ahead of the inherited value it must outrank",
    );
  }
}

{
  const secretDir = path.join("/virtual", "nvm", "v24.16.0", "bin");
  const existing = new Set([path.join(secretDir, "node"), path.join(secretDir, "npm")]);
  const originalSecretEnv = {
    COVEN_CAVE_AUTH_TOKEN: process.env.COVEN_CAVE_AUTH_TOKEN,
    __NEXT_PRIVATE_ORIGIN: process.env.__NEXT_PRIVATE_ORIGIN,
    GITHUB_PAT: process.env.GITHUB_PAT,
  };
  process.env.COVEN_CAVE_AUTH_TOKEN = "sidecar-auth-secret";
  process.env.__NEXT_PRIVATE_ORIGIN = "http://sidecar.internal";
  process.env.GITHUB_PAT = "ghp_forbidden_secret";
  try {
    const probeEnvs: Array<NodeJS.ProcessEnv | undefined> = [];
    const runnable = runnableNodeToolchainDirs([secretDir], {
      platform: "linux",
      exists: (file) => existing.has(file),
      probe: (_command, _args, options) => probeEnvs.push(options.env),
    });
    assert.deepEqual(runnable, [secretDir], "a healthy toolchain still survives");
    assert.equal(probeEnvs.length, 2, "both node and npm probes receive explicit env");
    for (const env of probeEnvs) {
      assert.ok(env, "probe env is provided instead of inheriting process.env");
      assert.equal(env.COVEN_CAVE_AUTH_TOKEN, undefined, "node/npm probes do not receive sidecar auth tokens");
      assert.equal(env.__NEXT_PRIVATE_ORIGIN, undefined, "node/npm probes do not receive Next private env");
      assert.equal(env.GITHUB_PAT, undefined, "node/npm probes do not receive forbidden GitHub token keys");
      assert.match(env.PATH ?? "", new RegExp(`^${escapeRegExp(secretDir)}`), "probe PATH still prioritizes the candidate directory");
    }
  } finally {
    for (const [key, value] of Object.entries(originalSecretEnv)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

{
  const discoveryDir = path.join("/virtual", "nvm", "v24.17.0", "bin");
  const existing = new Set([
    path.join(discoveryDir, "node"),
    path.join(discoveryDir, "npm"),
  ]);
  const originalVaultSentinel = process.env.COVEN_TEST_VAULT_SENTINEL;
  const originalSidecarSentinel = process.env.COVEN_CAVE_TEST_DISCOVERY_SENTINEL;
  process.env.COVEN_TEST_VAULT_SENTINEL = "vault-secret";
  process.env.COVEN_CAVE_TEST_DISCOVERY_SENTINEL = "sidecar-secret";
  try {
    const explicitDiscoveryEnv: NodeJS.ProcessEnv = {
      NODE_ENV: "test",
      PATH: "/credential-free/discovery-path",
      UNRELATED_DISCOVERY_VALUE: "keep",
    };
    const probeEnvs: NodeJS.ProcessEnv[] = [];
    const runnable = runnableNodeToolchainDirs([discoveryDir], {
      platform: "linux",
      exists: (file) => existing.has(file),
      env: explicitDiscoveryEnv,
      deadline: 2_000,
      now: () => 1_000,
      probe: (_command, _args, options) => {
        assert.ok(options.env, "each discovery probe receives an explicit env");
        probeEnvs.push(options.env);
      },
    });
    assert.deepEqual(runnable, [discoveryDir]);
    assert.equal(probeEnvs.length, 2, "both Node and npm receive the discovery env");
    for (const env of probeEnvs) {
      assert.equal(
        env.COVEN_TEST_VAULT_SENTINEL,
        undefined,
        "an explicit vault-free env never falls back to secretful process.env",
      );
      assert.equal(
        env.COVEN_CAVE_TEST_DISCOVERY_SENTINEL,
        undefined,
        "sidecar credentials remain absent during toolchain discovery",
      );
      assert.equal(env.UNRELATED_DISCOVERY_VALUE, "keep");
      assert.equal(
        env.PATH?.split(path.delimiter)[0],
        discoveryDir,
        "the candidate toolchain remains first on discovery PATH",
      );
    }
  } finally {
    if (originalVaultSentinel === undefined) delete process.env.COVEN_TEST_VAULT_SENTINEL;
    else process.env.COVEN_TEST_VAULT_SENTINEL = originalVaultSentinel;
    if (originalSidecarSentinel === undefined) {
      delete process.env.COVEN_CAVE_TEST_DISCOVERY_SENTINEL;
    } else {
      process.env.COVEN_CAVE_TEST_DISCOVERY_SENTINEL = originalSidecarSentinel;
    }
  }
}

{
  const expiredDir = path.join("/virtual", "nvm", "v24.18.0", "bin");
  const existing = new Set([
    path.join(expiredDir, "node"),
    path.join(expiredDir, "npm"),
  ]);
  const probes: string[] = [];
  const runnable = runnableNodeToolchainDirs([expiredDir], {
    platform: "linux",
    exists: (file) => existing.has(file),
    env: { NODE_ENV: "test", PATH: "/discovery" },
    deadline: 5_000,
    now: () => 5_000,
    probe: (command) => probes.push(command),
  });
  assert.deepEqual(runnable, [], "an expired discovery budget cannot admit a toolchain");
  assert.deepEqual(probes, [], "an expired discovery budget starts no helper");
}

{
  const interruptedDir = path.join("/virtual", "nvm", "v24.19.0", "bin");
  const existing = new Set([
    path.join(interruptedDir, "node"),
    path.join(interruptedDir, "npm"),
  ]);
  let clock = 7_000;
  const probes: string[] = [];
  const runnable = runnableNodeToolchainDirs([interruptedDir], {
    platform: "linux",
    exists: (file) => existing.has(file),
    env: { NODE_ENV: "test", PATH: "/discovery" },
    deadline: 7_100,
    now: () => clock,
    probe: (command) => {
      probes.push(command);
      clock = 7_100;
    },
  });
  assert.deepEqual(
    runnable,
    [],
    "a directory is not admitted when Node consumes the remaining discovery budget",
  );
  assert.deepEqual(
    probes,
    [path.join(interruptedDir, "node")],
    "remaining time is re-checked before starting npm",
  );
}

{
  const expiredAfterNpmDir = path.join("/virtual", "nvm", "v24.20.0", "bin");
  const existing = new Set([
    path.join(expiredAfterNpmDir, "node"),
    path.join(expiredAfterNpmDir, "npm"),
  ]);
  let clock = 8_000;
  const runnable = runnableNodeToolchainDirs([expiredAfterNpmDir], {
    platform: "linux",
    exists: (file) => existing.has(file),
    env: { NODE_ENV: "test", PATH: "/discovery" },
    deadline: 8_100,
    now: () => clock,
    probe: (command) => {
      if (command === path.join(expiredAfterNpmDir, "npm")) clock = 8_100;
    },
  });
  assert.deepEqual(
    runnable,
    [],
    "a directory is not admitted when npm consumes the remaining discovery budget",
  );
}

// NVM/FNM candidates share one memoized health check (#5621) that still runs
// with the bounded discovery context, and never keeps a deadline-cut answer.
assert.match(
  source,
  /function healthyToolchainDirs\([^)]*\)[\s\S]*?runnableNodeToolchainDirs\(directories, \{[\s\S]*?env: discovery\.env[\s\S]*?deadline: discovery\.deadline/,
  "toolchain candidates are health-checked with the bounded discovery context before Cave prepends them",
);
assert.match(source, /if \(discovery\.deadline !== undefined\) return null;/, "a deadline-bounded health check is never memoized");
assert.match(
  source,
  /function nodeNvmBinDirs\([^)]*\)[^{]*\{\s*return healthyToolchainDirs\(versionManagerBinDirs\(NVM_ROOT/,
  "NVM candidates go through the health check",
);
assert.match(
  source,
  /function fnmBinDirs\([^)]*\)[^{]*\{\s*return healthyToolchainDirs\(versionManagerBinDirs\(FNM_ROOT/,
  "FNM candidates go through the health check",
);
assert.match(
  source,
  /export function refreshCovenBin\(\)[\s\S]*?cachedBin = null;[\s\S]*?invalidatePathCaches\(\);[\s\S]*?return covenBin\(\)/,
  "CLI updates clear executable and PATH caches before daemon recovery",
);

assert.deepEqual(
  covenLaunchCommandForBinary("/usr/local/bin/coven", "darwin"),
  { command: "/usr/local/bin/coven", fixedArgs: [] },
  "non-Windows platforms launch the resolved coven binary directly",
);

const npmShimDir = await mkdtemp(path.join(os.tmpdir(), "coven-npm-shim-"));
const npmShimScript = path.join(npmShimDir, "node_modules", "@opencoven", "cli", "bin", "coven.js");
await mkdir(path.dirname(npmShimScript), { recursive: true });
await writeFile(npmShimScript, "console.log('coven');\n");
await writeFile(path.join(npmShimDir, "node.exe"), "local node runtime probe");
const npmShim = path.join(npmShimDir, "coven.cmd");
await writeFile(
  npmShim,
  [
    "@ECHO off",
    "SETLOCAL",
    "CALL :find_dp0",
    'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@opencoven\\cli\\bin\\coven.js" %*',
    "",
  ].join("\r\n"),
);

assert.deepEqual(
  covenLaunchCommandForBinary(npmShim, "win32"),
  { command: process.execPath, fixedArgs: [await realpath(npmShimScript)] },
  "Windows npm .cmd shims launch through node plus the shim target script",
);

const nativeShimTarget = path.join(
  npmShimDir,
  "node_modules",
  "opencode-ai",
  "bin",
  "opencode.exe",
);
await mkdir(path.dirname(nativeShimTarget), { recursive: true });
await writeFile(nativeShimTarget, "native executable fixture");
const nativeShim = path.join(npmShimDir, "opencode.cmd");
await writeFile(
  nativeShim,
  '"%dp0%\\node_modules\\opencode-ai\\bin\\opencode.exe" %*\r\n',
);
assert.deepEqual(
  covenLaunchCommandForBinary(nativeShim, "win32"),
  { command: await realpath(nativeShimTarget), fixedArgs: [] },
  "Windows npm shims that target native executables bypass cmd.exe and preserve argv",
);

const covenCodeShimDir = await mkdtemp(path.join(os.tmpdir(), "coven-code-npm-shim-"));
const covenCodeShimScript = path.join(covenCodeShimDir, "node_modules", "@opencoven", "coven-code", "bin", "coven-code");
await mkdir(path.dirname(covenCodeShimScript), { recursive: true });
await writeFile(covenCodeShimScript, "console.log('coven-code');\n");
const covenCodeShim = path.join(covenCodeShimDir, "coven-code.cmd");
await writeFile(
  covenCodeShim,
  [
    "@ECHO off",
    "SETLOCAL",
    "CALL :find_dp0",
    'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@opencoven\\coven-code\\bin\\coven-code" %*',
    "",
  ].join("\r\n"),
);

assert.deepEqual(
  covenLaunchCommandForBinary(covenCodeShim, "win32"),
  { command: process.execPath, fixedArgs: [await realpath(covenCodeShimScript)] },
  "Windows npm .cmd shims can target extensionless package bin scripts like coven-code",
);

const covenCodeBat = path.join(covenCodeShimDir, "coven-code.bat");
await writeFile(
  covenCodeBat,
  '"%~dp0\\node_modules\\@opencoven\\coven-code\\bin\\coven-code" %*\r\n',
);
assert.deepEqual(
  covenLaunchCommandForBinary(covenCodeBat, "win32"),
  { command: process.execPath, fixedArgs: [await realpath(covenCodeShimScript)] },
  "Windows .bat shims and the %~dp0 batch form resolve the same extensionless target",
);

assert.deepEqual(
  covenLaunchCommandForBinary("C:\\tools\\coven.exe", "win32"),
  { command: "C:\\tools\\coven.exe", fixedArgs: [] },
  "Windows native executables remain direct launch commands",
);

const unresolvedShimDir = await mkdtemp(path.join(os.tmpdir(), "coven-unresolved-shim-"));
// A real CLI script alongside an unparseable shim must not become a fallback:
// doing that is how a coven-code probe used to report Coven CLI's version.
const wrongPackageScript = path.join(unresolvedShimDir, "node_modules", "@opencoven", "cli", "bin", "coven.js");
await mkdir(path.dirname(wrongPackageScript), { recursive: true });
await writeFile(wrongPackageScript, "console.log('wrong package');\n");
const unresolvedShim = path.join(unresolvedShimDir, "coven-code.cmd");
await writeFile(unresolvedShim, "@ECHO off\r\nREM unknown shim shape\r\n");

assert.deepEqual(
  covenLaunchCommandForBinary(unresolvedShim, "win32"),
  { command: unresolvedShim, fixedArgs: [], unresolvedWindowsShim: true },
  "unparseable Windows shims report an unknown target instead of falling back to another package",
);

const missingShim = path.join(unresolvedShimDir, "missing.cmd");
assert.deepEqual(
  covenLaunchCommandForBinary(missingShim, "win32"),
  { command: missingShim, fixedArgs: [], unresolvedWindowsShim: true },
  "missing Windows shims retain their path but have an explicit unknown target",
);

// Windows has no $SHELL, so the login-shell PATH probe always failed there
// and refreshCovenSpawnEnv() could never see PATH entries added after launch
// (e.g. npm's global dir right after the onboarding installer runs). The
// registry is where those entries actually land.
assert.match(
  source,
  /process\.platform === "win32"\s*\?\s*windowsRegistryPath\(discovery\)\s*:\s*loginShellPath\(discovery\)/,
  "Windows spawn PATH comes from the registry, not a POSIX login-shell probe",
);

assert.match(
  source,
  /HKLM\\\\SYSTEM\\\\CurrentControlSet\\\\Control\\\\Session Manager\\\\Environment[\s\S]*HKCU\\\\Environment/,
  "registry PATH merges the machine hive before the user hive, matching Windows' own order",
);

const regExpandOutput = [
  "",
  "HKEY_CURRENT_USER\\Environment",
  "    Path    REG_EXPAND_SZ    %USERPROFILE%\\go\\bin;C:\\Program Files\\Git\\cmd;%COVEN_UNSET%\\bin",
  "",
].join("\r\n");

assert.equal(
  windowsPathFromRegQuery(regExpandOutput, { NODE_ENV: "test", USERPROFILE: "C:\\Users\\annie" }),
  "C:\\Users\\annie\\go\\bin;C:\\Program Files\\Git\\cmd;%COVEN_UNSET%\\bin",
  "REG_EXPAND_SZ values expand %VAR% and leave unknown variables intact, like Windows does",
);

assert.equal(
  windowsPathFromRegQuery(regExpandOutput, { NODE_ENV: "test", UserProfile: "C:\\Users\\annie" }),
  "C:\\Users\\annie\\go\\bin;C:\\Program Files\\Git\\cmd;%COVEN_UNSET%\\bin",
  "%VAR% expansion is case-insensitive, like Windows env lookup",
);

assert.equal(
  windowsPathFromRegQuery(
    "HKEY_CURRENT_USER\\Environment\r\n    PATH    REG_SZ    %USERPROFILE%\\bin;C:\\tools\r\n",
    { NODE_ENV: "test", USERPROFILE: "C:\\Users\\annie" },
  ),
  "%USERPROFILE%\\bin;C:\\tools",
  "REG_SZ values are returned verbatim (Windows does not expand them either)",
);

assert.equal(
  windowsPathFromRegQuery(
    "ERROR: The system was unable to find the specified registry key or value.",
  ),
  null,
  "missing Path value yields null so the other hive still contributes",
);

// `where` lists npm's extensionless POSIX launcher before the .cmd shim, and
// a bare Windows spawn can only execute .exe/.com — so the picker must
// prefer real launchers or spawn("coven") ENOENTs with the CLI on PATH.
assert.equal(
  pickWindowsLauncher(["C:\\node\\coven", "C:\\node\\coven.cmd", "C:\\shims\\coven.exe"]),
  "C:\\node\\coven.cmd",
  "the first spawnable launcher preserves PATH precedence over a later .exe",
);

assert.equal(
  pickWindowsLauncher(["C:\\node\\coven", "C:\\node\\coven.cmd"]),
  "C:\\node\\coven.cmd",
  "npm's .cmd shim wins over the unspawnable extensionless launcher",
);

assert.equal(
  pickWindowsLauncher(["C:\\node\\coven.CMD"]),
  "C:\\node\\coven.CMD",
  "extension matching is case-insensitive",
);

assert.equal(
  pickWindowsLauncher(["", "  ", "C:\\node\\coven", ""]),
  "C:\\node\\coven",
  "falls back to the first non-blank entry when nothing spawnable exists",
);

assert.equal(pickWindowsLauncher([]), null, "empty `where` output yields null");

assert.doesNotMatch(
  source,
  /execFileSync\("where(?:\.exe)?", \["coven"\]/,
  "Coven resolution never delegates to where.exe, whose search includes cwd",
);
assert.doesNotMatch(
  source,
  /execFileSync\("reg(?:\.exe)?"/,
  "Windows PATH refresh never runs a cwd-searchable registry utility",
);
assert.match(
  source,
  /path\.join\([^\n]*systemRoot, "System32", "reg\.exe"\)/,
  "Windows PATH refresh pins reg.exe to the verified system directory",
);
assert.match(
  source,
  /process\.platform === "win32"\) throw new Error\(COVEN_WINDOWS_NOT_FOUND_DIAGNOSTIC\)/,
  "a missing Windows Coven CLI fails closed instead of returning a bare executable name",
);

// An explicit override that fails verification must not vanish: resolution
// falls through to the managed copy, and without a line naming the reason the
// only way to discover that is to read the resolver.
assert.match(
  source,
  /console\.warn\([\s\S]{0,200}ignoring COVEN_BIN/,
  "an unusable COVEN_BIN is reported instead of silently falling through to discovery",
);
assert.equal(
  covenOverrideRejection("coven.exe", "linux"),
  "it is not an absolute path",
  "a relative override is named as such - Windows would resolve it against the child cwd",
);
assert.equal(
  covenOverrideRejection("\\\\remote-host\\share\\coven.exe", "win32"),
  "it is not on a local drive",
);
assert.equal(
  covenOverrideRejection(
    String.raw`\\?\GLOBALROOT\Device\Mup\remote-host\share\coven.exe`,
    "win32",
  ),
  "it is not on a local drive",
  "the operator hears about a device-namespace share, not only the obvious spelling",
);
// The canonical re-check has its own sentence, and it is the one branch of
// `covenOverrideRejection` no assertion reached: reverting it to the old UNC
// wording left every test in this file and `coven-daemon.test.ts` passing.
// Reproducing it behaviourally needs a reparse point aimed at a real share, so
// the shape is pinned here instead — the branch and its wording together.
assert.match(
  source,
  /isWindowsRemoteExecutablePath\(canonical\)\) \{\s*return "it resolves off this machine";/,
  "a COVEN_BIN whose reparse target leaves the machine says so, and is not described as UNC",
);
assert.equal(
  covenOverrideRejection(path.join(os.tmpdir(), "cave-coven-override-absent")),
  "it does not exist",
);
assert.equal(
  covenOverrideRejection(await realpath(os.tmpdir())),
  "it is not a file",
);

if (process.platform === "win32") {
  const directory = await mkdtemp(path.join(os.tmpdir(), "cave-coven-cwd-plant-"));
  const verifiedDirectory = await mkdtemp(path.join(os.tmpdir(), "cave-coven-path-"));
  const junctionDirectory = `${verifiedDirectory}-junction`;
  try {
    await copyFile(process.execPath, path.join(directory, "coven.exe"));
    await copyFile(process.execPath, path.join(verifiedDirectory, "coven.exe"));
    assert.equal(
      covenBinaryFromEnvironment({ NODE_ENV: "test", Path: ".", COVEN_BIN: "coven.exe" }),
      null,
      "an explicit relative override and relative PATH never consult the process cwd",
    );
    assert.equal(
      covenBinaryFromEnvironment({ NODE_ENV: "test", Path: verifiedDirectory }),
      path.join(verifiedDirectory, "coven.exe"),
      "an existing launcher in an explicit absolute PATH directory is eligible",
    );
    assert.equal(
      covenBinaryFromEnvironment({ NODE_ENV: "test", Path: "\\\\remote-host\\share" }),
      null,
      "remote UNC search roots cannot supply Cave's owner-local Coven CLI",
    );
    assert.equal(
      covenBinaryFromEnvironment({ NODE_ENV: "test", COVEN_BIN: "\\\\remote-host\\share\\coven.exe" }),
      null,
      "a remote UNC override cannot supply Cave's owner-local Coven CLI",
    );
    await symlink(verifiedDirectory, junctionDirectory, "junction");
    assert.equal(
      covenBinaryFromEnvironment({ NODE_ENV: "test", Path: junctionDirectory })?.toLowerCase(),
      (await realpath(path.join(verifiedDirectory, "coven.exe"))).toLowerCase(),
      "a local reparse path is resolved to its canonical executable before launch",
    );
    const env = { ...process.env };
    for (const key of Object.keys(env)) {
      if (key.toUpperCase() === "PATH" || key === "COVEN_BIN") delete env[key];
    }
    Object.assign(env, {
      Path: ".",
      COVEN_BIN: "coven.exe",
      HOME: directory,
      USERPROFILE: directory,
      APPDATA: path.join(directory, "appdata"),
      LOCALAPPDATA: path.join(directory, "localappdata"),
    });
    const moduleHref = new URL(`./coven-bin.ts?cwd-plant=${Date.now()}`, import.meta.url).href;
    const probe = spawnSync(
      process.execPath,
      [
        "--experimental-strip-types",
        "--input-type=module",
        "-e",
        `import { covenBin } from ${JSON.stringify(moduleHref)}; try { console.log(covenBin()); } catch (error) { console.error(error.message); }`,
      ],
      { cwd: directory, env, encoding: "utf8", windowsHide: true, shell: false },
    );
    assert.equal(probe.status, 0, probe.stderr || probe.error?.message);
    const selected = probe.stdout.trim();
    assert.ok(
      selected || /Coven CLI was not found/i.test(probe.stderr),
      "discovery either selects a verified system/user installation or fails closed",
    );
    assert.notEqual(
      selected.toLowerCase(),
      path.join(directory, "coven.exe").toLowerCase(),
      "neither Windows cwd search nor a relative override can select cwd-planted coven.exe",
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
    await rm(junctionDirectory, { recursive: true, force: true });
    await rm(verifiedDirectory, { recursive: true, force: true });
  }
}

// `withSearchPath` — the search path must land under the key the host uses.
//
// `{ ...env, PATH: value }` is a no-op on any Windows process that inherited
// the variable spelled `Path` (PowerShell, cmd, Explorer, the Tauri shell): it
// adds a SECOND key while the original stays ahead of it in insertion order,
// and every case-insensitive reader here takes the first match. The effect was
// that `covenBin()` silently discarded Cave's priority-ordered search path and
// fell back to raw PATH order, where `~/.cargo/bin` typically sorts first — so
// the maintenance gate refused a stale `cargo install` copy while a supported
// npm install sat further along the same PATH (cave-6bb4m).
{
  const collapsed = withSearchPath({ NODE_ENV: "test", Path: "C:\\stale", USERPROFILE: "C:\\u" }, "C:\\fresh", "win32");
  assert.deepEqual(
    Object.keys(collapsed).filter((key) => key.toUpperCase() === "PATH"),
    ["Path"],
    "Windows ends with exactly ONE search-path key, keeping the casing the host supplied",
  );
  assert.equal(collapsed.Path, "C:\\fresh", "and that key holds the replacement, not the original");
  assert.equal(collapsed.USERPROFILE, "C:\\u", "unrelated variables survive the copy");
  // The property that actually matters: a case-insensitive reader takes the
  // FIRST matching key, so the first match must be the replacement. A plain
  // object is not case-folding the way `process.env` is, which is precisely
  // why adding a second key was inert.
  const firstMatch = (env: NodeJS.ProcessEnv) =>
    Object.entries(env).find(([key]) => key.toUpperCase() === "PATH")?.[1];
  assert.equal(firstMatch(collapsed), "C:\\fresh");

  // An environment that already carries both spellings (Node merges nothing)
  // must not keep the loser around for a later reader to pick up.
  const deduped = withSearchPath({ NODE_ENV: "test", Path: "C:\\a", PATH: "C:\\b" }, "C:\\fresh", "win32");
  assert.deepEqual(Object.keys(deduped).filter((key) => key.toUpperCase() === "PATH"), ["Path"]);
  assert.equal(deduped.Path, "C:\\fresh");
  assert.equal(firstMatch(deduped), "C:\\fresh");
  assert.equal(
    withSearchPath({ NODE_ENV: "test", HOME: "/h" }, "/fresh", "win32").PATH,
    "/fresh",
    "an environment with no search path at all gets the canonical spelling",
  );

  // Every environment Cave hands a child goes through the same rule, so the
  // child cannot inherit two search paths and pick the stale one. Measured on
  // the live process env, which is where the duplicate actually appeared.
  for (const [label, env] of [
    ["covenSpawnEnv", covenSpawnEnv()],
    ["caveToolSpawnEnv", caveToolSpawnEnv()],
  ] as const) {
    assert.equal(
      Object.keys(env).filter((key) => key.toUpperCase() === "PATH").length,
      1,
      `${label} hands the child exactly one search-path variable`,
    );
  }

  // POSIX is deliberately untouched: there `Path` and `PATH` are two different
  // variables, so collapsing them would invent a change the platform never had.
  assert.deepEqual(
    withSearchPath({ NODE_ENV: "test", PATH: "/stale", HOME: "/h" }, "/fresh", "linux"),
    { NODE_ENV: "test", PATH: "/fresh", HOME: "/h" },
  );
  assert.deepEqual(
    withSearchPath({ NODE_ENV: "test", Path: "/unrelated" }, "/fresh", "linux"),
    { NODE_ENV: "test", Path: "/unrelated", PATH: "/fresh" },
    "a POSIX variable that merely looks like PATH is left exactly as it was",
  );
}

// The behaviour the helper exists for, proved through the real `covenBin()` in
// a child process: an environment spelled `Path` must still honour Cave's
// candidate priority, so an npm-global install outranks a stale `~/.cargo/bin`
// copy that sits FIRST in that raw search path. Before the fix this selected
// `.cargo`, and the maintenance gate reported `coven-version-unsupported`
// naming nothing (cave-6bb4m).
//
// CI runs Linux and cannot exercise this: the whole defect is the Windows
// spelling of one environment variable.
if (process.platform === "win32") {
  const fakeHome = await mkdtemp(path.join(os.tmpdir(), "cave-coven-path-casing-"));
  try {
    const cargoBin = path.join(fakeHome, ".cargo", "bin");
    const npmGlobal = path.join(fakeHome, "appdata", "npm");
    await mkdir(cargoBin, { recursive: true });
    await mkdir(npmGlobal, { recursive: true });
    // Resolution only stats these; nothing is executed to choose between them.
    await writeFile(path.join(cargoBin, "coven.exe"), "stale");
    await writeFile(path.join(npmGlobal, "coven.cmd"), "@echo supported");

    const baseEnv: NodeJS.ProcessEnv = { ...process.env };
    for (const key of Object.keys(baseEnv)) {
      if (key.toUpperCase() === "PATH" || key === "COVEN_BIN") delete baseEnv[key];
    }
    const moduleHref = new URL(`./coven-bin.ts?path-casing=${Date.now()}`, import.meta.url).href;
    // The child also reports how many search-path keys the env it hands a
    // coven child carries. Asserting that from the parent process cannot see
    // the defect: this test suite is usually run from a shell that exports the
    // name as `PATH`, where the duplicate never forms.
    const script = [
      `import { covenBin, covenSpawnEnv, caveToolSpawnEnv } from ${JSON.stringify(moduleHref)};`,
      `const count = (env) => Object.keys(env).filter((k) => k.toUpperCase() === "PATH").length;`,
      `try { console.log(JSON.stringify({ bin: covenBin(), spawn: count(covenSpawnEnv()), tool: count(caveToolSpawnEnv()) })); }`,
      `catch (error) { console.error(error.message); }`,
    ].join(" ");
    const resolveUnder = (pathKey: string, extra: Record<string, string> = {}, searchPath?: string) => {
      const probe = spawnSync(
        process.execPath,
        ["--experimental-strip-types", "--input-type=module", "-e", script],
        {
          cwd: fakeHome,
          encoding: "utf8",
          windowsHide: true,
          shell: false,
          env: {
            ...baseEnv,
            [pathKey]: searchPath ?? [cargoBin, npmGlobal].join(path.delimiter),
            HOME: fakeHome,
            USERPROFILE: fakeHome,
            APPDATA: path.join(fakeHome, "appdata"),
            // Keep the machine's real managed toolchain out of the candidate
            // list so this measures ordering, not the host's install.
            LOCALAPPDATA: path.join(fakeHome, "localappdata"),
            ...extra,
          },
        },
      );
      assert.equal(probe.status, 0, probe.stderr || probe.error?.message);
      const reported = probe.stdout.trim() ? JSON.parse(probe.stdout.trim()) : {};
      return {
        stdout: String(reported.bin ?? "").toLowerCase(),
        spawnPathKeys: reported.spawn,
        toolPathKeys: reported.tool,
        stderr: probe.stderr,
      };
    };

    const expected = path.join(npmGlobal, "coven.cmd").toLowerCase();
    const underNativeCasing = resolveUnder("Path");
    assert.equal(
      underNativeCasing.stdout,
      expected,
      "a Windows-spelled `Path` still gets Cave's priority order, not raw PATH order",
    );
    assert.equal(
      underNativeCasing.spawnPathKeys,
      1,
      "and the env handed to a coven child carries ONE search path, not a stale twin",
    );
    assert.equal(underNativeCasing.toolPathKeys, 1, "same for the project-tooling env");
    assert.equal(
      resolveUnder("PATH").stdout,
      expected,
      "and the uppercase spelling, which always worked, is unchanged",
    );

    // The refusals this resolver exists for must be untouched by the above.
    // Each is exercised through the SAME real `covenBin()` under the `Path`
    // spelling, which is the path the fix newly makes reachable — a fix that
    // widened what discovery accepts would show up right here.
    //
    // The relative entry has to be measured from a cwd that really does hold a
    // planted launcher, or `resolve(".")` lands on the repository root, finds
    // nothing, and the assertion passes for the wrong reason.
    const planted = await mkdtemp(path.join(os.tmpdir(), "cave-coven-relative-"));
    const previousCwd = process.cwd();
    try {
      await mkdir(path.join(planted, "tools"), { recursive: true });
      await writeFile(path.join(planted, "coven.exe"), "planted");
      await writeFile(path.join(planted, "tools", "coven.exe"), "planted");
      process.chdir(planted);
      for (const relative of [".", "tools", ".\\tools", "..\\" + path.basename(planted)]) {
        assert.equal(
          covenBinaryFromEnvironment({ NODE_ENV: "test", Path: relative }, "win32"),
          null,
          `a relative search-path entry (${relative}) never supplies coven, even holding one`,
        );
      }
      assert.equal(
        covenBinaryFromEnvironment({ NODE_ENV: "test", Path: [".", planted].join(path.delimiter) }, "win32"),
        path.join(planted, "coven.exe"),
        "the absolute twin of that same directory IS eligible - only the spelling is refused",
      );
    } finally {
      process.chdir(previousCwd);
      await rm(planted, { recursive: true, force: true });
    }

    assert.equal(
      resolveUnder("Path", {}, ["\\\\remote-host\\share", npmGlobal].join(path.delimiter)).stdout,
      expected,
      "a remote search root is still refused rather than sourcing coven off another machine",
    );
    const missingOverride = path.join(fakeHome, "no-such-coven.exe");
    const rejected = resolveUnder("Path", { COVEN_BIN: missingOverride });
    assert.equal(
      rejected.stdout,
      expected,
      "a COVEN_BIN that does not exist falls through to discovery instead of being launched",
    );
    assert.match(
      rejected.stderr,
      /ignoring COVEN_BIN[\s\S]*does not exist/,
      "and the operator is told why the override was dropped",
    );
    assert.equal(
      resolveUnder("Path", { COVEN_BIN: "coven.exe" }).stdout,
      expected,
      "a relative COVEN_BIN never resolves against the child cwd",
    );
    assert.equal(
      resolveUnder("Path", { COVEN_BIN: "\\\\remote-host\\share\\coven.exe" }).stdout,
      expected,
      "a remote COVEN_BIN is refused",
    );
  } finally {
    await rm(fakeHome, { recursive: true, force: true });
  }
}

// Released Coven CLIs only auto-trust recipe-installed manifests inside
// COVEN_HOME/adapters (hermes); Cave-scaffolded copilot/opencode manifests
// there are ignored unless COVEN_HARNESS_ADAPTER_DIRS names the directory.
// Every coven spawn must therefore carry the env var.
const defaultAdapters = path.join(os.homedir(), ".coven", "adapters");
assert.equal(
  covenAdapterDirsEnvValue(undefined),
  defaultAdapters,
  "no user value → COVEN_HOME defaults to ~/.coven and adapters/ is named",
);
assert.equal(
  covenAdapterDirsEnvValue(undefined, path.join(os.tmpdir(), "coven-home")),
  path.join(os.tmpdir(), "coven-home", "adapters"),
  "an explicit COVEN_HOME override wins over ~/.coven",
);
assert.equal(
  covenAdapterDirsEnvValue("/opt/adapters"),
  ["/opt/adapters", defaultAdapters].join(path.delimiter),
  "a user-set value keeps priority; Cave's directory is appended",
);
assert.equal(
  covenAdapterDirsEnvValue(defaultAdapters),
  defaultAdapters,
  "already-listed directory is not duplicated (dup adapter ids error in the CLI)",
);
assert.match(
  source,
  /COVEN_HARNESS_ADAPTER_DIRS = covenAdapterDirsEnvValue\(/,
  "covenSpawnEnv wires the adapter dirs into every coven child process",
);

assert.match(
  source,
  /env\.NPM_CONFIG_LOGLEVEL = "error"/,
  "covenSpawnEnv quiets npm warn-level 'Unknown env config' noise in spawned installs",
);

// #5731: the server's own process mode must not ride into the daemon, the
// harnesses it starts, or the shells under them. A `pnpm build` from such a
// shell loaded the development React and failed (#5701) while CI, with
// NODE_ENV unset, stayed green. The PTY terminal has dropped these keys since
// #403; the shared spawn baseline must do the same.
{
  const scrubbed = scrubInheritedProcessModeEnv({
    NODE_ENV: "development",
    INIT_CWD: "/Users/witch/coven-cave",
    PNPM_SCRIPT_SRC_DIR: "/Users/witch/coven-cave",
    PATH: "/usr/bin",
    HOME: "/Users/witch",
    NODE_EXTRA_CA_CERTS: "/etc/ssl/ca.pem",
  });
  assert.deepEqual(
    scrubbed,
    { PATH: "/usr/bin", HOME: "/Users/witch", NODE_EXTRA_CA_CERTS: "/etc/ssl/ca.pem" },
    "scrubInheritedProcessModeEnv drops NODE_ENV and the pnpm lifecycle keys and nothing else",
  );
  assert.deepEqual(
    scrubInheritedProcessModeEnv({ NODE_ENV: "test", node_env: "development", Path: "C:\\w" }, "win32"),
    { Path: "C:\\w" },
    "Windows environments are case-insensitive, so a lower-case spelling is the same variable",
  );
  assert.deepEqual(
    scrubInheritedProcessModeEnv({ NODE_ENV: "test", node_env: "development" }, "linux"),
    { node_env: "development" },
    "on POSIX a variable that merely looks like NODE_ENV is a different variable and survives",
  );
}
assert.match(
  source,
  /scrubSidecarInternalEnv\(scrubLauncherClaudeSessionEnv\(scrubInheritedProcessModeEnv\(env\)\)\)/,
  "the shared spawn baseline drops the server's process mode and launcher session before the sidecar scrub",
);

// #6952: Cave started from a Claude Code terminal inherited that session's
// variables. Coven refuses scoped project access when it sees a CLAUDE_* name
// containing SETTINGS, so CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS refused
// every chat. The launcher session's own variables go; user configuration stays.
{
  const scrubbed = scrubLauncherClaudeSessionEnv({
    NODE_ENV: "test",
    CLAUDECODE: "1",
    CLAUDE_PID: "123",
    CLAUDE_EFFORT: "high",
    CLAUDE_CODE_ENTRYPOINT: "cli",
    CLAUDE_CODE_EXECPATH: "/opt/claude",
    CLAUDE_CODE_SESSION_ID: "s",
    CLAUDE_CODE_SESSION_KIND: "child",
    CLAUDE_CODE_SESSION_ATTENDED: "1",
    CLAUDE_CODE_CHILD_SESSION: "1",
    CLAUDE_CODE_CHILD_NOTES_DIR: "/tmp/notes",
    CLAUDE_CODE_MESSAGING_SOCKET: "/tmp/sock",
    CLAUDE_CODE_MESSAGING_TOKEN: "secret",
    CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS: "1",
    CLAUDE_CONFIG_DIR: "/Users/witch/.claude",
    CLAUDE_CODE_USE_BEDROCK: "1",
    ANTHROPIC_BASE_URL: "https://example.test",
    PATH: "/usr/bin",
  });
  assert.deepEqual(
    scrubbed,
    {
      NODE_ENV: "test",
      CLAUDE_CONFIG_DIR: "/Users/witch/.claude",
      CLAUDE_CODE_USE_BEDROCK: "1",
      ANTHROPIC_BASE_URL: "https://example.test",
      PATH: "/usr/bin",
    },
    "scrubLauncherClaudeSessionEnv drops the launching session's variables and keeps the user's Claude configuration",
  );
  assert.deepEqual(
    scrubLauncherClaudeSessionEnv({ NODE_ENV: "test", claudecode: "1", Path: "C:\\w" }, "win32"),
    { NODE_ENV: "test", Path: "C:\\w" },
    "Windows environments are case-insensitive",
  );

  const leaked = ["CLAUDECODE", "CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS", "CLAUDE_CODE_SESSION_KIND", "CLAUDE_CODE_MESSAGING_TOKEN"] as const;
  const previous = Object.fromEntries(leaked.map((key) => [key, process.env[key]]));
  for (const key of leaked) process.env[key] = "1";
  try {
    for (const [label, env] of [
      ["covenSpawnEnv", covenSpawnEnv()],
      ["caveToolSpawnEnv", caveToolSpawnEnv()],
      ["covenWrapperSpawnEnv", covenWrapperSpawnEnv()],
      ["harnessSpawnEnv", harnessSpawnEnv()],
    ] as const) {
      for (const key of leaked) {
        assert.equal(env[key], undefined, `${label} does not hand the child the launching session's ${key}`);
      }
    }
  } finally {
    for (const key of leaked) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}

// Measured on the live process env, the way the duplicate-PATH check above is:
// every environment Cave hands a child goes through the same baseline, so none
// of them may carry the server's mode whatever this test process was started with.
{
  const inherited = ["NODE_ENV", "INIT_CWD", "PNPM_SCRIPT_SRC_DIR"] as const;
  const previous = Object.fromEntries(inherited.map((key) => [key, process.env[key]]));
  Object.assign(process.env, { NODE_ENV: "development", INIT_CWD: "/from-pnpm", PNPM_SCRIPT_SRC_DIR: "/from-pnpm" });
  try {
    for (const [label, env] of [
      ["covenSpawnEnv", covenSpawnEnv()],
      ["caveToolSpawnEnv", caveToolSpawnEnv()],
      ["covenWrapperSpawnEnv", covenWrapperSpawnEnv()],
      ["harnessSpawnEnv", harnessSpawnEnv()],
    ] as const) {
      for (const key of inherited) {
        assert.equal(env[key], undefined, `${label} does not hand the child the server's ${key}`);
      }
    }
  } finally {
    for (const key of inherited) {
      if (previous[key] === undefined) delete process.env[key];
      else Object.assign(process.env, { [key]: previous[key] });
    }
  }
}

// server.ts cannot import src/ (the packaged sidecar runs it standalone), so
// the PTY terminal keeps its own copy of the list. Pin the two equal so a key
// added to one surface cannot silently leave the other one leaking.
{
  const serverSource = await readFile(new URL("./server/server-pty-manager.ts", import.meta.url), "utf8");
  const listed = (text: string, pattern: RegExp): string[] => {
    const body = text.match(pattern)?.[1];
    assert.ok(body !== undefined, `expected ${pattern} in source`);
    return [...body.matchAll(/"([^"]+)"/g)].map((match) => match[1]).sort();
  };
  assert.deepEqual(
    listed(serverSource, /const PTY_ENV_DROPPED = new Set\(\[([^\]]*)\]\)/),
    listed(childSpawnEnvSource, /const INHERITED_PROCESS_MODE_ENV_KEYS = \[([^\]]*)\]/),
    "server.ts PTY_ENV_DROPPED and child-spawn-env INHERITED_PROCESS_MODE_ENV_KEYS stay identical (#5731)",
  );
}

console.log("coven-bin.test.ts: ok");
