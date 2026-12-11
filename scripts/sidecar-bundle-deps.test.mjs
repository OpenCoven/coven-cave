/**
 * Security test: sidecar-bundle.sh must use locked pnpm dependencies (not npm)
 * and must dereference symlinks when copying node_modules to prevent symlink
 * attacks in the bundled artifact.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildServer } from "./build-server.mjs";

const [
  src,
  baseConfigSource,
  windowsConfigSource,
  manifestSource,
  closureSource,
  smokeSource,
  rustArchiveSource,
  packageSource,
  serverBundleSource,
] = await Promise.all([
  readFile(new URL("./sidecar-bundle.sh", import.meta.url), "utf8"),
  readFile(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"),
  readFile(new URL("../src-tauri/tauri.windows.conf.json", import.meta.url), "utf8"),
  readFile(new URL("./sidecar-archive-manifest.mjs", import.meta.url), "utf8"),
  readFile(new URL("./sidecar-runtime-closure.mjs", import.meta.url), "utf8"),
  readFile(new URL("./sidecar-runtime-smoke.mjs", import.meta.url), "utf8"),
  readFile(new URL("../src-tauri/src/sidecar_archive_manifest.rs", import.meta.url), "utf8"),
  readFile(new URL("../package.json", import.meta.url), "utf8"),
  buildServer({ write: false }).then((result) => result.outputFiles[0].text),
]);
const baseConfig = JSON.parse(baseConfigSource);
const windowsConfig = JSON.parse(windowsConfigSource);
const packageJson = JSON.parse(packageSource);

assert.equal(
  packageJson.scripts["build:server"],
  "node scripts/build-server.mjs",
  "production and security tests must use the same server builder",
);
assert.doesNotMatch(
  serverBundleSource,
  /(?:from\s+|import\s*\()["']yaml["']/,
  "the packaged server must not retain a bare yaml import",
);
assert.match(
  serverBundleSource,
  /^import \{ createRequire as __covenCreateRequire \} from 'node:module'; const require = __covenCreateRequire\(import\.meta\.url\);/,
  "the generated server must initialize require before bundled CommonJS modules execute",
);

assert.match(
  smokeSource,
  /const covenHome = await realpath\(\s*await mkdtemp\(/,
  "the packaged smoke must give COVEN_HOME its physical path on symlinked temp roots",
);

function sourceSection(source, startMarker, endMarker, label) {
  const startIndex = source.indexOf(startMarker);
  const endIndex = source.indexOf(endMarker);
  assert.notEqual(startIndex, -1, `${label} start marker must exist`);
  assert.notEqual(endIndex, -1, `${label} end marker must exist`);
  assert.ok(startIndex < endIndex, `${label} markers must stay in source order`);
  return source.slice(startIndex, endIndex);
}

assert.match(src, /cp -R "\$ROOT\/vendor" "\$PNPM_STAGE\/vendor"[\s\S]*?pnpm install --prod --frozen-lockfile/,
  "stage all locked vendor tarballs before installing production dependencies");

// Must use locked pnpm install (frozen lockfile prevents supply chain attacks)
assert.match(src, /pnpm install --prod --frozen-lockfile/, "sidecar must install from locked pnpm lockfile");

// Must NOT use npm install (unlocked, not reproducible)
assert.doesNotMatch(src, /(?<!p)npm install(?! --lockfile-version)/, "sidecar must not use unlocked npm install");

// PNPM_STAGE must be used as the source for the final node_modules
assert.match(src, /PNPM_STAGE.*node_modules/, "final node_modules must come from PNPM_STAGE (locked install)");

// Security: dependency links are resolved only when their target remains in
// the locked workspace/staging roots. The resulting runtime must contain no
// links before it reaches the archive or platform signer.
assert.match(closureSource, /realpath\(source\)/, "dependency links must be resolved before copying");
assert.match(closureSource, /sidecar dependency link escapes its allowed roots/, "dependency links must be confined");
assert.match(closureSource, /sidecar runtime must not contain links/, "assembled runtime must reject surviving links");

const launchSidecarSource = sourceSection(
  smokeSource,
  "function launchSidecar(",
  "async function stopSidecar(",
  "sidecar launch helper",
);
assert.match(
  launchSidecarSource,
  /const childEnvironment = \{ \.\.\.process\.env \};[\s\S]*delete childEnvironment\.COVEN_CAVE_CLIENT_V1_AUTHORITY_MODE;/,
  "the packaged smoke must delete any inherited authority mode before launching its default child",
);
assert.ok(
  launchSidecarSource.indexOf("delete childEnvironment.COVEN_CAVE_CLIENT_V1_AUTHORITY_MODE;")
    < launchSidecarSource.indexOf("...environment"),
  "an explicit per-launch authority mode must be applied only after the inherited parent mode is removed",
);
assert.doesNotMatch(
  launchSidecarSource,
  /COVEN_CAVE_CLIENT_V1_AUTHORITY_MODE\s*(?:=|:)\s*["']off["']/,
  "the default smoke must test an unset authority mode rather than forcing off",
);
const defaultLaunchSource = sourceSection(
  smokeSource,
  "const firstPort = await reservePort();",
  "  try {\n    const earlyExit = Promise.race([",
  "default packaged sidecar launch",
);
assert.doesNotMatch(
  defaultLaunchSource,
  /COVEN_CAVE_CLIENT_V1_AUTHORITY_MODE/,
  "the first packaged sidecar launch must leave authority mode unset",
);
const activeLaunchSource = sourceSection(
  smokeSource,
  "const secondPort = await reservePort();",
  "    const secondEarlyExit",
  "active packaged sidecar launch",
);
assert.match(
  activeLaunchSource,
  /COVEN_CAVE_CLIENT_V1_AUTHORITY_MODE:\s*"enforce"/,
  "the later packaged sidecar launch must explicitly select enforce mode",
);

// Runtime size: assemble the union of Next's NFT traces and explicit dynamic
// packages/data, never the standalone repository root or full prod install.
assert.match(src, /sidecar-runtime-closure\.mjs/, "sidecar must use the traced runtime closure assembler");
assert.doesNotMatch(src, /cp -aL "\$PNPM_STAGE\/node_modules" "\$DEST\/node_modules"/, "sidecar must not graft every production dependency");
assert.match(closureSource, /\.nft\.json/, "runtime closure must consume Next file traces");
for (const runtimeRoot of [
  ".agents/skills",
  "marketplace/catalog.json",
  "marketplace/payloads.json",
  "marketplace/exports",
  "marketplace/marketplace.json",
  "marketplace/plugins",
  "public",
  "workflows",
  "vault.yaml",
]) {
  assert.match(closureSource, new RegExp(runtimeRoot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `runtime allowlist must retain ${runtimeRoot}`);
}
for (const forbiddenRoot of [
  ".beads",
  ".claude",
  ".codex",
  "marketplace/craft-sources",
  "screenshots",
  "src",
  "tests",
]) {
  assert.match(closureSource, new RegExp(forbiddenRoot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `runtime verifier must exclude ${forbiddenRoot}`);
}
// cave-0ia8h: the budget is declared once, in scripts/sidecar-runtime-budget.json,
// and every consumer derives from it. This used to pin the literal, which is
// what made a raise a six-file hand-sync under a red CI — and let the Rust copy
// drift downward on its own in #4249.
//
// So assert the WIRING rather than the value: the closure must read the shared
// file, and must not carry a literal file count again. The negative is the load
// bearing half — without it, someone "fixing" a red gate by pasting a number
// back into this file would silently restore the duplication this removed.
assert.match(
  closureSource,
  /readSidecarFileCountBudget\(\)/,
  "runtime closure must read the file-count budget from sidecar-runtime-budget.json",
);
assert.doesNotMatch(
  closureSource,
  /fileCount:\s*[\d_]+/,
  "runtime closure must not hardcode a file count — edit sidecar-runtime-budget.json instead",
);
const declaredSidecarBudget = JSON.parse(
  await readFile(new URL("./sidecar-runtime-budget.json", import.meta.url), "utf8"),
);
assert.ok(
  Number.isSafeInteger(declaredSidecarBudget.fileCount) && declaredSidecarBudget.fileCount > 0,
  "the declared sidecar file-count budget must be a positive integer",
);
const sidecarMeasurement = declaredSidecarBudget.measurement;
const previousMeasurement = declaredSidecarBudget.previousMeasurement;
const measuredPlatforms = ["windows", "ubuntu", "macos"];
assert.equal(previousMeasurement.on, "2026-10-25", "the release-candidate budget review date must not drift");
assert.equal(
  previousMeasurement.reference,
  "v0.5.15-rc.1 / GitHub Actions run 40147550311",
  "the release-candidate budget must retain its governing evidence reference",
);
assert.equal(sidecarMeasurement.commit, "a5d51aae1dd7ac2ee41c42bfe1fed1a5950486fa", "pin the measured v0.5.25 candidate tree");
assert.equal(declaredSidecarBudget.loweredMeasurement.commit, "85679229ec45c0799f975f9e892831d00fe3d69e", "keep the measured post-deduplication commit");
assert.equal(sidecarMeasurement.reference, "https://github.com/OpenCoven/coven-cave/actions/runs/48748969266", "retain the three-platform measurement receipt");
assert.equal(declaredSidecarBudget.loweredMeasurement.reference, "https://github.com/OpenCoven/coven-cave/actions/runs/46414502591", "retain the lowered ceiling's measurement receipt");
assert.equal(
  Object.values(sidecarMeasurement.releaseDelta.inventoryDeltas).reduce((sum, delta) => sum + delta, 0),
  sidecarMeasurement.releaseDelta.platformDeltas[sidecarMeasurement.releaseDelta.inventoryPlatform],
  "the inventory diff must account for the whole measured delta",
);
const governingMeasurement = Math.max(
  ...measuredPlatforms.map((platform) => sidecarMeasurement[platform]),
);
assert.equal(
  sidecarMeasurement[sidecarMeasurement.governingPlatform],
  governingMeasurement,
  "the named governing platform must hold the reviewed maximum",
);
assert.equal(
  governingMeasurement + sidecarMeasurement.headroom,
  declaredSidecarBudget.fileCount,
  "the governing measurement plus reviewed headroom must equal the single-source file budget",
);
assert.equal(
  sidecarMeasurement.headroom,
  150,
  "the release budget must preserve the established 150-file headroom",
);
assert.ok(
  previousMeasurement.featureDelta
    && Number.isSafeInteger(previousMeasurement.featureDelta.fileCount)
    && previousMeasurement.featureDelta.fileCount > 0,
  "budget metadata must declare the reviewed feature-only file delta",
);
assert.equal(
  previousMeasurement.featureDelta.approximateDiskKiB,
  868,
  "the reviewed approximate HPKE disk footprint must not drift",
);
assert.equal(
  previousMeasurement.featureDelta.runtimeKind,
  "pure-js",
  "the reviewed HPKE closure must remain pure JavaScript",
);
assert.equal(
  previousMeasurement.featureDelta.nativeOrPlatformSubtree,
  false,
  "the reviewed HPKE closure must not include a native or platform subtree",
);
for (const platform of measuredPlatforms) {
  assert.equal(
    previousMeasurement.featureDelta.measured[platform]
      - previousMeasurement.featureDelta.baseline[platform],
    previousMeasurement.featureDelta.fileCount,
    `${platform} must move by exactly the reviewed feature delta`,
  );
}
assert.equal(
  sidecarMeasurement.windowsObserved,
  true,
  "the governing Windows count must be identified as observed candidate evidence",
);
const releaseDelta = previousMeasurement.releaseDelta;
assert.equal(releaseDelta.nextTraceFileCount, 8, "the release delta must retain the measured Next trace growth");
assert.equal(
  releaseDelta.bundledNodeModulesChanged,
  false,
  "the release delta must not be reclassified as dependency-subtree growth",
);
assert.deepEqual(
  releaseDelta.tracedPackageInputs,
  { baseline: { windows: 26, ubuntu: 27, macos: 26 }, measured: { windows: 25, ubuntu: 25, macos: 25 } },
  "the traced-package input counts must retain their observed values",
);
assert.deepEqual(
  releaseDelta.baseline,
  { windows: 8736, ubuntu: 8732, macos: 8728 },
  "the release delta must start from the observed v0.5.14 release-run counts",
);
for (const platform of measuredPlatforms) {
  assert.equal(
    previousMeasurement[platform] - releaseDelta.baseline[platform],
    releaseDelta.platformDeltas[platform],
    `${platform} must move by exactly its recorded v0.5.14 → v0.5.15 candidate delta`,
  );
}
assert.deepEqual(
  releaseDelta.inventoryDeltas,
  {
    ".next/server/chunks": 107,
    ".next/server/app": 40,
    ".next/static/chunks": 13,
    "public/marketplace-logos": 1,
  },
  "the release delta must retain the reviewed per-directory inventory counts",
);
assert.equal(
  Object.values(releaseDelta.inventoryDeltas).reduce((total, count) => total + count, 0),
  releaseDelta.platformDeltas[releaseDelta.inventoryPlatform],
  "the same-machine inventory diff must account for the complete file-count delta",
);
assert.equal(
  releaseDelta.routes.added.length - releaseDelta.routes.removed.length,
  releaseDelta.nextTraceFileCount,
  "the added and removed routes must account for the Next trace growth",
);
assert.match(closureSource, /unpackedBytes: 200 \* 1024 \* 1024 - 1/, "runtime closure must stay strictly below 200 MiB expanded");
for (const runtimeFile of [
  "dist/compiled/webpack/webpack-lib.js",
  "dist/compiled/webpack/webpack.js",
  "dist/compiled/webpack/bundle5.js",
]) {
  assert.match(
    closureSource,
    new RegExp(runtimeFile.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    `runtime closure must retain Next startup file ${runtimeFile}`,
  );
}

// App-size: runtime bundles must drop test/dev packages and metadata that are
// useful only while developing or debugging the build machine.
assert.match(src, /prune_sidecar_nonruntime_files\(\)/, "sidecar must prune non-runtime files before release bundling");
assert.match(src, /node_modules\/playwright-core/, "sidecar must remove Playwright test runtime from the packaged app");
assert.match(src, /node_modules\/@types/, "sidecar must remove TypeScript declaration packages from the packaged app");
assert.match(src, /-name '\*\.map'/, "sidecar must remove source maps from the packaged app");
// The closure drops @swc/helpers' `_/` resolver shims (#6403), so the bundle
// must prove the helper subpaths Next requires still resolve through the
// package's exports map, instead of only checking that a directory exists.
assert.doesNotMatch(src, /node_modules\/@swc\/helpers\/_;/, "the bundle must not require the pruned `_/` shim directory");
assert.match(
  src,
  /createRequire\(require\.resolve\("next\/package\.json"\)\)/,
  "the bundle must resolve @swc/helpers from Next's own location",
);
assert.match(
  src,
  /import\(`@swc\/helpers\/_\/\$\{name\}`\)/,
  "the bundle must also prove the ESM helper subpaths resolve",
);

// Sharp is a RUNTIME dependency: the familiar avatar route transcodes seeded
// raster avatars with it at request time (#2010). It must survive bundling, so
// the non-runtime prune must NOT strip node_modules/sharp or node_modules/@img.
assert.doesNotMatch(
  src,
  /"\$dest\/node_modules\/sharp"/,
  "sidecar must KEEP node_modules/sharp — it powers raster avatar transcoding (#2010)",
);
assert.doesNotMatch(
  src,
  /"\$dest\/node_modules\/@img"/,
  "sidecar must KEEP node_modules/@img native binaries that back sharp (#2010)",
);
// And the bundle must fail fast if sharp can't actually load from it.
assert.match(
  src,
  /require\('sharp'\)/,
  "sidecar must verify sharp loads from the bundle before declaring it ready (#2010)",
);

// Some Node distributions (notably Homebrew macOS builds) ship `node` as a
// small executable that depends on a sibling libnode shared library. The
// packaged sidecar must copy that shared runtime and verify the bundled Node
// actually starts, otherwise release builds can assemble a server that aborts
// before Next boots.
assert.match(
  src,
  /copy_node_shared_runtime\(\)/,
  "sidecar must copy Node's shared runtime library when the host node depends on one",
);
assert.match(
  src,
  /\$BUNDLED_NODE_DIR\/bin\/\$NODE_NAME" -e "process\.exit\(0\)"/,
  "sidecar must verify the bundled Node runtime starts before declaring the bundle ready",
);

// The native target mapping (@img/sharp-<target>, @next/swc-<target>, …) is now
// owned by scripts/sidecar-target.mjs and shared with the cross-environment
// conformance suite (#1990). The prune must consume that single source of truth
// rather than re-deriving the package names in a duplicated bash `case`, so the
// two can never drift.
assert.match(
  src,
  /sidecar-target\.mjs.*--sh/,
  "sidecar prune must resolve native targets from scripts/sidecar-target.mjs (single source of truth, #1990)",
);
assert.doesNotMatch(
  src,
  /sharp_pkg="@img\/sharp-/,
  "sidecar must NOT hard-code @img/sharp package names — they come from sidecar-target.mjs (#1990)",
);

// Windows must not hand WiX the expanded 20k-file server tree. macOS/Linux
// retain it because their release pipeline signs nested native modules after
// Tauri assembles the app.
assert.deepEqual(
  windowsConfig.bundle.resources,
  [
    "resources/server-archive/**/*",
    "resources/node/**/*",
    "resources/whisper/**/*",
    "resources/piper/**/*",
    "resources/kokoro/**/*",
  ],
  "Windows resources must replace the expanded sidecar with its bounded archive while retaining bundled runtimes",
);
assert.ok(
  baseConfig.bundle.resources.includes("resources/server/**/*"),
  "non-Windows bundles must retain the expanded tree for nested native signing",
);
assert.ok(
  baseConfig.bundle.resources.includes("resources/whisper/**/*"),
  "desktop bundles must retain the local Whisper runtime",
);
assert.match(src, /bundle_piper_runtime\(\)/, "release bundling must provision the pinned Piper runtime");
assert.match(src, /Piper runtime checksum mismatch/, "Piper runtime downloads must be integrity-checked");
assert.match(
  src,
  /runtime_executable_path="\$\(find[\s\S]*?if \[ -z "\$runtime_executable_path" \]; then[\s\S]*?runtime_root="\$\(dirname "\$runtime_executable_path"\)"/,
  "Piper staging must reject a missing executable before deriving its runtime directory",
);
assert.match(
  src,
  /piper-phonemize\/releases\/download\/2023\.11\.14-4/,
  "macOS Piper bundles must source their missing dylib closure from the pinned piper-phonemize release",
);
assert.match(
  src,
  /Piper phonemize runtime checksum mismatch/,
  "the supplemental macOS Piper dylib archive must be integrity-checked",
);
assert.match(
  src,
  /phonemize_lib_path="\$\(find[\s\S]*?if \[ -z "\$phonemize_lib_path" \]; then[\s\S]*?phonemize_lib_root="\$\(dirname "\$phonemize_lib_path"\)"/,
  "macOS Piper staging must reject a missing dylib match before deriving its closure directory",
);
assert.match(
  src,
  /cp -a "\$phonemize_lib_root\/"\*\.dylib "\$PIPER_RUNTIME_DIR\/"/,
  "macOS Piper bundles must preserve the complete dylib closure and its compatibility symlinks",
);
assert.match(
  src,
  /install_name_tool -add_rpath @executable_path/,
  "macOS Piper executables must resolve their staged @rpath dylibs beside the executable",
);
assert.ok(
  baseConfig.bundle.resources.includes("resources/kokoro/**/*"),
  "desktop bundles must retain the local Kokoro (sherpa-onnx) runtime",
);
assert.match(src, /bundle_kokoro_runtime\(\)/, "release bundling must provision the pinned Kokoro runtime");
assert.match(src, /Kokoro runtime checksum mismatch/, "Kokoro runtime downloads must be integrity-checked");
assert.match(
  src,
  /Kokoro espeak-ng-data checksum mismatch/,
  "the espeak-ng-data payload that rides with the Kokoro runtime must be integrity-checked",
);
assert.match(
  src,
  /tar -xjf "\$espeak_archive" -C "\$KOKORO_RUNTIME_DIR"/,
  "espeak-ng-data must be staged beside the Kokoro executable, not inside the voice-model download",
);
assert.doesNotMatch(
  sourceSection(src, "bundle_kokoro_runtime()", "fix_node_pty_spawn_helpers()", "Kokoro staging section"),
  /placeholder\.txt/,
  "the generated Kokoro payload must not spend an MSI row on the source-tree placeholder",
);
assert.match(
  src,
  /if \[ -f "\$PIPER_RUNTIME_DIR\/espeak-ng" \]; then[\s\S]*chmod \+x "\$PIPER_RUNTIME_DIR\/espeak-ng"/,
  "Piper's mode-0644 macOS espeak-ng helper must be normalized as executable",
);
assert.doesNotMatch(
  sourceSection(src, "bundle_piper_runtime()", "fix_node_pty_spawn_helpers()", "Piper staging section"),
  /placeholder\.txt/,
  "the generated Piper payload must not spend an MSI row on the source-tree placeholder",
);
assert.doesNotMatch(
  sourceSection(
    src,
    'echo "==> staging Node runtime',
    'echo "==> staging bundled Whisper runtime"',
    "Node staging section",
  ),
  /placeholder\.txt/,
  "the generated Node payload must not spend an MSI row on the source-tree placeholder",
);
assert.match(src, /WINDOWS_ARCHIVE/, "Windows sidecar must be emitted as a tar.zst archive");
assert.match(src, /BUILD_PLATFORM="\$\(node -p 'process\.platform'\)"/, "Windows packaging must derive the host platform from Node, not shell environment");
assert.match(src, /\[ "\$BUILD_PLATFORM" = "win32" \]/, "Windows archive and node naming must work from Git Bash as well as CI");
assert.doesNotMatch(src, /\$\{OS:-\}/, "Windows packaging must not rely on Git Bash exporting OS=Windows_NT");
assert.match(src, /piper_linux_x86_64\.tar\.gz/, "Linux sidecar CI builds must provision a pinned Piper runtime");
assert.match(src, /sidecar-archive-manifest\.mjs/, "archive generation must emit its integrity and size manifest");
assert.match(src, /\.server\.tar\.zst\.\$\$\.tmp/, "archive generation must use a same-directory staging path");
assert.match(src, /sidecar-archive-manifest\.mjs" --publish/, "verified archive publication must use the atomic publisher");
assert.match(
  src,
  /sidecar-archive-manifest\.mjs" --publish[\s\S]*rm -f "\$WINDOWS_ARCHIVE_DIR\/placeholder\.txt"/,
  "a published Windows archive must remove the source-only glob placeholder before WiX counts resources",
);
assert.doesNotMatch(
  src,
  /tar -czf "\$WINDOWS_ARCHIVE/,
  "Windows archive bytes must not depend on the host tar implementation",
);
assert.match(manifestSource, /rename\(temporaryArchivePath, archivePath\)[\s\S]*rename\(temporaryManifestPath, manifestPath\)/, "archive must publish only after verification and manifest must publish last");
assert.match(manifestSource, /SIDECAR_ARCHIVE_SCHEMA_VERSION = 3/, "zstd content-addressed manifests must use schema 3");
assert.match(manifestSource, /entries\.sort\(compareArchivePaths\)/, "archive paths must have deterministic byte ordering");
assert.match(manifestSource, /writeOctal\(header, 108, 8, 0, "uid"\)/, "archive uid must be normalized");
assert.match(manifestSource, /writeOctal\(header, 116, 8, 0, "gid"\)/, "archive gid must be normalized");
assert.match(manifestSource, /writeOctal\(header, 136, 12, 0, "mtime"\)/, "archive mtime must be normalized");
assert.match(manifestSource, /kind: "file",[\s\S]*mode: NORMALIZED_FILE_MODE/, "archive file modes must be normalized");
assert.match(manifestSource, /zstdCompressSync\(canonicalTar/, "zstd must compress the canonical tar bytes without adding another archive layer");
assert.match(manifestSource, /ZSTD_c_compressionLevel\]: 3/, "Windows archive compression must use measured zstd level 3");
assert.match(manifestSource, /payloadSha256/, "manifest must identify canonical payload content separately from zstd bytes");
assert.match(manifestSource, /treeSha256/, "manifest must authenticate the activated runtime tree");
assert.match(manifestSource, /archiveBytes: 80 \* 1024 \* 1024/, "archive size must stay within the 80 MiB target");
assert.match(manifestSource, /unpackedBytes: 200 \* 1024 \* 1024 - 1/, "expanded runtime must stay strictly below the 200 MiB target");
assert.match(
  manifestSource,
  /fileCount: SIDECAR_RUNTIME_BUDGETS\.fileCount/,
  "archive must share the runtime file-count budget",
);
// The Rust const is generated by build.rs from the same JSON (cave-0ia8h), so
// assert it is included rather than typed. The negative matters most: a literal
// here is exactly the drift that #4249 introduced, where this const was reverted
// downward on its own while the JS gate stayed put.
assert.match(
  rustArchiveSource,
  /include!\(concat!\(env!\("OUT_DIR"\), "\/sidecar_file_count_budget\.rs"\)\)/,
  "Windows archive extractor must include the generated file-count budget",
);
assert.doesNotMatch(
  rustArchiveSource,
  /const MAX_FILE_COUNT: u64 = [\d_]+;/,
  "MAX_FILE_COUNT must be generated from sidecar-runtime-budget.json, never hardcoded",
);
assert.match(
  await readFile(new URL("../src-tauri/build.rs", import.meta.url), "utf8"),
  /sidecar-runtime-budget\.json/,
  "build.rs must generate the Rust budget from the shared declaration",
);
assert.match(manifestSource, /isSymbolicLink\(\)/, "archive input must reject symlinks");
assert.match(
  src,
  /write_windows_sidecar_archive\(\)[\s\S]*find "\$DEST" -type l[\s\S]*rm -rf "\$DEST"[\s\S]*placeholder\.txt/,
  "Windows bundling must materialize links and remove the expanded resource payload",
);

console.log("sidecar-bundle-deps.test: ok");
