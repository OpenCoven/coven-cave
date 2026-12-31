import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const defaultCapability = JSON.parse(readFileSync(new URL("../capabilities/default.json", import.meta.url), "utf8"));
const browserChildReportingCapability = JSON.parse(
  readFileSync(new URL("../capabilities/browser-child-reporting.json", import.meta.url), "utf8"),
);
const loopbackBrowserCapability = JSON.parse(
  readFileSync(new URL("../capabilities/loopback-browser.json", import.meta.url), "utf8"),
);
const loopbackMainEventsCapability = JSON.parse(
  readFileSync(new URL("../capabilities/loopback-main-events.json", import.meta.url), "utf8"),
);
const loopbackWindowDragCapability = JSON.parse(
  readFileSync(new URL("../capabilities/loopback-window-drag.json", import.meta.url), "utf8"),
);
const loopbackChatWindowCapability = JSON.parse(
  readFileSync(new URL("../capabilities/loopback-chat-window.json", import.meta.url), "utf8"),
);
const loopbackChatWindowLaunchCapability = JSON.parse(
  readFileSync(new URL("../capabilities/loopback-chat-window-launch.json", import.meta.url), "utf8"),
);
const loopbackWindowControlsCapability = JSON.parse(
  readFileSync(new URL("../capabilities/loopback-window-controls.json", import.meta.url), "utf8"),
);
const loopbackUpdaterCapability = JSON.parse(
  readFileSync(new URL("../capabilities/loopback-updater.json", import.meta.url), "utf8"),
);
const loopbackSpeechCapability = JSON.parse(
  readFileSync(new URL("../capabilities/loopback-speech.json", import.meta.url), "utf8"),
);
const loopbackMicrophoneCapability = JSON.parse(
  readFileSync(new URL("../capabilities/loopback-microphone.json", import.meta.url), "utf8"),
);
const loopbackXOAuthCapability = JSON.parse(
  readFileSync(new URL("../capabilities/loopback-x-oauth.json", import.meta.url), "utf8"),
);
const loopbackWindowsRecoveryCapability = JSON.parse(
  readFileSync(new URL("../capabilities/loopback-windows-recovery.json", import.meta.url), "utf8"),
);
const loopbackUpdateLinksCapability = JSON.parse(
  readFileSync(new URL("../capabilities/loopback-update-links.json", import.meta.url), "utf8"),
);
const defaultPermissions = readFileSync(new URL("./default.toml", import.meta.url), "utf8");
const commandPermissions = readFileSync(new URL("./pty.toml", import.meta.url), "utf8");
const speechPermissions = readFileSync(new URL("./speech.toml", import.meta.url), "utf8");
const microphonePermissions = readFileSync(new URL("./microphone.toml", import.meta.url), "utf8");
const reachabilityPermissions = readFileSync(new URL("./desktop-reachability.toml", import.meta.url), "utf8");
const reliabilityPermissions = readFileSync(new URL("./reliability.toml", import.meta.url), "utf8");
const offlineCachePermissions = readFileSync(new URL("./offline-cache.toml", import.meta.url), "utf8");
const browserRust = readFileSync(new URL("../src/browser.rs", import.meta.url), "utf8");
const browserCommandsRust = readFileSync(new URL("../src/browser_commands.rs", import.meta.url), "utf8");
const browserEventsRust = readFileSync(new URL("../src/browser_events.rs", import.meta.url), "utf8");
const mainWindowRust = readFileSync(new URL("../src/main_window.rs", import.meta.url), "utf8");
const ptyRust = readFileSync(new URL("../src/pty.rs", import.meta.url), "utf8");
const sidecarStartupRust = readFileSync(new URL("../src/sidecar_startup.rs", import.meta.url), "utf8");
const tauriSetupRust = readFileSync(new URL("../src/tauri_setup.rs", import.meta.url), "utf8");
const microphoneRust = readFileSync(new URL("../src/microphone.rs", import.meta.url), "utf8");
const nativeSttTs = readFileSync(new URL("../../src/lib/voice/native-stt.ts", import.meta.url), "utf8");
const microphoneAccessTs = readFileSync(new URL("../../src/lib/voice/microphone-access.ts", import.meta.url), "utf8");
const browserPane = readFileSync(new URL("../../src/components/browser-pane.tsx", import.meta.url), "utf8");
const bottomTerminal = readFileSync(new URL("../../src/components/bottom-terminal.tsx", import.meta.url), "utf8");
const shellTsx = readFileSync(new URL("../../src/components/shell.tsx", import.meta.url), "utf8");
const trayQuickChat = readFileSync(new URL("../../src/components/tray-quick-chat.tsx", import.meta.url), "utf8");
const updateAvailable = readFileSync(new URL("../../src/components/update-available.tsx", import.meta.url), "utf8");
const sidecarRecovery = readFileSync(new URL("../../src/components/sidecar-recovery.tsx", import.meta.url), "utf8");
const shellOpenCommandsRust = readFileSync(new URL("../src/shell_open_commands.rs", import.meta.url), "utf8");
const managedMainWebviews = ["main"];

const requiredPermissionIds = [
  "allow-pty-start",
  "allow-pty-write",
  "allow-pty-resize",
  "allow-pty-stop",
  "allow-pty-list",
  "allow-pty-diagnose",
  "allow-browser-navigate",
  "allow-browser-set-bounds",
  "allow-browser-hide",
  "allow-browser-close",
  "allow-browser-deactivate-all",
  "allow-browser-close-all",
  "allow-browser-reload",
  "allow-browser-read-selection",
  "allow-browser-take-picture",
  "allow-shell-open",
  "allow-open-x-oauth-url",
  "allow-open-update-release-url",
  "allow-sidecar-startup-status",
  "allow-retry-sidecar-startup",
  "allow-cancel-sidecar-startup",
  "allow-speech-stt-available",
  "allow-speech-stt-start",
  "allow-speech-stt-finish",
  "allow-speech-stt-stop",
  "allow-desktop-reachability-status",
  "allow-desktop-reachability-configure",
  "allow-record-daemon-reliability-measurement",
  "allow-set-traffic-lights-visible",
  "allow-open-chat-window",
  "allow-set-quick-chat-shortcut",
  "allow-shell-reveal-path",
  "allow-shell-pick-directory",
  "allow-open-tailscale-app",
  "allow-pty-snapshot",
  "allow-offline-cache-read",
  "allow-offline-cache-write",
  "allow-offline-cache-clear",
  "allow-offline-cache-delete",
  "allow-offline-cache-status",
];

const requiredCommands = [
  "pty_start",
  "pty_write",
  "pty_resize",
  "pty_stop",
  "pty_list",
  "pty_diagnose",
  "browser_navigate",
  "browser_set_bounds",
  "browser_hide",
  "browser_close",
  "browser_deactivate_all",
  "browser_close_all",
  "browser_reload",
  "browser_read_selection",
  "browser_take_picture",
  "shell_open",
  "open_x_oauth_url",
  "open_update_release_url",
  "sidecar_startup_status",
  "retry_sidecar_startup",
  "cancel_sidecar_startup",
  "arm_update_install_recovery",
  "disarm_update_install_recovery",
  "update_install_outcome",
  "clear_update_install_outcome",
  "desktop_reachability_status",
  "desktop_reachability_configure",
  "record_daemon_reliability_measurement",
  "set_traffic_lights_visible",
  "open_chat_window",
  "set_quick_chat_shortcut",
  "shell_reveal_path",
  "offline_cache_read",
  "offline_cache_write",
  "offline_cache_clear",
  "offline_cache_delete",
  "offline_cache_status",
];

// Match capability remote URL patterns component-wise, the way Tauri's
// urlpattern crate does for the simple `scheme://host:port/path` + `*` shapes
// this repo uses. Node 24 DOES expose a global URLPattern (verified on 24.13
// and 24.18), but it implements the WHATWG spec rather than Tauri's matcher,
// and what this test asserts is what Tauri will accept — so the hand-rolled
// comparison stays. The previous wording claimed the global was absent: true
// on Node 22, carried forward unchecked when CI moved to 24 in #4033.
// Backslash escapes in patterns (e.g. the IPv6 colons in
// "http://[\:\:1]:*/*") are URLPattern literal escapes — strip them first.
function originMatchesPattern(pattern, origin) {
  const literal = pattern.replace(/\\(.)/g, "$1");
  const parts = /^([a-z][a-z0-9+.-]*|\*):\/\/(\[[^\]]*\]|[^:/]*)(?::([^/]*))?(\/.*)?$/i.exec(literal);
  assert.ok(parts, `unsupported capability URL pattern shape: ${pattern}`);
  const [, scheme, host, port, path] = parts;
  const url = new URL(origin);
  const schemeOk = scheme === "*" || url.protocol === `${scheme.toLowerCase()}:`;
  const hostOk = host === "*" || url.hostname.toLowerCase() === host.toLowerCase();
  const portOk = port === "*" || (port ?? "") === url.port;
  const pathOk = path === undefined || path === "/*" || url.pathname === path;
  return schemeOk && hostOk && portOk && pathOk;
}

function capabilityAllowsOrigin(capability, origin) {
  const patterns = capability.remote?.urls ?? [];
  return patterns.some((pattern) => originMatchesPattern(pattern, origin));
}

function assertCapabilityDoesNotGrant(capability, deniedPermissions) {
  for (const permission of deniedPermissions) {
    assert.equal(
      capability.permissions.includes(permission),
      false,
      `${capability.identifier} must not grant ${permission}`,
    );
  }
}

test("packaged desktop app can use native browser and terminal commands", () => {
  assert.equal(defaultCapability.local, true, "packaged local app origin must receive the default capability");
  assert.deepEqual(defaultCapability.webviews, managedMainWebviews, "default authority must cover only managed main webviews");
  assert.equal(defaultCapability.windows, undefined, "default authority must not cover every child in the main window");
  assert.deepEqual(
    defaultCapability.platforms,
    ["linux", "macOS", "windows"],
    "desktop-only permissions must not leak into mobile Tauri builds",
  );
  assert.ok(defaultCapability.permissions.includes("default"), "default capability should include custom app permissions");

  for (const permissionId of requiredPermissionIds) {
    const escapedPermissionId = permissionId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    assert.match(
      defaultPermissions,
      new RegExp(String.raw`"${escapedPermissionId}"`),
      `${permissionId} must be in default permission group`,
    );
  }

  for (const command of requiredCommands) {
    const escapedCommand = command.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const permissionSource = command.startsWith("desktop_reachability_")
      ? reachabilityPermissions
      : command === "record_daemon_reliability_measurement"
        ? reliabilityPermissions
        : command.startsWith("offline_cache_")
          ? offlineCachePermissions
          : commandPermissions;
    assert.match(
      permissionSource,
      new RegExp(String.raw`commands\.allow\s*=\s*\[[^\]]*"${escapedCommand}"[^\]]*\]`),
      `${command} must have a Tauri allow permission`,
    );
  }
});

test("packaged sidecar loopback origins can use browser commands and main-webview PTY", () => {
  assert.deepEqual(
    loopbackBrowserCapability.webviews,
    managedMainWebviews,
    "loopback browser and PTY controls must be limited to trusted managed-main webviews",
  );
  assert.equal(
    loopbackBrowserCapability.windows,
    undefined,
    "loopback controls must not cover native browser child webviews",
  );
  for (const origin of [
    "http://127.0.0.1:3000/",
    "http://localhost:3000/",
    "http://[::1]:3000/",
    "http://127.0.0.1:64203/",
    "http://localhost:64203/",
    "http://[::1]:64203/",
  ]) {
    assert.equal(
      capabilityAllowsOrigin(defaultCapability, origin),
      false,
      `default capability must not trust loopback origin ${origin}`,
    );
  }

  assert.ok(
    capabilityAllowsOrigin(loopbackBrowserCapability, "http://127.0.0.1:3000/"),
    "dev 127.0.0.1 origin should be allowed restricted browser IPC",
  );
  assert.ok(
    capabilityAllowsOrigin(loopbackBrowserCapability, "http://localhost:3000/"),
    "dev localhost origin should be allowed restricted browser IPC",
  );
  assert.ok(
    capabilityAllowsOrigin(loopbackBrowserCapability, "http://[::1]:3000/"),
    "dev IPv6 loopback origin should be allowed restricted browser IPC",
  );
  assert.ok(
    capabilityAllowsOrigin(loopbackBrowserCapability, "http://127.0.0.1:64203/"),
    "packaged random 127.0.0.1 sidecar port should be allowed restricted browser IPC",
  );
  assert.ok(
    capabilityAllowsOrigin(loopbackBrowserCapability, "http://localhost:64203/"),
    "packaged random localhost sidecar port should be allowed restricted browser IPC",
  );
  assert.ok(
    capabilityAllowsOrigin(loopbackBrowserCapability, "http://[::1]:64203/"),
    "packaged random IPv6 loopback sidecar port should be allowed restricted browser IPC",
  );
  assert.ok(
    loopbackWindowControlsCapability.permissions.includes("allow-set-traffic-lights-visible"),
    "trusted loopback titlebar chrome must be allowed to synchronize native traffic-light visibility",
  );
  assertCapabilityDoesNotGrant(loopbackBrowserCapability, [
    "core:event:allow-listen",
    "core:event:allow-unlisten",
  ]);

  assert.deepEqual(
    loopbackMainEventsCapability.webviews,
    managedMainWebviews,
    "loopback event permissions must be restricted to trusted managed-main webviews",
  );
  for (const permission of ["core:event:allow-listen", "core:event:allow-unlisten"]) {
    assert.ok(
      loopbackMainEventsCapability.permissions.includes(permission),
      `trusted main loopback webview must be allowed to use Tauri event ${permission}`,
    );
  }
  for (const permission of [
    "allow-pty-start",
    "allow-pty-write",
    "allow-pty-resize",
    "allow-pty-stop",
    "allow-pty-list",
    "allow-pty-diagnose",
    "allow-browser-navigate",
    "allow-browser-set-bounds",
    "allow-browser-hide",
    "allow-browser-close",
    "allow-browser-deactivate-all",
    "allow-browser-close-all",
    "allow-browser-reload",
    "allow-browser-read-selection",
    "allow-browser-take-picture",
    "allow-desktop-reachability-status",
    "allow-desktop-reachability-configure",
    "allow-record-daemon-reliability-measurement",
    // A reattached bottom terminal replays its own session's output (#6502).
    "allow-pty-snapshot",
    // The packaged UI is served from the sidecar loopback origin, so the
    // offline cache is unreachable in a real install unless it is granted
    // here as well as in the local default capability.
    "allow-offline-cache-read",
    "allow-offline-cache-write",
    "allow-offline-cache-clear",
    "allow-offline-cache-delete",
    "allow-offline-cache-status",
  ]) {
    assert.ok(
      loopbackBrowserCapability.permissions.includes(permission),
      `loopback-browser should grant packaged sidecar permission ${permission}`,
    );
  }
  assert.equal(
    capabilityAllowsOrigin(loopbackBrowserCapability, "http://example.com:64203/"),
    false,
    "remote non-loopback origins should stay denied",
  );

  assertCapabilityDoesNotGrant(loopbackBrowserCapability, [
    "default",
    "allow-browser-report-title",
    "allow-browser-report-user-navigation",
    "allow-shell-open",
    "allow-sidecar-startup-status",
    "allow-retry-sidecar-startup",
    "allow-cancel-sidecar-startup",
  ]);
});

test("secondary main-window authority is granted only to exact native-registered labels", () => {
  for (const capability of [
    defaultCapability,
    loopbackBrowserCapability,
    loopbackMainEventsCapability,
    loopbackWindowControlsCapability,
    loopbackUpdaterCapability,
    loopbackSpeechCapability,
    loopbackMicrophoneCapability,
    loopbackXOAuthCapability,
    loopbackWindowsRecoveryCapability,
    loopbackUpdateLinksCapability,
  ]) {
    assert.ok(!capability.webviews.includes("main-*"), `${capability.identifier} must not grant wildcard main authority`);
  }
  assert.ok(!loopbackWindowDragCapability.webviews.includes("main-*"));
  assert.match(
    mainWindowRust,
    /registry\.register\(label\)\?;[\s\S]{0,300}grant_secondary_main_window_capabilities\(app, label\)[\s\S]{0,200}registry\.remove\(label\)/,
    "secondary labels must be registered before capability activation and retired if activation fails",
  );
  assert.match(mainWindowRust, /retired_labels\.contains\(label\)[\s\S]{0,200}cannot be reused/);
  assert.match(mainWindowRust, /"webviews": \[label\]/);
  assert.match(mainWindowRust, /"permissions": SECONDARY_MAIN_WINDOW_PERMISSIONS/);
  assert.match(mainWindowRust, /app\.add_capability\(serialized\)/);

  const secondaryPermissions = mainWindowRust.slice(
    mainWindowRust.indexOf("const SECONDARY_MAIN_WINDOW_PERMISSIONS"),
    mainWindowRust.indexOf("];", mainWindowRust.indexOf("const SECONDARY_MAIN_WINDOW_PERMISSIONS")) + 2,
  );
  for (const permission of ["allow-pty-start", "allow-browser-navigate", "core:event:allow-listen", "core:window:allow-is-fullscreen"]) {
    assert.match(secondaryPermissions, new RegExp(`"${permission}"`));
  }
  for (const permission of [
    "updater:default",
    "process:default",
    "allow-open-x-oauth-url",
    "allow-open-update-release-url",
    "allow-arm-update-install-recovery",
    "allow-retry-sidecar-startup",
    "allow-speech-stt-start",
  ]) {
    assert.doesNotMatch(secondaryPermissions, new RegExp(`"${permission}"`));
  }
});

test("a main window is never looked up in a way an open Browser tab breaks", () => {
  // Tauri's `get_webview_window` and `webview_windows` skip a window that holds
  // a second view, so only the single-view auxiliary windows may use them (#7313).
  const sources = new URL("../src/", import.meta.url);
  const unsafe = readdirSync(sources)
    .filter((name) => name.endsWith(".rs"))
    .flatMap((name) => readFileSync(new URL(name, sources), "utf8")
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("//"))
      .filter((line) => /\.(get_webview_window|webview_windows)\(/.test(line))
      .map((line) => `${name}: ${line.trim()}`));
  assert.deepEqual(unsafe.sort(), [
    // Runs once, while the window is being built and before it can hold a page.
    'main_window.rs: let window = app.get_webview_window(label).ok_or("main window is missing")?;',
    "sidecar_startup.rs: let Some(window) = app.get_webview_window(label) else {",
    "window_geometry.rs: if let Some(window) = app.get_webview_window(CHAT_WINDOW_LABEL) {",
    "window_geometry.rs: if let Some(window) = app.get_webview_window(QUICK_CHAT_WINDOW_LABEL) {",
  ]);
});

test("Windows sidecar startup status reaches every managed main window", () => {
  assert.match(
    sidecarStartupRust,
    /publish_sidecar_startup_status[\s\S]{0,700}main_webviews\(app\)[\s\S]{0,500}webview\.emit\(SIDECAR_STARTUP_EVENT, status\.clone\(\)\)/,
    "startup and retry progress must be published to every registered managed-main window",
  );
  assert.doesNotMatch(
    sidecarStartupRust,
    /publish_sidecar_startup_status[\s\S]{0,700}emit_to\("main", SIDECAR_STARTUP_EVENT/,
    "managed-main startup routing must not retain a literal primary-window target",
  );
});

test("destroyed managed-main windows retire their exact native generation and forbid label reuse", () => {
  assert.match(
    tauriSetupRust,
    /WindowEvent::Destroyed[\s\S]{0,900}if let Some\(generation\) = retired_generation[\s\S]{0,300}pty::retire_window_sessions\(window\.label\(\), generation\)[\s\S]{0,500}browser::retire_window_resources\(window\.app_handle\(\), window\.label\(\)\)/,
    "window destruction must retire only the removed PTY generation and its browser ownership",
  );
  assert.match(mainWindowRust, /retired_labels\.insert\(label\.to_string\(\)\)/);
});

test("native browser children can report metadata but cannot control browser layers", () => {
  assert.deepEqual(browserChildReportingCapability.webviews, ["cave-browser-*"]);
  assert.equal(browserChildReportingCapability.windows, undefined);
  assert.equal(browserChildReportingCapability.local, false);
  assert.ok(capabilityAllowsOrigin(browserChildReportingCapability, "https://github.com/OpenCoven/coven-cave"));
  assert.ok(capabilityAllowsOrigin(browserChildReportingCapability, "http://localhost:43123/page"));
  assert.deepEqual(
    browserChildReportingCapability.permissions,
    [
      "allow-browser-report-title",
      "allow-browser-report-user-navigation",
    ],
  );
  for (const [permission, command] of [
    ["allow-browser-report-title", "browser_report_title"],
    ["allow-browser-report-user-navigation", "browser_report_user_navigation"],
  ]) {
    assert.equal(
      defaultPermissions.includes(`"${permission}"`),
      false,
      `${permission} must stay out of the trusted-main default permission set`,
    );
    assert.match(
      commandPermissions,
      new RegExp(String.raw`identifier\s*=\s*"${permission}"[\s\S]{0,240}commands\.allow\s*=\s*\[[^\]]*"${command}"`),
      `${permission} must map to ${command}`,
    );
  }
  assertCapabilityDoesNotGrant(browserChildReportingCapability, [
    "default",
    "allow-pty-start",
    "allow-browser-navigate",
    "allow-browser-set-bounds",
    "allow-browser-hide",
    "allow-browser-close",
    "allow-browser-deactivate-all",
    "allow-browser-close-all",
    "allow-browser-reload",
    "allow-browser-read-selection",
    "allow-browser-take-picture",
    "allow-desktop-reachability-status",
    "allow-desktop-reachability-configure",
  ]);
  assert.match(
    browserCommandsRust,
    /fn browser_identity\([\s\S]{0,260}caller: &tauri::Webview[\s\S]{0,300}ensure_browser_controller\(caller\)\?;/,
    "the shared browser identity helper must authorize the caller before assigning ownership",
  );

  for (const command of [
    "browser_navigate",
    "browser_set_bounds",
    "browser_hide",
    "browser_close",
    "browser_deactivate_all",
    "browser_close_all",
    "browser_reload",
    "browser_read_selection",
    "browser_take_picture",
  ]) {
    assert.match(
      browserCommandsRust,
      new RegExp(String.raw`pub (?:async )?fn ${command}\([\s\S]{0,260}caller: tauri::Webview[\s\S]{0,500}(?:browser_identity|ensure_browser_controller)\([^;]*&caller[^;]*\)\?;`),
      `${command} must reject browser-child callers even if a capability is misconfigured`,
    );
  }
  assert.match(browserCommandsRust, /pub fn browser_report_title\([\s\S]{0,300}caller: tauri::Webview[\s\S]{0,500}starts_with\(BROWSER_LABEL_PREFIX\)/);
  assert.match(browserEventsRust, /title\.trim\(\)\.chars\(\)\.take\(512\)/, "untrusted child titles must be bounded");
  assert.match(browserCommandsRust, /pub fn browser_report_title[\s\S]{0,900}caller\.url\(\)[\s\S]{0,300}emit_title\(/, "the address comes from the web view, never from the page");
  assert.match(
    browserCommandsRust,
    /pub fn browser_report_user_navigation\([\s\S]{0,300}caller: tauri::Webview[\s\S]{0,500}starts_with\(BROWSER_LABEL_PREFIX\)[\s\S]{0,1000}event_tracker_for_label\(lifecycle\.inner\(\), &native_label\)/,
    "navigation attribution must validate and use the actual child caller label",
  );
  assert.match(
    tauriSetupRust,
    /browser::browser_commands::browser_report_user_navigation,/,
    "the child navigation-attribution command must be registered",
  );
});

test("privileged PTY commands require the trusted main webview at runtime", () => {
  assert.match(ptyRust, /static TRUSTED_MAIN_ORIGINS:/);
  assert.match(ptyRust, /pub fn trust_main_origin\(url: &Url\)/);
  assert.match(tauriSetupRust, /pty::trust_main_origin\(&main_url\);/);
  assert.match(ptyRust, /registered_main_window_generation\([\s\S]{0,150}webview\.app_handle\(\),[\s\S]{0,100}webview\.label\(\)/);
  assert.match(mainWindowRust, /pub\(super\) fn registered_main_window_generation/);
  assert.match(mainWindowRust, /inner\.labels\.contains\(label\)/);
  assert.match(ptyRust, /let mut trusted = TRUSTED_MAIN_ORIGINS\.lock\(\);\s*trusted\.clear\(\);/);
  assert.match(ptyRust, /TRUSTED_MAIN_ORIGINS\.lock\(\)\.contains\(&origin\)/);

  for (const command of ["pty_start", "pty_write", "pty_resize", "pty_stop", "pty_list", "pty_diagnose"]) {
    const escapedCommand = command.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    assert.match(
      ptyRust,
      new RegExp(String.raw`pub (?:async )?fn ${escapedCommand}\([^)]*webview: Webview[\s\S]*?ensure_trusted_pty_caller\(&webview\)\?;`),
      `${command} must reject untrusted child webviews and localhost origins before handling PTY state`,
    );
  }
});

// The main webview loads from an external http://127.0.0.1 URL, which the
// capability ACL treats as a REMOTE execution context — capabilities without a
// matching remote.urls block (like default.json) do not apply there at all.
// Titlebar drag / drag-region double-click therefore need this explicit
// remote-scoped grant; without it Tauri's drag.js and any startDragging()
// call are silently denied and the window can never be dragged (the CSS
// app-region hint is equally inert on external URLs).
test("loopback app webviews can drive native window drag for the seamless titlebar", () => {
  assert.deepEqual(
    loopbackWindowDragCapability.webviews,
    [...managedMainWebviews, "quick-chat", "chat-window"],
    "drag permissions cover only managed main, decoration-less quick-chat and overlay-titlebar Chat window webviews, never browser children",
  );
  assert.equal(loopbackWindowDragCapability.windows, undefined);
  assert.deepEqual(
    loopbackWindowDragCapability.platforms,
    ["linux", "macOS", "windows"],
    "window-drag permissions are desktop-only and must not leak into mobile Tauri builds",
  );
  for (const origin of [
    "http://127.0.0.1:3000/",
    "http://localhost:3000/",
    "http://[::1]:3000/",
    "http://127.0.0.1:64203/",
    "http://localhost:64203/",
    "http://[::1]:64203/",
  ]) {
    assert.ok(
      capabilityAllowsOrigin(loopbackWindowDragCapability, origin),
      `loopback origin ${origin} must be allowed to start a native window drag`,
    );
  }
  assert.equal(
    capabilityAllowsOrigin(loopbackWindowDragCapability, "http://example.com:64203/"),
    false,
    "remote non-loopback origins should stay denied",
  );
  assert.deepEqual(
    loopbackWindowDragCapability.permissions,
    ["core:window:allow-start-dragging", "core:window:allow-internal-toggle-maximize"],
    "the drag capability grants exactly the drag + drag-region double-click commands and nothing else",
  );

  // The web side must actually mark the drag handles: `deep` covers empty
  // chrome anywhere inside the titlebar subtree while drag.js's clickable
  // check keeps controls working. Bare (valueless) regions only drag on
  // direct presses on the attributed element, which is why the shell uses
  // `deep` everywhere.
  assert.ok(
    shellTsx.includes('<div className="shell-top" data-tauri-drag-region="deep">'),
    "the shell titlebar must be a deep Tauri drag region",
  );
  assert.ok(
    trayQuickChat.includes(
      '<header className="quick-chat-overlay__header tray-quick-chat__header" data-tauri-drag-region="deep">',
    ),
    "the quick-chat tray header must be a deep Tauri drag region so the decoration-less window can be moved",
  );
});

test("only a main window can pop out the Chat window, and that window gets no listen authority", () => {
  assert.deepEqual(
    loopbackChatWindowLaunchCapability.webviews,
    managedMainWebviews,
    "only managed main app webviews may open the Chat window",
  );
  assert.deepEqual(
    loopbackChatWindowLaunchCapability.permissions,
    ["allow-open-chat-window"],
    "the launch capability grants the single pop-out command and nothing else",
  );
  assert.deepEqual(
    loopbackChatWindowCapability.webviews,
    ["chat-window"],
    "the Chat window capability covers exactly the detached Chat window",
  );
  assert.deepEqual(
    loopbackChatWindowCapability.permissions,
    ["core:event:allow-emit", "allow-shell-open", "allow-shell-reveal-path"],
    "the Chat window may only emit its open-in-main-window hand-off, open web links in the system browser, and show local paths in the file manager",
  );
  assertCapabilityDoesNotGrant(loopbackChatWindowCapability, [
    "core:event:allow-listen",
    "core:event:allow-unlisten",
    "allow-open-chat-window",
  ]);
  for (const capability of [loopbackChatWindowCapability, loopbackChatWindowLaunchCapability]) {
    assert.equal(capability.windows, undefined);
    assert.deepEqual(capability.platforms, ["linux", "macOS", "windows"]);
    for (const origin of ["http://127.0.0.1:3000/", "http://localhost:3000/", "http://[::1]:64203/"]) {
      assert.ok(
        capabilityAllowsOrigin(capability, origin),
        `${capability.identifier} must apply to loopback origin ${origin}`,
      );
    }
    assert.equal(
      capabilityAllowsOrigin(capability, "http://example.com:64203/"),
      false,
      `${capability.identifier} must not apply to a non-loopback origin`,
    );
  }
  // The command re-checks its caller at runtime, so a misconfigured
  // capability still cannot let an auxiliary or browser-child webview open it.
  assert.match(
    tauriSetupRust,
    /fn open_chat_window\([\s\S]{0,200}webview: tauri::Webview[\s\S]{0,400}is_registered_main_window\(app, webview\.label\(\)\)/,
    "open_chat_window must reject callers that are not registered main windows",
  );
  assert.match(tauriSetupRust, /\n\s+open_chat_window,\n/, "open_chat_window must be registered");
  assert.match(
    mainWindowRust,
    /SECONDARY_MAIN_WINDOW_PERMISSIONS[\s\S]{0,700}"allow-open-chat-window"/,
    "secondary main windows can pop out the Chat window too",
  );
});

test("macOS main loopback chrome can synchronize native traffic-light visibility", () => {
  assert.deepEqual(
    loopbackWindowControlsCapability.webviews,
    managedMainWebviews,
    "traffic-light authority must stay on managed main app webviews",
  );
  assert.deepEqual(
    loopbackWindowControlsCapability.platforms,
    ["macOS"],
    "traffic-light mutation is a macOS-only capability",
  );
  for (const origin of [
    "http://127.0.0.1:3000/",
    "http://localhost:3000/",
    "http://[::1]:3000/",
    "http://127.0.0.1:64203/",
  ]) {
    assert.ok(
      capabilityAllowsOrigin(loopbackWindowControlsCapability, origin),
      `trusted loopback origin ${origin} must be allowed to synchronize titlebar controls`,
    );
  }
  assert.equal(
    capabilityAllowsOrigin(loopbackWindowControlsCapability, "http://example.com:64203/"),
    false,
    "non-loopback origins must not receive native window-control authority",
  );
  assert.deepEqual(
    loopbackWindowControlsCapability.permissions,
    ["core:window:allow-is-fullscreen", "allow-set-traffic-lights-visible"],
    "the capability grants only traffic-light visibility, and reading whether the window is full screen",
  );
});

// Like window drag above, the in-app updater runs from the loopback main
// webview — a REMOTE execution context where the local-only default.json
// grants (updater:default / process:default) never apply. Without this
// remote-scoped capability every plugin-updater check() throws an ACL denial
// and update-available.tsx falls back to "Open installer in Browser", which
// defeats the whole in-app update experience. Scoped to managed main webviews
// (not windows) so in-app browser child webviews that a user navigates to a
// localhost page can never invoke install/relaunch IPC.
test("the trusted main loopback webview can run the native in-app updater", () => {
  assert.deepEqual(
    loopbackUpdaterCapability.webviews,
    managedMainWebviews,
    "updater/relaunch IPC must be limited to trusted managed-main webviews — never in-app browser children",
  );
  assert.equal(
    loopbackUpdaterCapability.windows,
    undefined,
    "scope by webview label, not window label — browser child webviews live inside the main window",
  );
  assert.deepEqual(
    loopbackUpdaterCapability.platforms,
    ["linux", "macOS", "windows"],
    "updater permissions are desktop-only and must not leak into mobile Tauri builds",
  );
  for (const origin of [
    "http://127.0.0.1:3000/",
    "http://localhost:3000/",
    "http://[::1]:3000/",
    "http://127.0.0.1:64203/",
    "http://localhost:64203/",
    "http://[::1]:64203/",
  ]) {
    assert.ok(
      capabilityAllowsOrigin(loopbackUpdaterCapability, origin),
      `loopback origin ${origin} must be allowed to run the native updater`,
    );
  }
  assert.equal(
    capabilityAllowsOrigin(loopbackUpdaterCapability, "http://example.com:64203/"),
    false,
    "remote non-loopback origins should stay denied",
  );
  assert.deepEqual(
    loopbackUpdaterCapability.permissions,
    ["updater:default", "process:allow-restart", "os:allow-platform", "os:allow-arch"],
    "grant exactly check/download/install (updater:default), relaunch, and the platform/arch reads used to pick installer fallbacks — nothing else (no process:allow-exit)",
  );

  // The web side must actually drive the native path: check(), prepare the
  // signed download while the old app remains usable, explicitly install,
  // and relaunch. If a refactor drops these the capability grant is dead.
  assert.ok(
    updateAvailable.includes('await import("@tauri-apps/plugin-updater")'),
    "update-available.tsx must check for updates through the native plugin-updater",
  );
  assert.ok(
    updateAvailable.includes("prepareNativeUpdate") && updateAvailable.includes("installPreparedUpdate"),
    "update-available.tsx must separate signed download preparation from explicit install",
  );
  assert.equal(
    updateAvailable.includes("downloadAndInstall"),
    false,
    "update preparation must not exit the old app as soon as download finishes",
  );
  assert.ok(
    updateAvailable.includes('await import("@tauri-apps/plugin-process")'),
    "update-available.tsx must relaunch through plugin-process after installing",
  );
});

test("X OAuth grants only system-browser opening to the trusted main loopback webview", () => {
  assert.deepEqual(loopbackXOAuthCapability.webviews, managedMainWebviews);
  assert.equal(loopbackXOAuthCapability.windows, undefined);
  assert.deepEqual(loopbackXOAuthCapability.remote?.urls, [
    "http://localhost:*/*",
    "http://127.0.0.1:*/*",
    "http://[\\:\\:1]:*/*",
  ]);
  for (const origin of [
    "http://127.0.0.1:3000/",
    "http://localhost:3000/",
    "http://[::1]:3000/",
  ]) {
    assert.ok(capabilityAllowsOrigin(loopbackXOAuthCapability, origin));
  }
  assert.equal(
    capabilityAllowsOrigin(loopbackXOAuthCapability, "http://example.com:3000/"),
    false,
  );
  assert.deepEqual(loopbackXOAuthCapability.permissions, ["allow-open-x-oauth-url"]);
  assertCapabilityDoesNotGrant(loopbackXOAuthCapability, [
    "allow-shell-open",
    "allow-pty-start",
    "allow-browser-navigate",
    "updater:default",
    "allow-speech-stt-start",
    "fs:default",
    "process:default",
    "process:allow-restart",
  ]);
});

test("browser event labels use the same native prefix in Rust and React", () => {
  assert.match(browserRust, /const BROWSER_LABEL_PREFIX: &str = "cave-browser-";/);
  assert.match(browserPane, /const NATIVE_BROWSER_LABEL_PREFIX = "cave-browser-";/);
  assert.match(browserPane, /return `\$\{NATIVE_BROWSER_LABEL_PREFIX\}\$\{label\}-tab-`;/);
  assert.equal(browserPane.match(/startsWith\(eventPrefix\)/g)?.length, 3);
  assert.equal(browserPane.match(/slice\(eventPrefix\.length\)/g)?.length, 3);
});

test("pty_start only accepts terminal session metadata", () => {
  assert.match(
    ptyRust,
    /#\[serde\(deny_unknown_fields\)\]\s*pub struct StartOptions \{[\s\S]*?pub thread_id: String,[\s\S]*?pub project_root: Option<String>,[\s\S]*?pub cols: Option<u16>,[\s\S]*?pub rows: Option<u16>,[\s\S]*?\}/,
    "StartOptions should reject unknown caller-supplied fields",
  );
  assert.doesNotMatch(ptyRust, /pub command:/, "pty_start must not accept caller-supplied executables");
  assert.doesNotMatch(ptyRust, /pub args:/, "pty_start must not accept caller-supplied arguments");
  assert.doesNotMatch(ptyRust, /pub env:/, "pty_start must not accept caller-supplied environment overrides");
  assert.match(ptyRust, /let command = default_shell\(\);/, "pty_start should always use the platform default shell");
  assert.match(ptyRust, /let args = default_shell_args\(\);/, "pty_start should always use platform default shell args");
});

test("terminal commands use Tauri camelCase command arguments", () => {
  assert.match(
    bottomTerminal,
    /const ptyThreadId = lifetime\.threadId;/,
    "terminal commands must target the effect-owned PTY identity",
  );
  assert.match(
    bottomTerminal,
    /invoke\("pty_write", \{[\s\S]*threadId: ptyThreadId,[\s\S]*bytes:/,
    "pty_write must pass threadId so desktop keystrokes reach Rust",
  );
  assert.match(
    bottomTerminal,
    // cols/rows may be longhand (`cols: cols`) or shorthand (`cols,`) — #2651
    // moved to shorthand and this pin (then unwired from CI) silently drifted.
    /invoke\("pty_resize", \{[\s\S]*threadId: ptyThreadId,[\s\S]*cols[,:][\s\S]*rows[,:]/,
    "pty_resize must pass threadId so desktop resize reaches Rust",
  );
  assert.match(
    bottomTerminal,
    /Deliberately NO pty_stop here/,
    "terminal unmount must not race the next pane mount by stopping the PTY",
  );
  assert.doesNotMatch(
    bottomTerminal,
    /invoke\("pty_(?:write|resize|stop)", \{[\s\S]{0,120}thread_id:/,
    "direct Tauri command args should not use snake_case without rename_all",
  );
});

test("pty_start keeps process authority native-side", () => {
  const startOptions =
    ptyRust.match(/#\[serde\(deny_unknown_fields\)\][\s\S]*?pub struct StartOptions \{[\s\S]*?\n\}/)?.[0] ?? "";

  assert.match(startOptions, /#\[serde\(deny_unknown_fields\)\]/);
  assert.doesNotMatch(startOptions, /command:/, "renderer must not choose the executable");
  assert.doesNotMatch(startOptions, /args:/, "renderer must not choose process arguments");
  assert.doesNotMatch(startOptions, /env:/, "renderer must not choose process environment");
  assert.match(ptyRust, /let command = default_shell\(\);/);
  assert.match(ptyRust, /let args = default_shell_args\(\);/);
  assert.doesNotMatch(ptyRust, /options\.command|options\.args|options\.env/);
});

test("native speech recognition is scoped to the trusted main webview", () => {
  const speechPermissionIds = [
    ["allow-speech-stt-available", "speech_stt_available"],
    ["allow-speech-stt-start", "speech_stt_start"],
    ["allow-speech-stt-finish", "speech_stt_finish"],
    ["allow-speech-stt-stop", "speech_stt_stop"],
  ];

  for (const [permission, command] of speechPermissionIds) {
    assert.match(
      speechPermissions,
      new RegExp(String.raw`identifier\s*=\s*"${permission}"[\s\S]{0,240}commands\.allow\s*=\s*\[[^\]]*"${command}"`),
      `${permission} must map to ${command}`,
    );
    assert.match(
      tauriSetupRust,
      new RegExp(String.raw`speech::${command}`),
      `${command} must be registered in the desktop invoke handler`,
    );
    assert.match(
      nativeSttTs,
      new RegExp(String.raw`"${command}"`),
      `the JS ears must drive ${command} (or drop the unused permission)`,
    );
  }

  // Dev + packaged sidecar loopback origins get speech through their own
  // capability, main webview only — never native browser children.
  assert.deepEqual(loopbackSpeechCapability.webviews, managedMainWebviews);
  assert.equal(loopbackSpeechCapability.windows, undefined);
  for (const [permission] of speechPermissionIds) {
    assert.ok(
      loopbackSpeechCapability.permissions.includes(permission),
      `loopback-speech should grant ${permission}`,
    );
  }
  assert.ok(capabilityAllowsOrigin(loopbackSpeechCapability, "http://127.0.0.1:3000/"));
  assert.ok(capabilityAllowsOrigin(loopbackSpeechCapability, "http://localhost:64203/"));
  assert.equal(
    capabilityAllowsOrigin(loopbackSpeechCapability, "http://example.com:64203/"),
    false,
    "remote non-loopback origins must not run the microphone",
  );
  assertCapabilityDoesNotGrant(loopbackSpeechCapability, [
    "default",
    "allow-pty-start",
    "allow-browser-navigate",
    "allow-shell-open",
  ]);
  assertCapabilityDoesNotGrant(browserChildReportingCapability, [
    "allow-speech-stt-available",
    "allow-speech-stt-start",
    "allow-speech-stt-finish",
    "allow-speech-stt-stop",
  ]);

  // The event channel name is duplicated across the language boundary — a
  // rename on either side must break this pin, not voice calls at runtime.
  const rustEventName = readFileSync(new URL("../src/speech.rs", import.meta.url), "utf8")
    .match(/STT_EVENT: &str = "([^"]+)"/)?.[1];
  assert.equal(rustEventName, "speech-stt:event");
  assert.match(
    nativeSttTs,
    /STT_EVENT = "speech-stt:event"/,
    "the JS ears must listen on the exact channel speech.rs emits",
  );

  // The mic pipeline stays native-side: the renderer names a session and a
  // locale, never an audio device, file, or model path.
  assert.doesNotMatch(
    readFileSync(new URL("../src/speech.rs", import.meta.url), "utf8"),
    /options\.device|device_id|model_path/,
    "renderer must not choose capture devices or model files",
  );
});

test("desktop calls can request and recover macOS microphone permission", () => {
  const microphonePermissionIds = [
    ["allow-microphone-permission-request", "microphone_permission_request"],
    ["allow-microphone-settings-open", "microphone_settings_open"],
  ];

  for (const [permission, command] of microphonePermissionIds) {
    assert.match(
      microphonePermissions,
      new RegExp(String.raw`identifier\s*=\s*"${permission}"[\s\S]{0,240}commands\.allow\s*=\s*\[[^\]]*"${command}"`),
      `${permission} must map to ${command}`,
    );
    assert.match(
      tauriSetupRust,
      new RegExp(String.raw`microphone::${command}`),
      `${command} must be registered in the desktop invoke handler`,
    );
    assert.match(
      microphoneAccessTs,
      new RegExp(String.raw`"${command}"`),
      `the frontend microphone flow must drive ${command}`,
    );
    assert.ok(
      loopbackMicrophoneCapability.permissions.includes(permission),
      `loopback-microphone should grant ${permission}`,
    );
  }

  assert.deepEqual(loopbackMicrophoneCapability.webviews, managedMainWebviews);
  assert.deepEqual(loopbackMicrophoneCapability.platforms, ["macOS"]);
  assert.ok(capabilityAllowsOrigin(loopbackMicrophoneCapability, "http://127.0.0.1:3000/"));
  assert.ok(capabilityAllowsOrigin(loopbackMicrophoneCapability, "http://localhost:64203/"));
  assert.equal(capabilityAllowsOrigin(loopbackMicrophoneCapability, "http://example.com:64203/"), false);
  assert.match(
    microphoneRust,
    /requestRecordPermissionWithCompletionHandler/,
    "the native command must use the Sonoma microphone permission API",
  );
  assert.match(
    microphoneRust,
    /AVCaptureDevice[\s\S]*respondsToSelector[\s\S]*requestAccessForMediaType/,
    "the native command must safely fall back to AVFoundation permission prompting before macOS 14",
  );
  assert.match(
    microphoneRust,
    /x-apple\.systempreferences:com\.apple\.preference\.security\?Privacy_Microphone/,
    "denied access must open the macOS microphone privacy pane directly",
  );
});

test("the offline read cache is registered, instance-scoped, and served read-only", () => {
  const offlineCacheRust = readFileSync(new URL("../src/offline_cache.rs", import.meta.url), "utf8");
  const offlineCacheTs = readFileSync(new URL("../../src/lib/offline-cache.ts", import.meta.url), "utf8");

  for (const command of [
    "offline_cache_read",
    "offline_cache_write",
    "offline_cache_clear",
    "offline_cache_delete",
    "offline_cache_status",
  ]) {
    assert.match(
      tauriSetupRust,
      new RegExp(String.raw`offline_cache::${command},`),
      `${command} must be registered in the desktop invoke handler`,
    );
  }

  // Local data, not roaming app data: a roaming profile would carry one
  // machine's cache onto another, which the instance check would then reject
  // on every read.
  assert.match(
    tauriSetupRust,
    /app\.state::<Arc<offline_cache::OfflineCacheState>>\(\)\s*\.configure\(app_local_data_dir\.clone\(\),\s*&app\.config\(\)\.identifier\)/,
    "the cache must use the local data dir and actual application identifier",
  );

  assert.match(
    offlineCacheRust,
    /read_only: true,/,
    "every served entry must be marked read-only by the native layer",
  );
  assert.match(
    offlineCacheRust,
    /if header\.instance_id != context\.instance_id/,
    "a cached entry from another Cave instance must be refused",
  );

  // The client is the only writer, so the sanitizer is the only thing standing
  // between a live payload and durable storage.
  assert.match(
    offlineCacheTs,
    /const \{ value: sanitized[^}]*\} = sanitizeForOfflineCache\(value\);/,
    "the client must sanitize before it invokes the native write",
  );
  const invoked = [...offlineCacheTs.matchAll(/invoke\("([a-z_]+)"/g)].map(([, name]) => name);
  assert.deepEqual(
    [...new Set(invoked)].sort(),
    ["offline_cache_clear", "offline_cache_delete", "offline_cache_read", "offline_cache_status", "offline_cache_write"],
    "the offline cache client must invoke only its own permitted commands",
  );
});

test("chat links can show a local path in the file manager from the main and Chat windows only", () => {
  const reveal = JSON.parse(readFileSync(new URL("../capabilities/loopback-reveal-path.json", import.meta.url), "utf8"));
  assert.deepEqual(reveal.webviews, ["main"], "the reveal grant covers only the main webview");
  assert.deepEqual(reveal.permissions, ["allow-shell-reveal-path"], "the reveal capability grants nothing else");
  const quickChat = JSON.parse(readFileSync(new URL("../capabilities/loopback-quick-chat.json", import.meta.url), "utf8"));
  assert.equal(quickChat.permissions.includes("allow-shell-reveal-path"), false, "the tray quick chat does not get it");
  assert.match(
    commandPermissions,
    /identifier = "allow-shell-reveal-path"[\s\S]{0,240}commands\.allow = \["shell_reveal_path"\]/,
    "the permission allows exactly the reveal command",
  );
});

test("the packaged UI can pick a folder, replay its terminal and open Tailscale through exact grants (#6502)", () => {
  for (const [file, permission, command] of [
    ["loopback-folder-picker", "allow-shell-pick-directory", "shell_pick_directory"],
    ["loopback-tailscale-app", "allow-open-tailscale-app", "open_tailscale_app"],
  ]) {
    const capability = JSON.parse(readFileSync(new URL(`../capabilities/${file}.json`, import.meta.url), "utf8"));
    assertMainLoopbackOnly(capability);
    assert.deepEqual(capability.permissions, [permission], `${file} grants nothing else`);
    assert.equal(capabilityAllowsOrigin(capability, "http://example.com:3020/"), false, `${file} stays off remote origins`);
    assert.match(
      commandPermissions,
      new RegExp(String.raw`identifier = "${permission}"[\s\S]{0,240}commands\.allow = \["${command}"\]`),
      `${permission} allows exactly ${command}`,
    );
  }
  assert.match(
    commandPermissions,
    /identifier = "allow-pty-snapshot"[\s\S]{0,240}commands\.allow = \["pty_snapshot"\]/,
    "the snapshot permission allows exactly pty_snapshot",
  );
  assert.match(ptyRust, /pub fn pty_snapshot\(webview: Webview[\s\S]{0,160}ensure_trusted_pty_caller\(&webview\)\?/, "snapshot still reads only the caller's own sessions");
  const quickChat = JSON.parse(readFileSync(new URL("../capabilities/loopback-quick-chat.json", import.meta.url), "utf8"));
  for (const permission of ["allow-shell-pick-directory", "allow-open-tailscale-app", "allow-pty-snapshot"]) {
    assert.equal(quickChat.permissions.includes(permission), false, `the tray quick chat does not get ${permission}`);
  }
});

test("the loopback UI opens folders by revealing them, so a bundle is never launched (#6502)", () => {
  const granted = loopbackMainGrantedCommands();
  assert.equal(granted.has("shell_open_path"), false, "shell_open_path stays local-only");
  assert.equal(loopbackUiInvokedCommands().has("shell_open_path"), false, "no loopback UI caller opens a path directly");
  for (const file of ["cave-home-migration-banner.tsx", "settings-shell.tsx"]) {
    const source = readFileSync(new URL(`../../src/components/${file}`, import.meta.url), "utf8");
    assert.match(source, /invoke\("shell_reveal_path", \{ path \}\)/, `${file} reveals the folder`);
  }
});

const loopbackOrigins = [
  "http://127.0.0.1:3020/",
  "http://localhost:3020/",
  "http://[::1]:3020/",
  "http://127.0.0.1:64203/",
];

test("only the main window can turn the fixed Quick Chat shortcut on or off (#5980)", () => {
  const capability = JSON.parse(readFileSync(new URL("../capabilities/loopback-quick-chat-shortcut.json", import.meta.url), "utf8"));
  assertMainLoopbackOnly(capability);
  assert.deepEqual(capability.permissions, ["allow-set-quick-chat-shortcut"], "the shortcut capability grants nothing else");
  assert.match(
    commandPermissions,
    /identifier = "allow-set-quick-chat-shortcut"[\s\S]{0,240}commands\.allow = \["set_quick_chat_shortcut"\]/,
    "the permission allows exactly the shortcut command",
  );
  const quickChat = JSON.parse(readFileSync(new URL("../capabilities/loopback-quick-chat.json", import.meta.url), "utf8"));
  assert.equal(quickChat.permissions.includes("allow-set-quick-chat-shortcut"), false, "the tray Quick Chat cannot change it");
  const shortcutRust = readFileSync(new URL("../src/quick_chat_shortcut.rs", import.meta.url), "utf8");
  assert.match(
    shortcutRust,
    /pub\(super\) fn set_quick_chat_shortcut\(\s*webview: tauri::Webview,\s*enabled: bool,\s*\)[\s\S]{0,200}is_registered_main_window\(app, webview\.label\(\)\)/,
    "the command refuses every webview but the main window and takes no caller-supplied key",
  );
  assert.match(tauriSetupRust, /set_quick_chat_shortcut,/, "the command is registered");
  assert.match(tauriSetupRust, /plugin\(quick_chat_shortcut_plugin\(\)\)\?;\s*apply_saved_quick_chat_shortcut\(app\.handle\(\)\);/, "launch applies the saved preference");
});

function assertMainLoopbackOnly(capability) {
  assert.deepEqual(capability.webviews, managedMainWebviews, `${capability.identifier} must cover only the managed main webview`);
  assert.equal(capability.windows, undefined, "scope by webview label: browser child webviews live inside the main window");
  assert.deepEqual(capability.remote?.urls, [
    "http://localhost:*/*",
    "http://127.0.0.1:*/*",
    "http://[\\:\\:1]:*/*",
  ]);
  for (const origin of loopbackOrigins) {
    assert.ok(capabilityAllowsOrigin(capability, origin), `${capability.identifier} must allow ${origin}`);
  }
  assert.equal(capabilityAllowsOrigin(capability, "http://example.com:3020/"), false, "non-loopback origins stay denied");
}

// The packaged UI is served from the sidecar's loopback origin, where the
// local-only `default` capability does not apply. #6158's recovery banner and
// #6183's install recovery invoke these from that UI; packaged Windows
// acceptance found every one rejected "not allowed by ACL" (#5981).
test("the packaged main loopback UI can follow and retry Windows startup and arm update install recovery", () => {
  assertMainLoopbackOnly(loopbackWindowsRecoveryCapability);
  assert.deepEqual(
    loopbackWindowsRecoveryCapability.platforms,
    ["windows"],
    "these commands are registered only on Windows",
  );
  assert.deepEqual(loopbackWindowsRecoveryCapability.permissions, [
    "allow-sidecar-startup-status",
    "allow-retry-sidecar-startup",
    "allow-arm-update-install-recovery",
    "allow-disarm-update-install-recovery",
    "allow-update-install-outcome",
    "allow-clear-update-install-outcome",
  ], "grant exactly what the loopback UI calls: no cancel, which only the local startup page uses");
  assertCapabilityDoesNotGrant(loopbackWindowsRecoveryCapability, [
    "default",
    "allow-cancel-sidecar-startup",
    "allow-shell-open",
    "allow-pty-start",
    "updater:default",
    "process:default",
  ]);
  for (const command of ["sidecar_startup_status", "retry_sidecar_startup"]) {
    assert.match(sidecarRecovery, new RegExp(`invoke(?:<[^>]*>)?\\("${command}"`), `the recovery banner invokes ${command}`);
  }
  for (const command of [
    "arm_update_install_recovery",
    "disarm_update_install_recovery",
    "update_install_outcome",
    "clear_update_install_outcome",
  ]) {
    assert.match(updateAvailable, new RegExp(`invoke(?:<[^>]*>)?\\("${command}"`), `the update banner invokes ${command}`);
  }
});

test("update links open the system browser only through the validated release opener", () => {
  assertMainLoopbackOnly(loopbackUpdateLinksCapability);
  assert.deepEqual(loopbackUpdateLinksCapability.platforms, ["linux", "macOS", "windows"]);
  assert.deepEqual(loopbackUpdateLinksCapability.permissions, ["allow-open-update-release-url"]);
  assertCapabilityDoesNotGrant(loopbackUpdateLinksCapability, ["allow-shell-open", "allow-open-x-oauth-url", "default"]);
  assert.match(
    commandPermissions,
    /identifier = "allow-open-update-release-url"[\s\S]{0,240}commands\.allow = \["open_update_release_url"\]/,
    "the permission allows exactly the release opener",
  );
  assert.match(
    shellOpenCommandsRust,
    /fn launch_update_release_url_with[\s\S]{0,200}validate_update_release_url\(url\)\?;[\s\S]{0,120}launch_system_browser_url_with_window/,
    "the release opener validates the URL before spawning the platform opener",
  );
  assert.match(tauriSetupRust, /open_update_release_url,/, "the release opener is registered");
  assert.match(
    updateAvailable,
    /openSystemBrowserUrl\(url, \{ fallback: \(\) => \{\}, command: "open_update_release_url" \}\)/,
    "update links use the release opener, never shell_open or the embedded Browser",
  );
});

// What a capability grants is tested above; this checks the other direction.
// Every literal `invoke("<command>")` in the loopback-served UI (src/, minus
// tests) must be granted to the main webview on a loopback origin. A new
// caller that only works in dev — where devUrl counts as local — fails here
// instead of in packaged acceptance (#5981).
const LOOPBACK_UI_COMMANDS_NOT_GRANTED = new Map([
  ["shell_open", "#197 keeps arbitrary URL opening off loopback; main-UI links fall back to the in-app Browser and update links use open_update_release_url"],
]);

function listFiles(dirUrl) {
  return readdirSync(dirUrl, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath ?? entry.path, entry.name));
}

function loopbackMainGrantedCommands() {
  const permissionCommands = new Map();
  for (const file of listFiles(new URL("./", import.meta.url)).filter((f) => f.endsWith(".toml"))) {
    for (const block of readFileSync(file, "utf8").split("[[permission]]").slice(1)) {
      const identifier = /identifier\s*=\s*"([^"]+)"/.exec(block)?.[1];
      const commands = [...(/commands\.allow\s*=\s*\[([^\]]*)\]/.exec(block)?.[1] ?? "").matchAll(/"([^"]+)"/g)]
        .map((match) => match[1]);
      if (identifier) permissionCommands.set(identifier, commands);
    }
  }
  const granted = new Set();
  for (const file of listFiles(new URL("../capabilities/", import.meta.url)).filter((f) => f.endsWith(".json"))) {
    const capability = JSON.parse(readFileSync(file, "utf8"));
    const labels = [...(capability.windows ?? []), ...(capability.webviews ?? [])];
    const coversMain = labels.some((label) => new RegExp(`^${label.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*")}$`).test("main"));
    if (!coversMain || !capabilityAllowsOrigin(capability, "http://127.0.0.1:3020/")) continue;
    for (const permission of capability.permissions) {
      const id = typeof permission === "string" ? permission : permission.identifier;
      for (const command of permissionCommands.get(id) ?? []) granted.add(command);
    }
  }
  return granted;
}

function loopbackUiInvokedCommands() {
  const invoked = new Map();
  const sourceRoot = new URL("../../src/", import.meta.url);
  for (const file of listFiles(sourceRoot)) {
    if (!/\.(?:ts|tsx|mts|mjs)$/.test(file) || /\.(?:test|spec)\.|[\\/]__tests__[\\/]/.test(file)) continue;
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(/\binvoke\s*(?:<[^>()]*>)?\s*\(\s*["'`]([a-z0-9_]+)["'`]/g)) {
      const callers = invoked.get(match[1]) ?? new Set();
      callers.add(path.relative(fileURLToPath(sourceRoot), file));
      invoked.set(match[1], callers);
    }
  }
  return invoked;
}

test("every app command the loopback-served UI invokes is granted to the main loopback webview", () => {
  const granted = loopbackMainGrantedCommands();
  const invoked = loopbackUiInvokedCommands();
  assert.ok(invoked.size > 20, "the sweep must find the UI's invoke calls");
  const ungranted = [...invoked.keys()]
    .filter((command) => !granted.has(command) && !LOOPBACK_UI_COMMANDS_NOT_GRANTED.has(command))
    .map((command) => `${command} <- ${[...invoked.get(command)].join(", ")}`);
  assert.deepEqual(
    ungranted,
    [],
    "the packaged UI runs on a loopback origin; grant these to the main webview there (an exact loopback capability) or keep them out of the UI",
  );
  for (const [command, reason] of LOOPBACK_UI_COMMANDS_NOT_GRANTED) {
    assert.ok(invoked.has(command), `${command} is no longer invoked; drop its exception (${reason})`);
    assert.ok(!granted.has(command), `${command} is now granted; drop its exception (${reason})`);
  }
  for (const command of [
    "sidecar_startup_status",
    "retry_sidecar_startup",
    "arm_update_install_recovery",
    "update_install_outcome",
    "open_update_release_url",
  ]) {
    assert.ok(granted.has(command), `${command} must be granted to the main loopback webview (#5981)`);
  }
});
