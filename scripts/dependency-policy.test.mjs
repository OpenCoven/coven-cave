import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { parse } from "yaml";

const packageJson = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
const workspaceConfig = parse(await readFile(new URL("../pnpm-workspace.yaml", import.meta.url), "utf8"));

const exactVersion = /^(?:\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?|workspace:\*)$/;
const depBlocks = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];

// Independently released Research: one reviewed URL with locked content integrity.
// Do not allow arbitrary URL, git, or local-path dependencies.
const researchPin = "https://github.com/OpenCoven/research/releases/download/v0.2.5/opencoven-research-0.2.5.tgz";
const researchIntegrity = "sha512-+DxYFwVeCKCqIDPK6irFwftdsjfIIFDc9jVhXhnxA/SupfxMz+A3bsruyZ4sqgwtLQWXXtZHdJS0NdGtEmG1Qg==";
assert.equal(packageJson.optionalDependencies?.["@opencoven/research"], researchPin);

// The selected SDK is not published. These two reviewed tarballs are immutable
// source-pinned exceptions, not general permission for file/git dependencies.
const sdkPins = {
  "@opencoven/sdk-core": ["opencoven-sdk-core-0.0.1.tgz", "5f41291d303cf25e5ff4a3c40d0169f025f7e218da8637fc905935524b5e4e2b"],
  "@opencoven/coven-client": ["opencoven-coven-client-0.0.1.tgz", "43ea917c8b9930b999373db63c07dd048a2ca1a5e3c1e4817389697821e305ec"],
};
const sdkProvenance = JSON.parse(await readFile(new URL("../vendor/opencoven-sdk/provenance.json", import.meta.url), "utf8"));
assert.equal(sdkProvenance.repository, "https://github.com/OpenCoven/sdk");
assert.equal(sdkProvenance.revision, "89685543a62008533237478c31ecce565798ddf6");
assert.equal(sdkProvenance.packages.length, 2);
for (const [name, [file, digest]] of Object.entries(sdkPins)) {
  const bytes = await readFile(new URL(`../vendor/opencoven-sdk/${file}`, import.meta.url));
  assert.equal(createHash("sha256").update(bytes).digest("hex"), digest, `${name} archive integrity`);
  const entry = sdkProvenance.packages.find(entry => entry.name === name);
  assert.deepEqual([entry?.file, entry?.sha256, entry?.bytes], [file, digest, bytes.length]);
  assert.equal(packageJson.dependencies[name], `file:vendor/opencoven-sdk/${file}`);
}
assert.equal(packageJson.pnpm.overrides["@opencoven/sdk-core"], packageJson.dependencies["@opencoven/sdk-core"]);

// Psyche publishes a read-only experimental observation kit for Cave. The
// archives are consumer inputs only: they do not add a runtime dependency,
// transport, authority path or sidecar component.
const psycheObservationPins = {
  "aarch64-apple-darwin": {
    artifactId: 16346483321,
    artifactName: "cave-observation-aarch64-apple-darwin-c2fed26d6fcfd6485e771a2c7ce30228b47de391",
    outerZipSha256: "ccd653b8d6606278a57489250dd7c55d3669bdffb2f6896f096c7fea903a4c52",
    archive: "cave-observation-aarch64-apple-darwin.tar.gz",
    archiveSha256: "9f3236e5e80644beb472d47805af7c99fea5faa194b81b170c16c63ba505af66",
    manifest: "manifest-aarch64-apple-darwin.json",
    manifestSha256: "3c6a7f3956c01793bb353ea2c50870308a7a9ff9fcc290e1d26e7473a74781e6",
  },
  "x86_64-unknown-linux-gnu": {
    artifactId: 16348140032,
    artifactName: "cave-observation-x86_64-unknown-linux-gnu-c2fed26d6fcfd6485e771a2c7ce30228b47de391",
    outerZipSha256: "4b99242daa86fa511dad3669e6b91f0b5edba987f5294ddcb5b4d27973e51d3d",
    archive: "cave-observation-x86_64-unknown-linux-gnu.tar.gz",
    archiveSha256: "3e970837f8102085ec05032a72090b6becde6ad4e099af842a8a752bea527b41",
    manifest: "manifest-x86_64-unknown-linux-gnu.json",
    manifestSha256: "c403dede32562c272dc55df8fd47eedfdb25508b0a1b7d1eaa92ce62e9b4ecd6",
  },
};
const psycheObservationRoot = new URL("../vendor/psyche-cave-observation/", import.meta.url);
const psycheObservationProvenance = JSON.parse(await readFile(new URL("provenance.json", psycheObservationRoot), "utf8"));
assert.equal(psycheObservationProvenance.format, "psyche.experimental.cave-observation.v1");
assert.equal(psycheObservationProvenance.repository, "https://github.com/OpenCoven/psyche");
assert.equal(psycheObservationProvenance.candidateRevision, "c2fed26d6fcfd6485e771a2c7ce30228b47de391");
assert.equal(psycheObservationProvenance.deliveredRevision, "40fc98dac3efbce6b446b1f2fbbf118d36904eaa");
assert.equal(psycheObservationProvenance.sourceTree, "341feb8ebf4f95b0eceef27e757a1315cb892bf3");
assert.equal(psycheObservationProvenance.workflowRun, 48431731167);
assert.equal(psycheObservationProvenance.artifacts.length, 2);
for (const [target, pin] of Object.entries(psycheObservationPins)) {
  const archiveBytes = await readFile(new URL(pin.archive, psycheObservationRoot));
  assert.equal(createHash("sha256").update(archiveBytes).digest("hex"), pin.archiveSha256, `${target} Psyche archive integrity`);
  const manifestBytes = await readFile(new URL(pin.manifest, psycheObservationRoot));
  assert.equal(createHash("sha256").update(manifestBytes).digest("hex"), pin.manifestSha256, `${target} Psyche manifest integrity`);
  const manifest = JSON.parse(manifestBytes);
  assert.deepEqual(
    [manifest.format, manifest.repository, manifest.source_commit, manifest.target],
    [psycheObservationProvenance.format, "OpenCoven/psyche", psycheObservationProvenance.candidateRevision, target],
  );
  const entry = psycheObservationProvenance.artifacts.find(entry => entry.target === target);
  assert.deepEqual(
    [entry?.artifactId, entry?.artifactName, entry?.outerZipSha256, entry?.archive, entry?.sha256, entry?.bytes, entry?.manifest, entry?.manifestSha256],
    [pin.artifactId, pin.artifactName, pin.outerZipSha256, pin.archive, pin.archiveSha256, archiveBytes.length, pin.manifest, pin.manifestSha256],
  );
}

// The UI updater vendors one versioned release asset. Match only that package, directory
// and filename, then verify the version and all archive bytes against the frozen lock.
const uiPin = packageJson.dependencies["@opencoven/ui"];
const uiMatch = /^file:vendor\/opencoven-ui\/opencoven-ui-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\.tgz$/.exec(uiPin);
assert.ok(uiMatch, "UI must pin one versioned archive under vendor/opencoven-ui");
const lockfile = parse(await readFile(new URL("../pnpm-lock.yaml", import.meta.url), "utf8"));
const uiEntry = lockfile.packages[`@opencoven/ui@${uiPin}`];
assert.equal(uiEntry?.version, uiMatch[1]);
assert.equal(uiEntry.resolution.tarball, uiPin);
assert.equal(lockfile.importers["."].dependencies["@opencoven/ui"].specifier, uiPin);
const uiBytes = await readFile(new URL(`../${uiPin.slice(5)}`, import.meta.url));
assert.equal(uiEntry.resolution.integrity, `sha512-${createHash("sha512").update(uiBytes).digest("base64")}`);

for (const blockName of depBlocks) {
  const block = packageJson[blockName] ?? {};
  for (const [name, version] of Object.entries(block)) {
    assert.equal(
      exactVersion.test(version) || (blockName === "dependencies" && name === "@opencoven/ui" && version === uiPin) || (blockName === "optionalDependencies" && name === "@opencoven/research" && version === researchPin) || (blockName === "dependencies" && Object.hasOwn(sdkPins, name) && version === `file:vendor/opencoven-sdk/${sdkPins[name][0]}`),
      true,
      `${blockName}.${name} must be pinned to an exact version, got ${version}`,
    );
  }
}

assert.match(
  packageJson.packageManager ?? "",
  /^pnpm@\d+\.\d+\.\d+$/,
  "packageManager must pin an exact pnpm version",
);

const [, pnpmVersion] = /^pnpm@(.+)$/.exec(packageJson.packageManager ?? "") ?? [];
assert.ok(pnpmVersion, "packageManager must use pnpm");
const [major, minor] = pnpmVersion.split(".").map(Number);
assert.ok(
  major > 10 || (major === 10 && minor >= 16),
  "packageManager must be pnpm >= 10.16.0 so minimumReleaseAge is enforced",
);

assert.equal(
  workspaceConfig.minimumReleaseAge,
  4320,
  "pnpm minimumReleaseAge must require packages to be at least 3 days old",
);

assert.equal(
  workspaceConfig.saveExact,
  true,
  "pnpm saveExact must keep future added dependencies pinned by default",
);

assert.equal(
  packageJson.dependencies?.["@hpke/core"],
  "1.9.0",
  "@hpke/core must be a pinned production dependency",
);
assert.equal(
  packageJson.dependencies?.["@hpke/dhkem-x25519"],
  "1.8.0",
  "@hpke/dhkem-x25519 must be a pinned production dependency",
);
assert.equal(
  Object.hasOwn(packageJson.devDependencies ?? {}, "@hpke/core"),
  false,
  "@hpke/core must not be a development dependency",
);
assert.equal(
  Object.hasOwn(packageJson.devDependencies ?? {}, "@hpke/dhkem-x25519"),
  false,
  "@hpke/dhkem-x25519 must not be a development dependency",
);
assert.equal(
  packageJson.pnpm?.overrides?.["@hpke/common"],
  "1.10.0",
  "@hpke/common must resolve to the audited pinned version",
);

// --- sharp version-skew guard (Windows sidecar) ------------------------------
// `next` hard-pins its own `sharp`; bumping our direct `sharp` dependency above
// that pin makes two sharp versions coexist in the lockfile. The sidecar's
// hoisted staging bundle then loads one version's `@img/sharp-<target>` native
// under the other version's JS → native/JS ABI mismatch → on win32 `format()`
// returns a table with no `heif`, so `sharp/dist/utility.cjs` throws at load and
// the avatar route 500s. macOS/Linux tolerate the mismatch, so ONLY the
// `Sidecar runtime (windows-latest)` CI leg catches it. This guard fails fast in
// the required Frontend-build check instead. Fix a divergence by aligning `sharp`
// to next's pin, or by adding `pnpm.overrides.sharp` so next's transitive copy is
// forced to the same version. (PR #2263 dug out this root cause.)
const lockPackages = lockfile.packages ?? lockfile.snapshots ?? {};
const researchLocked = Object.values(lockPackages).filter(entry => entry.resolution?.tarball === researchPin);
assert.equal(researchLocked.length, 1, "Research must have one published archive resolution");
assert.equal(researchLocked[0].resolution.integrity, researchIntegrity, "Research archive content must match the verified release");
assert.equal(lockfile.importers["."].optionalDependencies["@opencoven/research"].specifier, researchPin);

const splitLockKey = (key) => {
  const at = key.lastIndexOf("@");
  return { name: key.slice(0, at), version: key.slice(at + 1).replace(/\(.*\)$/, "") };
};

const sharpVersions = new Set();
const nativeVersions = new Map(); // `@img/sharp-<target>` → Set<version>
for (const key of Object.keys(lockPackages)) {
  const { name, version } = splitLockKey(key);
  if (name === "sharp") sharpVersions.add(version);
  // native ABI packages track sharp's version in lockstep; libvips packages do not.
  if (/^@img\/sharp-(?!libvips)/.test(name)) {
    if (!nativeVersions.has(name)) nativeVersions.set(name, new Set());
    nativeVersions.get(name).add(version);
  }
}

assert.ok(sharpVersions.size >= 1, "sharp must be present in pnpm-lock.yaml");
assert.equal(
  sharpVersions.size,
  1,
  `sharp must resolve to a SINGLE version in pnpm-lock.yaml, found ${[...sharpVersions].sort().join(", ")}. ` +
    "This is the version skew that breaks the Windows sidecar bundle: next pins its own sharp, so a direct " +
    "bump adds a second copy and the hoisted @img/sharp-<target> native mismatches sharp's JS (win32 drops " +
    "heif). Align sharp to next's pinned version, or add pnpm.overrides.sharp to force next's transitive copy.",
);

const [resolvedSharp] = [...sharpVersions];
assert.equal(
  packageJson.dependencies?.sharp,
  resolvedSharp,
  `package.json dependencies.sharp (${packageJson.dependencies?.sharp}) must equal the single resolved ` +
    `lockfile sharp version (${resolvedSharp})`,
);

for (const [name, versions] of nativeVersions) {
  assert.equal(
    versions.size,
    1,
    `${name} must resolve to a single version in pnpm-lock.yaml, found ${[...versions].sort().join(", ")} ` +
      "— a native/JS ABI skew that crashes the Windows sidecar. Reconcile sharp to one version (see above).",
  );
  assert.ok(
    versions.has(resolvedSharp),
    `${name} (${[...versions][0]}) must match the resolved sharp version (${resolvedSharp}); ` +
      "the sidecar bundle loads this native under sharp's JS.",
  );
}

// Security floors for the dependency families used by Cave (#6139, #6264). Check
// every resolved copy, not just direct dependencies or override declarations.
const securityFloors = {
  "vite": "8.1.7", // GHSA-698v-4r3x-3vcv, GHSA-p4f5-76q4-ffq7
  "dompurify": "3.4.17", // GHSA-6688-9rhm-gjv2, GHSA-p98j-92pf-mc4p, GHSA-c6gr-qvv4-5v3f, GHSA-cg2g-xh64-v4q7, GHSA-mrv2-3pqr-j5jr
  "next": "16.4.1", // GHSA-2464-fhr4-w9xw, GHSA-673q-mjm6-r5xr, GHSA-p3m5-59mp-jv5r
  "@vitest/mocker": "4.1.12", // GHSA-qxg6-89mg-rqv8, GHSA-xp26-3454-mjgp
  "katex": "0.18.2", // GHSA-238p-pmpm-9mq7
  "source-map-js": "1.2.2", // GHSA-68fv-2mgg-jv7q
  "@vue/server-renderer": "3.5.42", // GHSA-g2v6-rqmx-r4w6
  "prosemirror-view": "1.42.3", // GHSA-c8x8-7fp4-3x9w
  "brace-expansion": "5.0.12", // GHSA-q2hr-2g5m-vwhr
};
function atLeastStable(version, floor) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) return false;
  const actual = version.split(".").map(Number);
  const minimum = floor.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if (actual[i] !== minimum[i]) return actual[i] > minimum[i];
  }
  return true;
}
const vulnerable = Object.keys(lockPackages).map(splitLockKey)
  .filter(({ name, version }) => securityFloors[name] && !atLeastStable(version, securityFloors[name]));
const cargoLock = await readFile(new URL("../src-tauri/Cargo.lock", import.meta.url), "utf8");
for (const entry of cargoLock.split("[[package]]")) {
  if (!/^name = "rustls"$/m.test(entry)) continue;
  const version = /^version = "([^"]+)"$/m.exec(entry)?.[1];
  if (!atLeastStable(version ?? "", "0.23.45")) vulnerable.push({ name: "rustls", version });
}
assert.deepEqual(vulnerable, [], "Resolved dependency graph must exclude the vulnerable versions from #6139 and #6264");

// KaTeX's security release crosses the consumers' 0.x ranges. Exercise the
// actual copies loaded by both consumers, including the advisory's trust gadget.
const require = createRequire(import.meta.url);
for (const consumer of ["mermaid", "@milkdown/crepe"]) {
  const katex = createRequire(require.resolve(consumer))("katex");
  assert.match(katex.renderToString("c = \\pm\\sqrt{a^2 + b^2}", { throwOnError: true }), /katex-mathml/);
  const inheritedTrust = Object.create({ trust: true });
  const output = katex.renderToString("\\href{javascript:alert(1)}{click}", inheritedTrust);
  assert.doesNotMatch(output, /href=["']javascript:/i, `${consumer} must not inherit trusted rendering`);
}

// #6576: native builds must never come from the pnpm store. CI shares one
// store cache across Ubuntu images, and a node-pty compiled on ubuntu-26.04
// (glibc 2.42) cannot load on the ubuntu-24.04 release runtime. The setting
// lives in .npmrc because the sidecar's staging install copies only that file.
const npmrcSettings = (await readFile(new URL("../.npmrc", import.meta.url), "utf8"))
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith("#") && !line.startsWith(";"));
assert.ok(
  npmrcSettings.includes("side-effects-cache=false"),
  ".npmrc must disable pnpm's side-effects cache so each install builds native modules on its own host (#6576)",
);
assert.equal(
  npmrcSettings.filter((line) => /^side-effects-cache(?:-readonly)?\s*=/.test(line)).length,
  1,
  ".npmrc must set the side-effects cache exactly once, and not re-enable it read-only",
);
assert.ok(
  !Object.hasOwn(workspaceConfig ?? {}, "sideEffectsCache") && !Object.hasOwn(workspaceConfig ?? {}, "sideEffectsCacheReadonly"),
  "pnpm-workspace.yaml must not override the .npmrc side-effects-cache setting (#6576)",
);
const sidecarBundleScript = await readFile(new URL("./sidecar-bundle.sh", import.meta.url), "utf8");
assert.match(
  sidecarBundleScript,
  /cp "\$ROOT\/\.npmrc" "\$PNPM_STAGE\/\.npmrc"/,
  "the sidecar's staging install must inherit .npmrc, including the side-effects-cache setting",
);

console.log(`dependency-policy.test.mjs: ok (sharp pinned coherently at ${resolvedSharp}; security floors satisfied; no store-cached native builds)`);
