import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

const WINDOWS_CANDIDATE_RUST_STEPS = [
  {
    name: "Test Windows fatal-dialog helper lifecycle",
    filter: "startup_failure_dialog::native_tests::helper_survives_failed_host_and_does_not_retain_port_claim",
    exact: true,
  },
  {
    name: "Test Windows per-port relaunch window discovery",
    filter: "windows_instance_activation::native::tests::native_window_discovery_requires_port_marker_and_owner",
    exact: true,
  },
];

const WINDOWS_SHARED_RUST_STEPS = [
  {
    name: "Test Windows native Browser lifecycle reducer",
    filter: "browser::lifecycle_tests",
    exact: false,
  },
  {
    name: "Test Windows PTY callback isolation",
    filter: "pty::tests::pty_start_worker_returns_dependency_panics_as_errors",
    exact: true,
  },
  {
    name: "Test Windows owned-process Job Object lifecycle",
    filter: "windows_process_job::tests",
    exact: false,
  },
  {
    name: "Test Windows raw main close fallback",
    filter: "app_lifecycle_tests::raw_main_close_fallback_recognizes_only_native_close_messages",
    exact: true,
  },
  {
    name: "Test Windows close hard deadline",
    filter: "app_lifecycle_tests::close_hard_deadline_terminates_the_exact_stalled_process",
    exact: true,
  },
  {
    name: "Test Windows idempotent sidecar cleanup",
    filter: "app_lifecycle_tests::sidecar_cleanup_is_idempotent_when_no_child_is_running",
    exact: true,
  },
  {
    name: "Test Windows sidecar descendant cleanup",
    filter: "app_lifecycle_tests::sidecar_state_terminates_root_and_descendant_within_deadline",
    exact: true,
  },
];

function getWorkflowJob(workflow, name) {
  const lines = workflow.split(/\r?\n/);
  const marker = `  ${name}:`;
  const matches = lines.flatMap((line, index) => (line === marker ? [index] : []));
  assert.equal(matches.length, 1, `workflow must define exactly one ${name} job`);
  const start = matches[0];
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^  [A-Za-z0-9_-]+:\s*$/.test(lines[index])) {
      end = index;
      break;
    }
  }
  return lines.slice(start, end).join("\n");
}

// A job holding Windows-only native tests must actually run on Windows. When
// those steps carried their own `if: matrix.os == 'windows-latest'` this was
// implicit; now that they live in a single-OS job it has to be checked here, or
// a future edit to `runs-on` would silently move them onto a Linux runner where
// every cfg(windows) filter reports zero tests.
function assertWindowsOnlyJob(job, name) {
  assert.match(
    job,
    /^\s+runs-on: windows-latest$/m,
    `${name} must run on Windows for its native filters to execute`,
  );
  assert.doesNotMatch(
    job,
    /^\s+matrix:$/m,
    `${name} must stay single-OS so no leg silently skips the native filters`,
  );
}

function getNamedWorkflowStep(job, name) {
  const lines = job.split(/\r?\n/);
  const marker = `- name: ${name}`;
  const matches = lines.flatMap((line, index) =>
    line.trim() === marker ? [index] : [],
  );
  assert.equal(matches.length, 1, `workflow job must define exactly one ${name} step`);
  const start = matches[0];
  const indentation = lines[start].match(/^\s*/)?.[0] ?? "";
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (lines[index].startsWith(`${indentation}- `)) {
      end = index;
      break;
    }
  }
  return lines.slice(start, end).join("\n");
}

// Both jobs are Windows-only. Each individual filter must run tests and propagate
// a Cargo failure before trusting the reported count.
function assertWindowsNativeRustStep(job, expected) {
  const step = getNamedWorkflowStep(job, expected.name);
  assert.match(step, /^\s+shell: pwsh$/m);
  assert.equal(
    step.match(/\bcargo test\b/g)?.length,
    1,
    `${expected.name} must execute exactly one Cargo test command`,
  );

  const command = [
    "cargo test --color never --manifest-path src-tauri/Cargo.toml --locked --lib",
    expected.filter,
    expected.exact ? "-- --exact --nocapture" : "-- --nocapture",
    "2>&1",
  ].join(" ");
  assert.ok(step.includes(command), `${expected.name} must use its exact test filter`);

  const capture = step.indexOf("$testOutput = @(& cargo test");
  const exitCapture = step.indexOf("$testExitCode = $LASTEXITCODE", capture);
  const exitGuard = step.indexOf(
    "if ($testExitCode -ne 0) { exit $testExitCode }",
    exitCapture,
  );
  const summaryCapture = step.indexOf('$testSummary = $testOutput -join "`n"', exitGuard);
  const summaryGuard = expected.exact
    ? "if ($testSummary -notmatch '(?m)^test result: ok\\. 1 passed; 0 failed;')"
    : "if ($testSummary -notmatch '(?m)^test result: ok\\. [1-9][0-9]* passed;')";
  const summaryCheck = step.indexOf(summaryGuard, summaryCapture);
  const zeroTestFailure = step.indexOf("throw ", summaryCheck);
  assert.ok(
    capture >= 0 &&
      exitCapture > capture &&
      exitGuard > exitCapture &&
      summaryCapture > exitGuard &&
      summaryCheck > summaryCapture &&
      zeroTestFailure > summaryCheck,
    `${expected.name} must preserve Cargo's exit code and fail when no tests ran`,
  );
}

async function readNativeHost(...modules) {
  return (await Promise.all(
    modules.map((module) => readFile(new URL(`./src/${module}`, import.meta.url), "utf8")),
  )).join("\n");
}

test("release bundle includes and prefers bundled Node and Whisper runtimes", async () => {
  const [tauriConfig, windowsConfig, bundleScript, whisperBundleScript, devWhisperEnv, devServerScript, launcher, folderAuthentication] = await Promise.all([
    readFile(new URL("./tauri.conf.json", import.meta.url), "utf8"),
    readFile(new URL("./tauri.windows.conf.json", import.meta.url), "utf8"),
    readFile(new URL("../scripts/sidecar-bundle.sh", import.meta.url), "utf8"),
    readFile(new URL("../scripts/whisper-runtime-bundle.sh", import.meta.url), "utf8"),
    readFile(new URL("../scripts/whisper-runtime-dev-env.sh", import.meta.url), "utf8"),
    readFile(new URL("../scripts/dev-server-with-whisper.sh", import.meta.url), "utf8"),
    readNativeHost("sidecar_discovery.rs", "sidecar_startup.rs"),
    readFile(new URL("../src/lib/server/native-folder-authentication.ts", import.meta.url), "utf8"),
  ]);

  assert.match(
    tauriConfig,
    /"resources\/node\/\*\*\/\*"/,
    "Tauri resources must include the bundled Node runtime",
  );
  assert.match(tauriConfig, /"resources\/whisper\/\*\*\/\*"/, "Tauri resources must include Whisper runtime files");
  assert.match(tauriConfig, /"resources\/server\/\*\*\/\*"/, "Tauri resources must include the expanded sidecar server");
  assert.match(windowsConfig, /"resources\/whisper\/\*\*\/\*"/, "Windows bundles must include Whisper runtime files");
  assert.match(
    windowsConfig,
    /"resources\/server-archive\/\*\*\/\*"/,
    "Windows must package the sidecar archive instead of thousands of server files",
  );
  assert.doesNotMatch(
    windowsConfig,
    /"resources\/server\/\*\*\/\*"/,
    "Windows platform config must not retain the expanded sidecar resource glob",
  );
  assert.match(
    tauriConfig,
    /"beforeBuildCommand": "bash scripts\/sidecar-bundle\.sh"/,
    "sidecar resources must be generated before Tauri validates bundle resource globs",
  );
  assert.match(
    tauriConfig,
    /"beforeDevCommand": "bash scripts\/dev-server-with-whisper\.sh"/,
    "direct Tauri development launches must stage and export the mandatory Whisper runtime",
  );
  assert.match(devServerScript, /source scripts\/whisper-runtime-dev-env\.sh/, "direct Tauri development must load the Whisper environment");
  assert.match(devWhisperEnv, /whisper-runtime-bundle\.sh/, "development must stage the bundled Whisper runtime");
  assert.match(devWhisperEnv, /export COVEN_WHISPER_CPP_BIN=/, "development must export the bundled Whisper executable to Next");
  assert.match(
    bundleScript,
    /BUNDLED_NODE_DIR=/,
    "sidecar bundle script must stage the runner Node binary",
  );
  assert.match(
    bundleScript,
    /command -v node/,
    "sidecar bundle script must copy the release runner's Node binary",
  );
  assert.match(
    bundleScript,
    /COVEN_CAVE_REFRESH_WHISPER=1 bash "\$ROOT\/scripts\/whisper-runtime-bundle\.sh"/,
    "release packaging must refresh Whisper instead of trusting a local development cache",
  );
  assert.match(
    bundleScript,
    /CONFIRMATION_HELPER="\$ROOT\/native\/confirm-project-folder"[\s\S]*?cp "\$CONFIRMATION_HELPER" "\$DEST\/native\/confirm-project-folder"/,
    "macOS sidecars must package the confirmation helper at the server's runtime-relative path",
  );
  assert.match(
    folderAuthentication,
    /path\.join\(process\.cwd\(\), "native", "confirm-project-folder"\)/,
    "the sidecar must resolve the helper from its bundled server directory",
  );
  assert.match(whisperBundleScript, /whisper-bin-x64\.zip/, "Windows must stage a pinned Whisper CLI archive");
  assert.match(whisperBundleScript, /MSVCP140\.dll.*VCRUNTIME140\.dll.*VCRUNTIME140_1\.dll.*VCOMP140\.dll/, "Windows must ship Whisper's app-local MSVC runtime");
  assert.match(whisperBundleScript, /whisper-bin-ubuntu-x64\.tar\.gz/, "Linux must stage a pinned Whisper CLI archive");
  assert.match(
    whisperBundleScript,
    /aarch64\|arm64\)[\s\S]*?whisper-bin-ubuntu-arm64\.tar\.gz[\s\S]*?e0b66cd551ff6f2a28fabe3c6e89691eea037bb76833493abb9a71ca788994b3/,
    "Linux ARM64 must stage and verify its matching Whisper CLI archive",
  );
  assert.match(whisperBundleScript, /f049fff95a089aa9969deb009cdd4892b3e74916/, "macOS must build the pinned Whisper release commit");
  assert.match(whisperBundleScript, /CMAKE_INSTALL_RPATH='@loader_path'/, "macOS Whisper must resolve copied dylibs relative to its executable");
  assert.match(
    whisperBundleScript,
    /-type f -o -type l[\s\S]*?\.dylib' -exec cp -P/,
    "macOS Whisper staging must preserve dylib SONAME links",
  );
  assert.doesNotMatch(whisperBundleScript, /install_name_tool -add_rpath/, "macOS Whisper must not add a duplicate CMake-provided rpath");
  assert.match(whisperBundleScript, /cp -P/, "Linux Whisper staging must preserve SONAME links");
  assert.match(whisperBundleScript, /checksum mismatch/, "Whisper artifact downloads must be hash-verified");
  assert.match(
    whisperBundleScript,
    /COVEN_CAVE_REFRESH_WHISPER[\s\S]*?runtime_is_current[\s\S]*?exit 0/,
    "a validated current Whisper runtime must skip network staging unless explicitly refreshed",
  );
  assert.match(
    whisperBundleScript,
    /MINGW\*\|MSYS\*\|CYGWIN\*\) WHISPER_CLI_NAME="whisper-cli\.exe"/,
    "Windows cache validation must use the staged whisper-cli.exe name",
  );
  assert.match(
    whisperBundleScript,
    /\[ -x "\$LIVE_DEST\/\$WHISPER_CLI_NAME" \][\s\S]*?"\$LIVE_DEST\/\$WHISPER_CLI_NAME" --version/,
    "cache validation must probe the platform-specific Whisper executable",
  );
  assert.match(
    whisperBundleScript,
    /STAGE_ROOT=.*\.whisper-staging[\s\S]*?mv "\$STAGE_DEST" "\$LIVE_DEST"/,
    "Whisper must stage in a sibling directory before replacing the live runtime",
  );
  assert.match(
    whisperBundleScript,
    /PREVIOUS_DEST=""[\s\S]*?cleanup\(\)[\s\S]*?\[ -n "\$PREVIOUS_DEST" \][\s\S]*?\[ ! -e "\$LIVE_DEST" \][\s\S]*?mv "\$PREVIOUS_DEST" "\$LIVE_DEST"/,
    "cleanup must restore the previous runtime when an interrupted swap leaves the live path absent",
  );
  assert.match(
    whisperBundleScript,
    /trap 'exit 130' INT[\s\S]*?trap 'exit 143' TERM[\s\S]*?trap 'exit 129' HUP/,
    "signals must flow through EXIT rollback cleanup with their conventional statuses",
  );
  assert.match(
    whisperBundleScript,
    /local status=\$\?[\s\S]*?if ! rm -rf "\$PREVIOUS_DEST"[\s\S]*?if ! rm -rf "\$WORK" "\$STAGE_ROOT"[\s\S]*?exit "\$status"/,
    "non-restoration cleanup failures must be reported without replacing the original exit status",
  );
  assert.match(
    whisperBundleScript,
    /could not restore the previous bundled Whisper runtime[\s\S]*?if \[ "\$status" -eq 0 \]; then[\s\S]*?status=1/,
    "rollback failure must preserve an existing failure or signal status while making a successful exit fail",
  );
  assert.doesNotMatch(
    whisperBundleScript,
    /rm -rf "\$DEST"/,
    "a failed fetch must never erase the last known-good Whisper runtime",
  );
  assert.match(
    launcher,
    /fn find_node\(resource_dir: &Path\)/,
    "launcher must resolve Node relative to the app resources first",
  );
  assert.match(
    launcher,
    /resources[\s\S]*node[\s\S]*bin[\s\S]*node/,
    "launcher must know the bundled Node resource path",
  );
  assert.match(launcher, /fn find_bundled_whisper_cli\(resource_dir: &Path\)/, "launcher must resolve Whisper relative to app resources");
  assert.match(launcher, /COVEN_WHISPER_CPP_BIN/, "launcher must provide the absolute bundled Whisper path to the sidecar");
  assert.match(launcher, /LD_LIBRARY_PATH/, "Linux sidecars must load Whisper's bundled shared libraries");
  assert.match(
    launcher,
    /if !cfg!\(debug_assertions\) && !piper\.is_file\(\)/,
    "only packaged builds may fail startup when the managed Piper runtime is missing",
  );
  assert.match(
    launcher,
    /command\.env_remove\("COVEN_CAVE_BUNDLE"\)/,
    "development must leave the Node runner free to use its explicit/PATH Piper fallback",
  );
  assert.match(
    launcher,
    /sidecar_archive::prepare_sidecar_runtime\(app, &resource_dir\)/,
    "Windows launcher must prepare the verified runtime cache before starting Node",
  );
});

test("Windows bundles explicitly bootstrap WebView2 before onboarding can render", async () => {
  const windowsConfig = JSON.parse(
    await readFile(new URL("./tauri.windows.conf.json", import.meta.url), "utf8"),
  );
  assert.deepEqual(
    windowsConfig.bundle?.windows?.webviewInstallMode,
    { type: "downloadBootstrapper", silent: true },
    "the signed MSI explicitly carries Tauri's WebView2 bootstrapper behavior",
  );
});

test("macOS reachability daemon uses the managed Piper runtime", async () => {
  const daemon = await readNativeHost("desktop_reachability/daemon.rs");

  assert.match(
    daemon,
    /let piper = bundled_piper_path\(&resource_dir\);[\s\S]{0,240}if !piper\.is_file\(\)/,
    "the background sidecar must reject a missing managed Piper resource",
  );
  assert.match(
    daemon,
    /\.env\("COVEN_PIPER_BIN", &piper\)/,
    "the background sidecar must pass its managed Piper path to local TTS",
  );
  assert.match(
    daemon,
    /\.env\("COVEN_KOKORO_BIN", &kokoro\)/,
    "the background sidecar must pass its managed Kokoro path to local TTS",
  );
});

test("clean release runners have resource glob placeholders", async () => {
  const gitignore = await readFile(new URL("../.gitignore", import.meta.url), "utf8");

  await Promise.all([
    access(new URL("./resources/server/placeholder.txt", import.meta.url)),
    access(new URL("./resources/server-archive/placeholder.txt", import.meta.url)),
    access(new URL("./resources/node/placeholder.txt", import.meta.url)),
    access(new URL("./resources/whisper/.gitkeep", import.meta.url)),
    access(new URL("./resources/piper/placeholder.txt", import.meta.url)),
    access(new URL("./resources/kokoro/placeholder.txt", import.meta.url)),
  ]);

  assert.match(
    gitignore,
    /!src-tauri\/resources\/server\/placeholder\.txt/,
    "server placeholder must be tracked so resources/server/**/* matches in clean CI",
  );
  assert.match(
    gitignore,
    /!src-tauri\/resources\/server-archive\/placeholder\.txt/,
    "server archive placeholder must be tracked so the Windows resource glob matches in clean CI",
  );
  assert.match(
    gitignore,
    /!src-tauri\/resources\/node\/placeholder\.txt/,
    "node placeholder must be tracked so resources/node/**/* matches in clean CI",
  );
  const releaseScript = await readFile(new URL("../scripts/release.sh", import.meta.url), "utf8");
  assert.match(releaseScript, /WHISPER_CLI=.*resources\/whisper\/whisper-cli/, "macOS release must resolve bundled Whisper before signing");
  assert.match(releaseScript, /"\$WHISPER_CLI" --version/, "macOS release must smoke-test the copied Whisper runtime");
  assert.match(
    gitignore,
    /!src-tauri\/resources\/whisper\/\.gitkeep/,
    "Whisper resource root must be tracked so resources/whisper/**/* matches in clean CI",
  );
  assert.match(
    gitignore,
    /!src-tauri\/resources\/piper\/placeholder\.txt/,
    "Piper placeholder must be tracked so resources/piper/**/* matches in clean CI",
  );
  assert.match(
    gitignore,
    /!src-tauri\/resources\/kokoro\/placeholder\.txt/,
    "Kokoro placeholder must be tracked so resources/kokoro/**/* matches in clean CI",
  );
  assert.match(releaseScript, /KOKORO_CLI=.*resources\/kokoro\/sherpa-onnx-offline-tts/, "macOS release must resolve the bundled Kokoro runtime before signing");
  assert.match(releaseScript, /"\$KOKORO_CLI" --help/, "macOS release must smoke-test the copied Kokoro runtime");
});

test("native updater cleanup stops the sidecar before Windows exits", async () => {
  const launcher = await readNativeHost("sidecar_lifecycle.rs", "tauri_setup.rs");

  assert.match(
    launcher,
    /struct SidecarCleanupGuard[\s\S]*impl Drop for SidecarCleanupGuard[\s\S]*state\.stop\(\)/,
    "application resource cleanup must stop and reap the owned sidecar",
  );
  assert.match(
    launcher,
    /resources_table\(\)[\s\S]*\.add\(SidecarCleanupGuard/,
    "sidecar cleanup guard must live in the application resource table cleared by the updater",
  );
  assert.match(
    launcher,
    /fn stop\(&self\)[\s\S]*guard\.take\(\)[\s\S]*child[\s\S]*\.wait\(\)/,
    "sidecar cleanup must be idempotent and wait for process termination",
  );
  assert.match(
    launcher,
    /msi-upgrade-from-/,
    "updater MSI logs must be versioned per running app",
  );
  assert.match(
    launcher,
    /fn msi_verbose_log_installer_args\([\s\S]*quoted_log_path\.push\(log_path\.as_os_str\(\)\)[\s\S]*OsString::from\("\/L\*V"\)/,
    "the extracted updater helper must retain a verbose MSI log argument while preserving the native path",
  );
  assert.match(
    launcher,
    /updater_builder\.installer_args\(msi_verbose_log_installer_args\(&log_path\)\)/,
    "updater-driven MSI installs must use the verbose per-run diagnostic log helper",
  );
});

// `tauri dev` runs the bare target/debug/app. Accepting an update there made
// the macOS installer replace target/debug wholesale (binary and cargo cache
// gone, "failed to restart app"). Debug builds must not register the updater.
test("debug builds never register the native updater", async () => {
  const setup = await readNativeHost("tauri_setup.rs");
  assert.match(
    setup,
    /if cfg!\(debug_assertions\) \{\s*log::info!\("\[cave\] updater disabled: debug builds never install releases"\);\s*\} else \{\s*app\.handle\(\)\.plugin\(updater_builder\.build\(\)\)\?;\s*\}/,
    "the updater plugin is registered only in release builds",
  );
  assert.equal(
    (setup.match(/updater_builder\.build\(\)/g) ?? []).length,
    1,
    "no other path registers the updater",
  );
});

test("Windows native close remains authoritative when the WebView is unresponsive", async () => {
  const launcher = await readNativeHost("tauri_setup.rs", "platform_lifecycle.rs");

  assert.match(
    launcher,
    /#\[cfg\(target_os = "windows"\)\][\s\S]*WindowEvent::CloseRequested[\s\S]*window\.label\(\) == PRIMARY_MAIN_WINDOW_LABEL[\s\S]*live_main_window_count\(\) <= 1[\s\S]*shutdown_owned_processes\(window\.app_handle\(\)\)[\s\S]*window\.app_handle\(\)\.exit\(0\)/,
    "the Windows title-bar close must exit natively without waiting for a wedged JS close listener, but only when the primary is the last live main window",
  );
  assert.match(
    launcher,
    /CreateEventW[\s\S]*cave-close-cleanup[\s\S]*cave-close-hard-deadline[\s\S]*SetWindowSubclass/,
    "the cleanup and hard-deadline waiters must exist before the main HWND hook is installed",
  );
  assert.match(
    launcher,
    /message == WM_CLOSE[\s\S]*WM_SYSCOMMAND[\s\S]*SC_CLOSE[\s\S]*signal_windows_main_close/,
    "the raw main-HWND hook must claim direct and system-menu close messages below Tauri",
  );
  assert.match(
    launcher,
    /WINDOWS_MAIN_CLOSE_EXIT_DEADLINE[\s\S]*TerminateProcess\(GetCurrentProcess\(\), 0\)/,
    "the hard close deadline must bypass ExitProcess DLL-detach deadlocks",
  );
  const callback = launcher.match(
    /unsafe extern "system" fn windows_main_close_subclass\([\s\S]*?\n\}/,
  )?.[0];
  assert.ok(callback, "the raw main-HWND close callback must exist");
  assert.doesNotMatch(
    callback,
    /thread::|shutdown_owned_processes|AppHandle|Mutex|\.spawn\(|log::/,
    "the HWND callback must not allocate, spawn, lock, log, or enter Tauri",
  );
});

test("Windows native Browser children fail closed before WebView2 registration", async () => {
  const browser = await readNativeHost("browser_reconciliation.rs");

  assert.match(
    browser,
    /offscreen_browser_position\([\s\S]*with_owner_webview2_environment\(app, &owner\.window_label, builder\)[\s\S]*PhysicalPosition::new\(offscreen_x, offscreen_y\)[\s\S]*PhysicalSize::new\(w, h\)[\s\S]*hide_webview/,
    "a child must reuse the main environment and remain offscreen/hidden until registration finishes",
  );
  assert.match(
    browser,
    /WebviewBuilder::new\(label, WebviewUrl::External\(parsed_url\)\)[\s\S]*?\.focused\(false\)[\s\S]*?\.background_color/,
    "an offscreen child must not steal focus from the main Cave renderer during creation",
  );
  assert.match(
    browser,
    /recv_timeout\(Duration::from_secs\(5\)\)/,
    "main-environment dispatch must fail closed instead of pinning a Browser worker forever",
  );
});

test("Windows owned process trees use bounded kernel Job Object cleanup", async () => {
  const [launcher, jobs, pty] = await Promise.all([
    readNativeHost("tauri_setup.rs", "sidecar_startup.rs", "sidecar_lifecycle.rs", "app_lifecycle_tests.rs"),
    readFile(new URL("./src/windows_process_job.rs", import.meta.url), "utf8"),
    readFile(new URL("./src/pty.rs", import.meta.url), "utf8"),
  ]);

  assert.match(
    jobs,
    /JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE[\s\S]*AssignProcessToJobObject[\s\S]*TerminateJobObject/,
    "sidecar and PTY descendants must be owned by a kill-on-close Windows Job Object",
  );
  assert.match(
    jobs,
    /struct ProcessLaunchGate[\s\S]*fn wait_for_gate_release[\s\S]*run_gated_child_if_requested/,
    "owned roots must wait behind a native launch gate until Job assignment completes",
  );
  assert.match(
    launcher,
    /ProcessLaunchGate::new\(\)[\s\S]*launcher\(&node[\s\S]*command\.spawn\(\)[\s\S]*process_job\.assign_child\(&child\)[\s\S]*launch_gate\.release\(\)[\s\S]*SidecarProcess::from_gated\(child, process_job\)/,
    "the sidecar cannot execute Node before its launcher is assigned to the job",
  );
  assert.match(
    launcher,
    /run_gated_child_if_requested\(\)[\s\S]{0,200}std::process::exit\(code\)/,
    "the private launch gate runs before Tauri initializes",
  );
  assert.match(
    launcher,
    /process[\s\S]{0,120}\.job[\s\S]{0,120}\.terminate\(\)/,
    "sidecar shutdown terminates the complete job",
  );
  assert.match(
    pty,
    /ProcessJob::new\(\)[\s\S]*ProcessLaunchGate::new\(\)[\s\S]*CommandBuilder::from_argv\(launcher\.into_argv\(\)\)[\s\S]*assign_pid\(pid\)[\s\S]*launch_gate\.release\(\)[\s\S]*process_job,/,
    "PTY shells cannot execute before their gated launcher is job-owned",
  );
  assert.match(
    pty,
    /pub fn terminate_all_owned_processes\(\)[\s\S]{0,700}session\.process_job\.terminate\(\)/,
    "Windows close terminates PTY jobs without waiting on ConPTY",
  );
  assert.doesNotMatch(
    pty.match(/pub fn terminate_all_owned_processes\(\)[\s\S]*?\n\}/)?.[0] ?? "",
    /sessions\.clear\(\)|remove\(/,
    "the native close callback must not drop ConPTY masters",
  );
  assert.match(
    launcher,
    /fn sidecar_state_terminates_root_and_descendant_within_deadline\(\)/,
    "behavioral coverage must exercise the real sidecar state cleanup path",
  );
  assert.doesNotMatch(
    launcher,
    /Command::new\(windows_system32_binary\("taskkill\.exe"\)\)/,
    "Windows shutdown must not depend on taskkill",
  );
});

test("Windows native Rust regression filters are isolated and cannot pass with zero tests", async () => {
  const [validation, release, nativeAction] = await Promise.all(
    [
      "../.github/workflows/full-validation.yml",
      "../.github/workflows/release.yml",
      "../.github/actions/validate-windows-native/action.yml",
    ].map((file) => readFile(new URL(file, import.meta.url), "utf8")),
  );
  const windowsNativeJob = getWorkflowJob(validation, "windows-native");
  const releaseNativeJob = getWorkflowJob(release, "release-windows-native");
  for (const [name, job] of [["windows-native", windowsNativeJob], ["release-windows-native", releaseNativeJob]]) {
    assertWindowsOnlyJob(job, name);
    assert.equal(
      job.match(/^ {6}- uses: \.\/\.workflow-tooling\/\.github\/actions\/validate-windows-native$/gm)?.length,
      1,
      `${name} must run the shared native validation action exactly once`,
    );
  }
  assert.match(nativeAction, /^  using: composite$/m);
  for (const expected of WINDOWS_CANDIDATE_RUST_STEPS) assertWindowsNativeRustStep(windowsNativeJob, expected);
  for (const expected of WINDOWS_SHARED_RUST_STEPS) assertWindowsNativeRustStep(nativeAction, expected);

  // This filter is cfg-disabled on Windows even when a job completes with
  // zero tests, so pin its absence in both native jobs, the action, and runtime.
  assert.match(getWorkflowJob(validation, "runtime"), /uses: \.\/\.github\/workflows\/sidecar-qualification\.yml/);
  const qualification = await readFile(new URL("../.github/workflows/sidecar-qualification.yml", import.meta.url), "utf8");
  const sidecarRuntimeJob = getWorkflowJob(qualification, "runtime");
  for (const [name, job] of [
    ["windows-native", windowsNativeJob],
    ["release-windows-native", releaseNativeJob],
    ["validate-windows-native", nativeAction],
    ["runtime", sidecarRuntimeJob],
  ]) {
    assert.doesNotMatch(
      job,
      /dropping_application_cleanup_guard_stops_and_reaps_sidecar/,
      `Windows CI must not silently pass a cleanup filter that is cfg-disabled on Windows (${name})`,
    );
  }

  // The archive extraction test deliberately stays behind the bundle build:
  // extracts_the_built_windows_archive_when_available returns early when
  // resources/server-archive is absent, so running it in the bundle-less job
  // would pass while testing nothing.
  assert.match(
    sidecarRuntimeJob,
    /^\s+- name: Test Windows sidecar cache extraction$/m,
    "sidecar archive extraction must stay in the job that builds the archive",
  );
  assert.doesNotMatch(
    windowsNativeJob + releaseNativeJob + nativeAction,
    /sidecar_archive/,
    "sidecar archive extraction must not move to a bundle-less job, where it would silently test nothing",
  );
});

test("Rust mobile access-token coverage follows extracted lifecycle tests", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/full-validation.yml", import.meta.url),
    "utf8",
  );
  const cargoCheckJob = getWorkflowJob(workflow, "rust");

  assert.match(
    cargoCheckJob,
    /cargo test --locked(?:\r?\n|$)/,
    "candidate Rust validation must run the full library suite, including persisted mobile-token lifecycle coverage",
  );
});

test("mobile startup remains available after native-host extraction", async () => {
  const [nativeHost, setup] = await Promise.all([
    readFile(new URL("./src/lib.rs", import.meta.url), "utf8"),
    readFile(new URL("./src/tauri_setup.rs", import.meta.url), "utf8"),
  ]);

  assert.match(nativeHost, /\nmod tauri_setup;/);
  assert.doesNotMatch(nativeHost, /#\[cfg\(desktop\)\]\s*\nmod tauri_setup;/);
  assert.match(setup, /#\[cfg_attr\(mobile, tauri::mobile_entry_point\)\]\r?\npub fn run\(\)/);
});

test("Windows close watchdog helper follows extracted lifecycle tests", async () => {
  const lifecycleTests = await readNativeHost("app_lifecycle_tests.rs");

  assert.match(
    lifecycleTests,
    /"--exact",\s*"app_lifecycle_tests::windows_close_watchdog_helper_process"/,
    "the close-deadline test must spawn its retained watchdog helper by its extracted module path",
  );
});

test("Windows conformance runs the native harness parser and DryRun fixture", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/full-validation.yml", import.meta.url),
    "utf8",
  );
  const { SUITES } = await import(new URL("../scripts/run-tests.mjs", import.meta.url));
  const conformanceJob = getWorkflowJob(workflow, "runtime");
  assert.match(conformanceJob, /full: true/);
  assert.match(conformanceJob, /platform: \$\{\{ matrix\.os \}\}/);
  const qualification = await readFile(new URL("../.github/workflows/sidecar-qualification.yml", import.meta.url), "utf8");
  const conformanceStep = getNamedWorkflowStep(
    getWorkflowJob(qualification, "runtime"),
    "Run cross-environment conformance",
  );
  const harnessTest = "scripts/windows-native-browser-regression.test.mjs";

  assert.match(
    conformanceJob,
    /^\s+os: \[ubuntu-24\.04, windows-latest, macos-15\]$/m,
    "candidate conformance must retain Linux, Windows, and macOS runners",
  );
  assert.match(conformanceStep, /^\s+run: pnpm test:conformance$/m);
  assert.deepEqual(
    Object.entries(SUITES).flatMap(([suite, files]) =>
      files.flatMap((file) => (file === harnessTest ? [suite] : [])),
    ),
    ["conformance"],
    "the native harness fixture must run once in conformance and nowhere else",
  );
});

test("Windows release reports and enforces bounded MSI tables", async () => {
  const [workflow, budget] = await Promise.all([
    readFile(new URL("../.github/workflows/release.yml", import.meta.url), "utf8"),
    readFile(new URL("../scripts/windows-msi-budget.ps1", import.meta.url), "utf8"),
  ]);

  assert.match(workflow, /Measure and enforce Windows MSI budget/);
  assert.match(workflow, /windows-msi-metrics\.json/);
  for (const table of ["File", "Component", "CreateFolder", "Directory"]) {
    assert.match(budget, new RegExp("FROM `" + table + "`"), `budget must inspect MSI ${table} rows`);
  }
  for (const [metric, limit] of Object.entries({
    fileRows: 741,
    componentRows: 746,
    createFolderRows: 741,
    directoryRows: 88,
  })) {
    assert.match(
      budget,
      new RegExp(`${metric} = ${limit}`),
      `${metric} must stay pinned to the independently measured v0.2.2 Kokoro baseline`,
    );
  }
  assert.doesNotMatch(
    budget,
    /\$rowBudget\s*=/,
    "unlike table sizes must not share one cap that leaves hidden slack",
  );
  assert.match(budget, /rowBaselines = \$rowBaselines/);
  assert.match(budget, /\$expected = \[int\]\$rowBaselines\[\$metric\]/);
  assert.match(budget, /\$actual = \[int\]\$metrics\[\$metric\]/);
  assert.match(
    budget,
    /if \(\$actual -ne \$expected\)/,
    "every MSI table must equal its independently measured baseline",
  );
  assert.match(
    budget,
    /\$violations \+= "\$metric expected \$expected; found \$actual"/,
    "baseline drift must report both the expected and actual row count",
  );
  assert.match(
    budget,
    /\$rowInspectionLimit = 4096/,
    "diagnostics must inspect beyond the release budget without becoming unbounded",
  );
  assert.doesNotMatch(
    budget,
    /while \(\$count -le \$rowBudget\)/,
    "the measured row count must not be the budget-plus-one overflow sentinel",
  );
  assert.match(budget, /\$count -gt \$rowInspectionLimit/);
  assert.match(budget, /fileEntries = @\(\$fileEntries\)/);
  assert.match(budget, /componentEntries = @\(\$componentEntries\)/);
  assert.match(budget, /createFolderEntries = @\(\$createFolderEntries\)/);
  assert.match(budget, /directoryEntries = @\(\$directoryEntries\)/);
  assert.match(budget, /schemaVersion = 2/);
  assert.match(budget, /\$byteBudget = 256MB/);
  assert.match(budget, /expected exactly one server\.tar\.zst File row/);
  assert.doesNotMatch(
    workflow,
    /softprops\/action-gh-release/,
    "manual recovery must upload exact-tag assets without a branch-ref release mutation",
  );
  for (const asset of [
    /gh release upload "\$RELEASE_TAG" "\$\{UPLOAD_FILES\[@\]\}" --clobber/,
    /gh release upload "\$RELEASE_TAG" _release\/SHA256SUMS --clobber/,
    /gh release upload "\$RELEASE_TAG" latest\.json --clobber/,
  ]) {
    assert.match(workflow, asset);
  }
  assert.match(
    workflow,
    /- name: Claim the release for the macOS upload[\s\S]*- name: Upload macOS DMG to GitHub Release/,
    "the macOS legs upload to the release release-object made instead of racing to create one (#6248)",
  );
  assert.match(workflow, /windows_diagnostics_only:/);
  assert.match(workflow, /Validate Windows diagnostics mode/);
  const publishStart = workflow.indexOf("- name: Publish verified signed Windows MSI");
  const signStart = workflow.indexOf("- name: Sign Linux/Windows updater artifact");
  assert.ok(publishStart >= 0 && signStart > publishStart);
  const publishBlock = workflow.slice(publishStart, signStart);
  assert.match(
    publishBlock,
    /!inputs\.windows_diagnostics_only/,
    "a Windows diagnostics run must not publish the measured MSI",
  );
  const signEnd = workflow.indexOf("- name: Strip bundled GLib/libmount from AppImage");
  const signBlock = workflow.slice(signStart, signEnd);
  assert.match(
    signBlock,
    /!inputs\.windows_diagnostics_only/,
    "a Windows diagnostics run must not upload an updater signature",
  );
  const checksumsStart = workflow.indexOf("\n  checksums:");
  const updaterManifestStart = workflow.indexOf("\n  updater-manifest:");
  const checksumsHeader = workflow.slice(checksumsStart, workflow.indexOf("\n    steps:", checksumsStart));
  const updaterManifestHeader = workflow.slice(
    updaterManifestStart,
    workflow.indexOf("\n    steps:", updaterManifestStart),
  );
  assert.match(checksumsHeader, /!inputs\.windows_diagnostics_only/);
  assert.match(updaterManifestHeader, /!inputs\.windows_diagnostics_only/);
  assert.match(
    workflow,
    /Build Windows MSI without publishing[\s\S]*Measure and enforce Windows MSI budget[\s\S]*Publish verified signed Windows MSI/,
    "the MSI must pass its budget before it becomes a release asset",
  );
  const buildOnlyStart = workflow.indexOf("- name: Build Windows MSI without publishing");
  const budgetStart = workflow.indexOf("- name: Measure and enforce Windows MSI budget");
  const windowsBuildBlock = workflow.slice(buildOnlyStart, budgetStart);
  assert.doesNotMatch(
    windowsBuildBlock,
    /tagName:|releaseName:|releaseId:/,
    "the pre-budget Windows build must not give tauri-action release upload inputs",
  );
  const linuxBuildStart = workflow.indexOf("- name: Build Linux AppImage without publishing");
  assert.ok(linuxBuildStart >= 0 && linuxBuildStart < buildOnlyStart);
  assert.doesNotMatch(
    workflow.slice(linuxBuildStart, buildOnlyStart),
    /tagName:|releaseName:|releaseId:/,
    "the Linux build must not give tauri-action inputs that create a release (#6248)",
  );
});

test("release builds require the configured OpenCoven X app before platform builds", async () => {
  const workflow = await readFile(new URL("../.github/workflows/release.yml", import.meta.url), "utf8");
  const buildJob = getWorkflowJob(workflow, "build");
  const xAppConfiguration = getNamedWorkflowStep(buildJob, "Require OpenCoven X app configuration");

  assert.match(
    buildJob,
    /^    env:\n      COVEN_CAVE_X_PRODUCTION_CLIENT_ID: \$\{\{ vars\.COVEN_CAVE_X_PRODUCTION_CLIENT_ID \}\}$/m,
    "every release platform leg must receive the repository X app client ID",
  );
  assert.match(xAppConfiguration, /^\s+run: node scripts\/check-x-app-release\.mjs$/m);
  const guardIndex = buildJob.indexOf("- name: Require OpenCoven X app configuration");
  for (const platformBuildStep of [
    "Build Linux AppImage without publishing",
    "Build Windows MSI without publishing",
    "Build macOS DMG with custom release script",
  ]) {
    const platformBuildIndex = buildJob.indexOf(`- name: ${platformBuildStep}`);
    assert.ok(
      guardIndex >= 0 && platformBuildIndex > guardIndex,
      `the X app guard must run before ${platformBuildStep}`,
    );
  }
});

test("Windows upgrade diagnostics preserve the legacy-bridge evidence", async () => {
  const [harness, fixtureTest, workflow, changelog, guide] = await Promise.all([
    readFile(new URL("../scripts/windows-upgrade-diagnostics.ps1", import.meta.url), "utf8"),
    readFile(new URL("../scripts/windows-upgrade-diagnostics.test.ps1", import.meta.url), "utf8"),
    readFile(new URL("../.github/workflows/release.yml", import.meta.url), "utf8"),
    readFile(new URL("../CHANGELOG.md", import.meta.url), "utf8"),
    readFile(new URL("../docs/windows-upgrade-benchmark.md", import.meta.url), "utf8"),
  ]);

  assert.match(harness, /ParameterSetName = "Fixture"/);
  assert.match(harness, /CandidateMsiPath[\s\S]*CandidateUrl/);
  assert.match(harness, /AllowInstall/);
  assert.match(harness, /Live installation requires -ExpectedFromVersion and -ExpectedToVersion/);
  assert.match(harness, /Get-FileHash[\s\S]*SHA256/);
  assert.match(harness, /performanceSamples/);
  assert.match(harness, /Get-WindowsInstallerEvents/);
  assert.match(harness, /Microsoft-Windows-RestartManager/);
  assert.match(harness, /processSnapshots/);
  assert.match(harness, /sidecarReadyAtUtc[\s\S]*interactiveReadyAtUtc/);
  assert.match(harness, /"\/L\*V"/);
  assert.match(harness, /forcedInstallerTermination = \$false/);
  assert.doesNotMatch(
    harness,
    /Stop-Process|\.Kill\(/,
    "the timeout path must leave Windows Installer in control of completion or rollback",
  );
  assert.match(fixtureTest, /legacy-expanded-msi-bridge/);
  assert.match(fixtureTest, /msiLog\.actions/);
  const windowsNativeJob = getWorkflowJob(workflow, "release-windows-native");
  assertWindowsOnlyJob(windowsNativeJob, "release-windows-native");
  const diagnosticsStep = getNamedWorkflowStep(
    windowsNativeJob,
    "Test Windows upgrade diagnostics fixture",
  );
  assert.match(diagnosticsStep, /^\s+shell: powershell$/m);
  assert.match(
    diagnosticsStep,
    /^\s+run: \.\\scripts\\windows-upgrade-diagnostics\.test\.ps1$/m,
  );
  assert.match(changelog, /\[0\.0\.173\][\s\S]*#2911/);
  assert.match(changelog, /v0\.0\.172.*v0\.0\.173 is the one-time legacy bridge/);
  assert.match(guide, /archive-to-archive/);
  assert.match(guide, /does not uninstall the product, delete[\s\S]*application data/);
});

test("packaged app does not override Coven workspace with OpenClaw workspace", async () => {
  const launcher = await readNativeHost("sidecar_startup.rs");

  assert.doesNotMatch(
    launcher,
    /cmd\.env\("WORKSPACE_ROOT"/,
    "packaged sidecar must not set WORKSPACE_ROOT; Coven workspace should default to ~/.coven",
  );
});

test("packaged sidecar bootstraps mobile handoff tokens", async () => {
  const launcher = await readNativeHost("sidecar_startup.rs");

  assert.match(
    launcher,
    /\.env\("COVEN_CAVE_ACCESS_TOKEN", &mobile_access_token\)/,
    "packaged sidecar must expose a per-launch mobile access secret to Next.js",
  );
  assert.match(
    launcher,
    /\?covenCaveToken=\{auth_token\}&coven_access_token=\{mobile_access_token\}/,
    "desktop webview should bootstrap both sidecar auth and mobile access cookies",
  );
});

test("macOS tray exposes quick chat as a separate floating window", async () => {
  const launcher = await readNativeHost("window_geometry.rs", "tauri_setup.rs");

  assert.match(
    launcher,
    /const QUICK_CHAT_WINDOW_LABEL: &str = "quick-chat"/,
    "launcher must use a stable window label for the menubar quick chat",
  );
  assert.match(
    launcher,
    /MenuItem::with_id\(app, "quick_chat", "Quick Chat…"/,
    "tray menu must expose Quick Chat separately from the main app actions",
  );
  assert.match(
    launcher,
    /"quick_chat" => show_quick_chat_from_main\(app\)/,
    "the Quick Chat menu item must resolve the ready main sidecar before opening",
  );
  assert.match(
    launcher,
    /fn quick_chat_url_from_main[\s\S]*trusted_loopback[\s\S]*url\.set_path\("\/quick-chat"\)/,
    "quick chat must not open against the local startup page or an untrusted origin",
  );
  assert.match(
    launcher,
    /WebviewWindowBuilder::new\([\s\S]*QUICK_CHAT_WINDOW_LABEL[\s\S]*WebviewUrl::External\(quick_chat_url\.clone\(\)\)/,
    "quick chat must be its own webview window, not the main window",
  );
  assert.match(
    launcher,
    /const QUICK_CHAT_WIDTH: f64 = 390\.0[\s\S]*const QUICK_CHAT_HEIGHT: f64 = 520\.0/,
    "quick chat dimensions should stay small enough for a menubar panel",
  );
  assert.match(
    launcher,
    /\.inner_size\(QUICK_CHAT_WIDTH, QUICK_CHAT_HEIGHT\)[\s\S]*\.decorations\(false\)[\s\S]*\.always_on_top\(true\)[\s\S]*\.skip_taskbar\(true\)[\s\S]*\.position\(x, y\)/,
    "quick chat window should be a small floating menubar-style panel",
  );
  assert.match(
    launcher,
    /app\.listen\("quick-chat:open-session"/,
    "quick chat should be able to ask the native shell to reveal the full app",
  );
  assert.match(
    launcher,
    /if main_webview_windows\(window\.app_handle\(\)\)\.is_empty\(\)[\s\S]*try_state::<SidecarState>/,
    "the desktop sidecar must be stopped only once no live main window remains (quick chat is not a main window)",
  );
});

test("Windows packaged sidecar starts without a console window", async () => {
  const launcher = await readNativeHost("lib.rs", "sidecar_startup.rs");

  assert.match(
    launcher,
    /std::os::windows::process::CommandExt/,
    "Windows launcher must import CommandExt so sidecar spawn flags are available",
  );
  assert.match(
    launcher,
    /command\.creation_flags\(0x08000000\)/,
    "Windows launcher must use CREATE_NO_WINDOW for the Node sidecar process",
  );
});

test("Windows app-owned console children share the native no-window launcher", async () => {
  const [helper, discovery, shellCommands] = await Promise.all([
    readNativeHost("windows_command.rs"),
    readNativeHost("sidecar_discovery.rs"),
    readNativeHost("shell_open_commands.rs"),
  ]);

  assert.match(
    helper,
    /fn hidden_command[\s\S]*command\.creation_flags\(CREATE_NO_WINDOW\)/,
    "the shared helper must apply CREATE_NO_WINDOW to noninteractive native children",
  );
  assert.match(
    helper,
    /fn hidden_system32_command[\s\S]*windows_system32_binary\(program\)[\s\S]*current_dir\(system32\)/,
    "system children must use absolute System32 programs and a trusted cwd",
  );
  assert.match(
    discovery,
    /fn host_path_binary\(query: &str\)[^{]*\{\s*#\[cfg\(target_os = "windows"\)\]\s*let output = windows_command::hidden_system32_command\("where\.exe"\)\s*\.arg\(query\)/,
    "shared Windows discovery must start an absolute System32 child through the hidden launcher",
  );
  assert.match(discovery, /fn find_node\([^)]*\)[\s\S]*?host_path_binary\("node"\)/);
  assert.match(discovery, /fn find_coven_by_discovery\(\)[\s\S]*?host_path_binary\("coven"\)/);
  assert.match(
    shellCommands,
    /CovenFolderPicker[\s\S]*windows_command::hidden_system32_command\(\s*r"WindowsPowerShell\\v1\.0\\powershell\.exe",?\s*\)[\s\S]*"-Sta"/,
    "the visible folder picker must suppress only PowerShell's console host and resolve it from System32",
  );
  assert.equal(
    shellCommands.match(/windows_command::hidden_system32_command\("rundll32\.exe"\)/g)?.length,
    2,
    "both URL launchers resolve rundll32 from System32 instead of the working directory",
  );
  assert.doesNotMatch(
    `${discovery}\n${shellCommands}`,
    /(?:Command::new|hidden_command)\("(?:where|powershell|rundll32)\.exe"\)/,
    "console-subsystem discovery, dialog, and protocol hosts cannot use cwd-searchable bare names",
  );
});

test("Windows first launch paints progress and supports recovery while the sidecar starts", async () => {
  const [launcher, startupPage] = await Promise.all([
    readNativeHost(
      "tauri_setup.rs",
      "sidecar_startup.rs",
      "sidecar_supervisor.rs",
      "sidecar_lifecycle.rs",
    ),
    readFile(new URL("./frontend-stub/startup.html", import.meta.url), "utf8"),
    access(new URL("./frontend-stub/cave-icon.png", import.meta.url)),
  ]);

  assert.match(
    launcher,
    /WebviewUrl::App\("startup\.html"\.into\(\)\)/,
    "Windows release startup must create a local window before runtime preparation",
  );
  assert.match(
    launcher,
    /thread::Builder::new\(\)[\s\S]*coven-sidecar-startup[\s\S]*start_sidecar_runtime/,
    "runtime preparation and sidecar readiness must run off the UI thread",
  );
  assert.match(
    launcher,
    /retry_sidecar_startup[\s\S]*cancel_sidecar_startup/,
    "startup must expose retry and cancellation commands",
  );
  assert.match(
    launcher,
    /window\.location\.replace\(/,
    "readiness must replace startup.html in session history so history.back() cannot return to the splash screen",
  );
  assert.match(
    launcher,
    /spawn_sidecar_startup\(\s*app\.handle\(\)\.clone\(\),\s*startup_control,\s*NativeStartupTerminalPolicy::RecordAtLifecycleTerminal,\s*"sidecar-startup",\s*1,\s*\)\?;\s*spawn_sidecar_supervisor\(app\.handle\(\)\.clone\(\)\)/,
    "Windows must start post-ready supervision beside the startup owner",
  );
  assert.match(
    launcher,
    /spawn_sidecar_startup\(\s*app\.clone\(\),\s*Arc::clone\(control\.inner\(\)\),\s*sidecar_startup::NativeStartupTerminalPolicy::DeferredToSupervisor,\s*"sidecar-recovery",\s*attempt,\s*\)/,
    "automatic Windows recovery must reuse SidecarStartupControl and carry its attempt identity",
  );
  assert.match(
    launcher,
    /recovery_observation\(\s*recovery_pending,\s*sidecar_liveness\(&app\),\s*startup_in_progress\(&app\)/,
    "the supervisor must wait for an owned startup and observe the resulting child",
  );
  assert.match(
    launcher,
    /stop_after_startup_attempt\(\)/,
    "failed Windows startup workers must wait for the liveness probe and release their process job",
  );
  assert.match(
    launcher,
    /refreshed_sidecar_window_url[\s\S]*QUICK_CHAT_WINDOW_LABEL,\s*CHAT_WINDOW_LABEL/,
    "sidecar recovery must rotate auth for already-open auxiliary windows",
  );
  assert.match(
    launcher,
    /supervisor\.request_stop\(\)[\s\S]*control\.request_shutdown\(\)/,
    "Windows shutdown must stop supervision before cancelling startup and the process job",
  );
  assert.match(
    launcher,
    /GET \/api\/app\/native-readiness HTTP\/1\.1[\s\S]*x-coven-cave-token: \{auth_token\}/,
    "native readiness must authenticate an end-to-end API handshake before navigation",
  );
  assert.match(
    launcher,
    /readiness\.protocol\.name != "coven-cave-native-readiness"[\s\S]*readiness\.version != env!\("CARGO_PKG_VERSION"\)/,
    "native readiness must verify protocol and packaged runtime compatibility",
  );
  assert.match(
    startupPage,
    /role="progressbar"[\s\S]*aria-live="polite"/,
    "startup page must expose accessible progress",
  );
  assert.match(
    startupPage,
    /<img[^>]+src="\.\/cave-icon\.png"[^>]+alt="CovenCave"/,
    "startup page must render the packaged CovenCave logo instead of the placeholder mark",
  );
  assert.match(
    startupPage,
    /sidecar-startup-progress/,
    "startup page must listen for native phase changes",
  );
  assert.match(
    startupPage,
    /Startup diagnostics[\s\S]*retry_sidecar_startup/,
    "startup failures must surface diagnostics and an in-window retry",
  );
});

test("Windows startup page keeps the status line short and follows the system theme (#5970)", async () => {
  const startupPage = await readFile(
    new URL("./frontend-stub/startup.html", import.meta.url),
    "utf8",
  );

  assert.match(
    startupPage,
    /color-scheme: dark light/,
    "the page must follow the system color scheme like the native title bar above it",
  );
  assert.match(
    startupPage,
    /@media \(prefers-color-scheme: light\)/,
    "the page needs a light palette, not a forced dark one",
  );
  assert.match(
    startupPage,
    /@media \(prefers-reduced-motion: reduce\)[\s\S]*transition: none/,
    "progress motion must honour reduced-motion",
  );
  assert.match(
    startupPage,
    /function summarize\(message\)[\s\S]*split\(\/\\n\\s\*\\n\/, 1\)/,
    "a failure's first paragraph is the status line; the bounded output tail belongs in diagnostics",
  );
  assert.match(
    startupPage,
    /phase\.textContent = failed \? summarize\(message\) : message/,
    "the live status line must never carry the raw sidecar output",
  );
  assert.match(
    startupPage,
    /-webkit-line-clamp: 3/,
    "the status line is clamped so Retry stays in reach",
  );
  assert.match(
    startupPage,
    /id="copy"[^>]*>Copy details<\/button>/,
    "failure diagnostics offer a copy action for bug reports",
  );
  assert.match(
    startupPage,
    /Closing this window quits CovenCave/,
    "the failure state must say that closing the window quits, since Windows has no close-to-tray",
  );
  assert.equal(
    (startupPage.match(/Preparing CovenCave…/g) ?? []).length,
    2,
    "the initial and fallback status strings are one string, in markup and script",
  );
  assert.doesNotMatch(
    startupPage,
    /Preparing startup…|>Preparing CovenCave</,
    "no second spelling of the first phase remains",
  );
});

test("macOS release signing includes nested executables like bundled Node", async () => {
  const releaseScript = await readFile(
    new URL("../scripts/release.sh", import.meta.url),
    "utf8",
  );

  assert.match(
    releaseScript,
    /-perm \+111/,
    "release signing must include executable files, not only dylib/so/node modules",
  );
});

test("macOS release signing preserves bundled Node JIT entitlement", async () => {
  const [releaseScript, nodeEntitlements] = await Promise.all([
    readFile(new URL("../scripts/release.sh", import.meta.url), "utf8"),
    readFile(new URL("./entitlements/node.plist", import.meta.url), "utf8"),
  ]);

  assert.match(
    releaseScript,
    /NODE_ENTITLEMENTS=/,
    "release signing must have a dedicated entitlement file for the bundled Node runtime",
  );
  assert.match(
    releaseScript,
    /--entitlements "\$NODE_ENTITLEMENTS"/,
    "bundled Node must be re-signed with its JIT entitlements instead of plain hardened runtime",
  );
  assert.match(
    nodeEntitlements,
    /com\.apple\.security\.cs\.allow-jit/,
    "Node needs allow-jit under hardened runtime or V8 crashes before the sidecar can bind",
  );
  assert.match(
    nodeEntitlements,
    /com\.apple\.security\.cs\.allow-unsigned-executable-memory/,
    "Node needs executable memory permission under hardened runtime for V8-generated code",
  );
});

test("macOS updater tarball ships no AppleDouble entries (v0.0.167 'app is damaged' regression)", async () => {
  const releaseScript = await readFile(
    new URL("../scripts/release.sh", import.meta.url),
    "utf8",
  );

  // macOS bsdtar embeds xattrs/resource forks as `._*` sidecar entries by
  // default. The Tauri updater's Rust extractor materializes those as literal
  // files INSIDE the swapped-in .app, invalidating the code seal — Gatekeeper
  // then rejects the update with "CovenCave is damaged and can't be opened".
  assert.match(
    releaseScript,
    /COPYFILE_DISABLE=1 tar --no-mac-metadata --no-xattrs -czf "\$UPDATER_TARBALL"/,
    "the updater tarball must be created without AppleDouble/xattr metadata",
  );
  // bsdtar hides AppleDouble entries from listings and re-merges them on
  // extract, so the gate must round-trip through a metadata-naive extractor
  // (python tarfile — same literal behavior as the updater's Rust extractor).
  assert.match(
    releaseScript,
    /python3 - "\$UPDATER_TARBALL" "\$probe_dir"/,
    "the release script must extract the tarball with a metadata-naive extractor",
  );
  assert.match(
    releaseScript,
    /find "\$probe_dir" -name '\._\*' -print -quit/,
    "the release script must refuse to ship a tarball that materializes AppleDouble files",
  );
  assert.match(
    releaseScript,
    /codesign --verify --deep --strict "\$probe_dir\/CovenCave\.app"/,
    "the release script must round-trip the tarball and re-verify the extracted app's code seal",
  );
});


test("Windows setup errors are handled inside Tauri's callback before returning", async () => {
  const setup = await readFile(new URL("./src/tauri_setup.rs", import.meta.url), "utf8");
  assert.match(setup, /let setup_result = \(\|\| -> Result<\(\), Box<dyn std::error::Error>>/);
  assert.match(setup, /if let Err\(error\) = &setup_result[\s\S]*?shutdown_owned_processes\(app.handle\(\)\)[\s\S]*?fatal_exit\(&message\)/);
  const lifecycle = await readFile(new URL("./src/platform_lifecycle.rs", import.meta.url), "utf8");
  assert.match(lifecycle, /MessageBoxW/);
});


test("Windows relaunch uses a per-port main-window marker before refusal", async () => {
  const lifecycle = await readFile(new URL("./src/platform_lifecycle.rs", import.meta.url), "utf8");
  const mainWindow = await readFile(new URL("./src/main_window.rs", import.meta.url), "utf8");
  assert.match(lifecycle, /focus_existing_port_owner\(port, pid\)/);
  assert.match(mainWindow, /mark_main_window_port/);
});


test("Windows fatal dialogs run outside the exiting host", async () => {
  const lifecycle = await readFile(new URL("./src/platform_lifecycle.rs", import.meta.url), "utf8");
  const setup = await readFile(new URL("./src/tauri_setup.rs", import.meta.url), "utf8");
  assert.match(lifecycle, /spawn_fatal_dialog_helper\(msg\)/);
  assert.ok(setup.indexOf("run_fatal_dialog_helper_if_requested") < setup.indexOf("tauri::generate_context!"));
});

test("Windows startup PRs compile native code without release authority", async () => {
  const workflow = await readFile(new URL("../.github/workflows/windows-startup.yml", import.meta.url), "utf8");
  assert.match(workflow, /pull_request:\n    branches: \[main\]/);
  assert.match(workflow, /'src-tauri\/\*\*'/);
  assert.match(workflow, /permissions:\n  contents: read/);
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /runs-on: windows-latest/);
  assert.match(workflow, /timeout-minutes: 20/);
  assert.match(workflow, /cargo build --manifest-path src-tauri\/Cargo.toml --locked --bin app/);
  assert.match(workflow, /COVEN_STARTUP_DIALOG_TEST_EXE/);
  for (const { filter } of WINDOWS_CANDIDATE_RUST_STEPS) {
    assert.ok(workflow.includes(`Invoke-NativeTest '${filter}' 1 -Exact`), filter);
  }
  assert.match(workflow, /Invoke-NativeTest 'sidecar_diagnostics::tests' 9/);
  // Runtime generation retention (#5981) must run on Windows for every PR.
  assert.match(workflow, /Invoke-NativeTest 'sidecar_archive::tests' 24/);
  assert.match(workflow, /Invoke-NativeTest 'sidecar_runtime_retention::tests' 5/);
  // Closing Cave leaves only the shared Coven service running (#7281).
  assert.match(workflow, /Invoke-NativeTest 'windows_process_job::outside_job_tests' 3/);
  // Declined or failed msiexec recovery (#5981) must compile and run on Windows for every PR.
  assert.match(workflow, /Invoke-NativeTest 'windows_update_recovery::tests' 7/);
  assert.match(workflow, /Invoke-NativeTest 'windows_folder_confirmation::tests' 4/);
  assert.match(workflow, /--coven-confirm-project-folder[^\n]*\n\s*if \(\$LASTEXITCODE -ne 2\) \{ throw/);
  assert.match(workflow, /if \(\$testExitCode -ne 0\) \{ throw/);
  assert.match(workflow, /if \(\(\$output -join "`n"\) -notmatch \$summary\) \{ throw/);
  assert.doesNotMatch(workflow, /pull_request_target|secrets:|contents: write|workflow_dispatch|release\.yml|release-candidate\.yml/);
});

test("Windows window placement covers packaged and development startup with native regression gates", async () => {
  const setup = await readFile(new URL("./src/tauri_setup.rs", import.meta.url), "utf8");
  const policy = await readFile(new URL("./src/window_placement.rs", import.meta.url), "utf8");
  const workflow = await readFile(new URL("../.github/workflows/windows-startup.yml", import.meta.url), "utf8");
  assert.equal(setup.match(/windows_window_state::initialize\(&window\)\?/g)?.length, 2);
  assert.match(setup, /windows_window_state::on_event\(window, event\)/);
  assert.match(policy, /pixels\(1320\.0\), pixels\(820\.0\)/);
  assert.match(policy, /pixels\(960\.0\)\.min\(available\.0\)/);
  assert.match(policy, /pixels\(600\.0\)\.min\(available\.1\)/);
  for (const [filter, count] of [["window_placement::tests", 14], ["windows_window_state::tests", 5], ["windows_tray::tests", 2]]) {
    assert.ok(workflow.includes(`Invoke-NativeTest '${filter}' ${count}`), filter);
  }
});
