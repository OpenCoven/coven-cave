import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const topBar = await readFile(new URL("./top-bar.tsx", import.meta.url), "utf8");
const workspace = await readFile(new URL("./workspace.tsx", import.meta.url), "utf8");
const sidebar = await readFile(new URL("./sidebar-minimal.tsx", import.meta.url), "utf8");
const modal = await readFile(new URL("./mobile-handoff-modal.tsx", import.meta.url), "utf8");
const settingsShell = await readFile(new URL("./settings-shell.tsx", import.meta.url), "utf8");
const settingsPhone = await readFile(new URL("./settings-phone.tsx", import.meta.url), "utf8");
const settings = `${settingsShell}\n${settingsPhone}`;
const stepsList = await readFile(new URL("./pairing-steps-list.tsx", import.meta.url), "utf8");
const mobileModePref = await readFile(new URL("../lib/mobile-mode-pref.ts", import.meta.url), "utf8");
const mobileModeReconcile = await readFile(new URL("../lib/mobile-mode-reconcile.ts", import.meta.url), "utf8");
const desktopReachability = await readFile(
  new URL("../lib/desktop-reachability.ts", import.meta.url),
  "utf8",
);
const tailscaleFailure = await readFile(new URL("../lib/tailscale-failure.ts", import.meta.url), "utf8");
const tailscaleRecovery = await readFile(new URL("../lib/tailscale-recovery.ts", import.meta.url), "utf8");
const handoffRoute = await readFile(new URL("../app/api/mobile-handoff/route.ts", import.meta.url), "utf8");
const desktopChromeCss = await readFile(
  new URL("../styles/globals/desktop-chrome.css", import.meta.url),
  "utf8",
);
const shellResponsiveCss = await readFile(
  new URL("../styles/globals/shell-responsive.css", import.meta.url),
  "utf8",
);
const mobileStub = await readFile(new URL("../../src-tauri/frontend-stub/index.html", import.meta.url), "utf8");
const tauriConfig = await readFile(new URL("../../src-tauri/tauri.conf.json", import.meta.url), "utf8");
const tauriLib = await readFile(new URL("../../src-tauri/src/tauri_setup.rs", import.meta.url), "utf8");
const desktopReachabilityRust = (
  await Promise.all([
    readFile(new URL("../../src-tauri/src/desktop_reachability/mod.rs", import.meta.url), "utf8"),
    readFile(new URL("../../src-tauri/src/desktop_reachability/tailscale.rs", import.meta.url), "utf8"),
    readFile(new URL("../../src-tauri/src/desktop_reachability/launch_agent.rs", import.meta.url), "utf8"),
    readFile(new URL("../../src-tauri/src/desktop_reachability/process.rs", import.meta.url), "utf8"),
    readFile(new URL("../../src-tauri/src/desktop_reachability/daemon.rs", import.meta.url), "utf8"),
    readFile(new URL("../../src-tauri/src/desktop_reachability/tests.rs", import.meta.url), "utf8"),
  ])
).join("\n");

assert.match(topBar, /onOpenMobileHandoff/, "TopBar should accept a mobile handoff opener");
assert.match(topBar, /ph:device-mobile/, "TopBar should render a mobile-phone icon");
assert.match(topBar, /top-bar__mobile-handoff/, "TopBar handoff button should have a stable desktop-only class");
// The desktop sidebar no longer carries a phone-handoff button — the feature is
// reached from the (mobile) TopBar. The sidebar must not re-introduce it.
assert.doesNotMatch(sidebar, /onOpenMobileHandoff/, "Sidebar should not carry a mobile handoff button");
assert.doesNotMatch(sidebar, /Open on phone/, "Sidebar should not expose an Open-on-phone control");
assert.match(workspace, /MobileHandoffModal/, "Workspace should mount the mobile handoff modal");
assert.match(workspace, /subscribeMobileModeEnabled/, "Workspace should subscribe to the shared canonical mobile preference adapter");
assert.match(
  workspace,
  /useSyncExternalStore\(\s*subscribeMobileModeEnabled,\s*readMobileModeEnabled,\s*readMobileModeEnabled,?\s*\)/,
  "Workspace should follow canonical mobile-mode changes made by Settings",
);
assert.match(workspace, /writeMobileModeEnabled\(enabled\)/, "Workspace should persist mobile-mode changes through the canonical adapter");
assert.match(settings, /subscribeMobileModeEnabled/, "Settings should subscribe to the same canonical mobile preference adapter");
assert.match(
  settingsPhone,
  /useSyncExternalStore\(\s*subscribeMobileModeEnabled,\s*readMobileModeEnabled,\s*readMobileModeEnabled,?\s*\)/,
  "Settings and Workspace should render the same mobile-mode snapshot",
);
assert.match(
  mobileModePref,
  /return readAppPreferences\(\)\.phone\.mobileMode/,
  "mobile mode reads the server-bootstrapped preference instead of the current origin",
);
assert.match(
  mobileModePref,
  /updateAppPreferences\(\{ phone: \{ mobileMode: enabled \} \}\)/,
  "mobile mode writes a typed patch to the canonical preference store",
);
assert.match(
  mobileModePref,
  /export function subscribeMobileModeEnabled[\s\S]{0,180}subscribeAppPreferences\(listener\)/,
  "mobile mode should expose the canonical preference event to every mounted surface",
);
assert.doesNotMatch(
  mobileModePref,
  /localStorage\.(?:getItem|setItem|removeItem)/,
  "the shared mobile-mode adapter must not treat one loopback origin as authority",
);
assert.match(mobileModeReconcile, /action: enabled \? "app-start" : "app-stop"/, "the shared reconciler should start or stop the native route from the desired state");
assert.match(workspace, /reconcileMobileModeRequest/, "Workspace should share the mobile-mode request circuit breaker");
assert.match(settings, /reconcileMobileModeRequest/, "Settings should share the mobile-mode request circuit breaker");
assert.match(mobileModeReconcile, /json\.unavailable === true \|\| response\.status === 503/, "current clean unavailability and legacy 503 responses block automatic retries");
assert.match(mobileModeReconcile, /options\?\.force/, "user Retry and toggle actions bypass the automatic circuit breaker");
assert.match(workspace, /mobileModeHost/, "Workspace should keep the current native app host returned by the route");

assert.match(
  workspace,
  /const didInitialMobileModeReconcileRef = useRef\(false\)[\s\S]*suppressError: isInitialReconcile && !mobileModeEnabled/,
  "Workspace should silently send one boot-time app-stop when the persisted mobile-mode preference is disabled",
);
assert.doesNotMatch(
  workspace,
  /if \(!mobileModeEnabled && !mobileModeWasEnabledRef\.current\) return/,
  "Workspace must not skip the initial disabled reconciliation because stale Tailscale Serve routes persist outside the UI process",
);
assert.match(workspace, /setMobileModeEnabled/, "Workspace should expose a way to toggle mobile mode from Settings");
assert.match(modal, /\/api\/mobile-handoff/, "Modal should call the mobile handoff API");
assert.match(modal, /startAbortRef/, "Modal should keep an AbortController ref for in-flight start/reset");
assert.match(modal, /new AbortController\(\)/, "Modal should abort stale handoff fetches on refresh/close");
assert.match(modal, /signal: controller\.signal/, "Modal handoff fetch must pass AbortSignal");
assert.match(
  modal,
  /controller\.signal\.aborted \|\| \(err instanceof Error && err\.name === "AbortError"\)/,
  "Modal must ignore AbortError instead of clobbering state with a failure",
);
assert.match(
  modal,
  /const closeModal[\s\S]{0,220}availabilityGenerationRef\.current \+= 1;[\s\S]{0,180}onClose\(\)/,
  "closing the modal should synchronously invalidate pending native availability work",
);
assert.match(modal, /onClose=\{closeModal\}/, "every modal dismissal should use the race-fenced close path");
assert.match(
  modal,
  /useLayoutEffect\([\s\S]{0,260}availabilityGenerationRef\.current \+= 1;[\s\S]{0,180}startAbortRef\.current\?\.abort\(\)/,
  "an external unmount should synchronously invalidate native availability work too",
);
assert.match(modal, /dangerouslySetInnerHTML/, "Modal should render the QR SVG returned by the API");
assert.match(modal, /expiresAtIso/, "Modal should display the invite expiry");
assert.match(modal, /copyText\(/, "Modal should support copying the authenticated URL");
assert.match(modal, /autoCopyRequest/, "Modal should accept an auto-copy request from sidebar handoff");
assert.match(modal, /lastAutoCopyRequestRef/, "Modal should copy the invite only once per sidebar request");
assert.match(modal, /Copy invite/, "Modal should make the invite link copyable");
assert.match(modal, /nativeHost/, "Modal should understand the stable native app host returned by mobile mode");
assert.match(modal, /Copy host/, "Modal should make the stable native app host copyable");
assert.match(modal, /action: "app-start"/, "Modal should refresh native app mode without requiring an invite");
assert.match(modal, /handoff\?\.inviteUrl \|\| handoff\?\.url/, "Modal should prefer inviteUrl while supporting url fallback");
assert.match(modal, /mobile-handoff__link[\s\S]*href=\{handoff\.inviteUrl \|\| handoff\.url\}/, "Modal should display the invite link as a clickable link");
assert.match(desktopChromeCss, /\.mobile-handoff__link/, "Invite link should have stable styling");
assert.match(modal, /action: "reset"/, "Modal should expose explicit Tailscale Serve reset");

// ── Durable desktop availability gate ────────────────────────────────────────
// A pairing code is useful remotely only if the packaged macOS sidecar survives
// the GUI window. Resolve that native reachability state before app-start can
// publish a QR, while preserving an explicit, accurately-labelled session-only
// escape hatch for people who do not want a LaunchAgent.
assert.match(
  desktopReachability,
  /export function backgroundAvailabilityReadiness[\s\S]*"not-applicable"[\s\S]*"ready"[\s\S]*"needs-consent"/,
  "desktop reachability should classify whether pairing needs native availability consent",
);
assert.match(
  desktopReachability,
  /export function subscribeDesktopReachability[\s\S]{0,260}desktopReachabilityListeners\.add\(listener\)/,
  "desktop reachability should publish one canonical native status to every surface",
);
assert.match(
  desktopReachability,
  /writeDesktopReachability[\s\S]{0,500}publishDesktopReachability\(result\)/,
  "native reachability writes should notify every mounted surface",
);
const reachabilityRead = modal.indexOf("readDesktopReachability()");
const automaticAppStart = modal.indexOf("start(autoCopyRequest)");
assert.ok(
  reachabilityRead !== -1 && automaticAppStart !== -1 && reachabilityRead < automaticAppStart,
  "the modal must read desktop reachability before its automatic app-start",
);
assert.match(
  modal,
  /availabilityGate[\s\S]*backgroundAvailabilityReadiness/,
  "the modal should gate pairing on the classified desktop availability state",
);
assert.match(
  desktopReachability,
  /write:[\s\S]{0,180}= writeDesktopReachability[\s\S]{0,400}await write\(\{ \.\.\.status\.config, daemonMode: true \}\)/,
  "explicit availability consent should preserve the existing sleep policy while enabling daemon mode",
);
assert.match(
  desktopReachability,
  /backgroundAvailabilityReadiness\(next\) !== "ready"[\s\S]{0,240}Background availability could not be verified\. Keep Cave open and try again\./,
  "the enable helper must verify the installed LaunchAgent before pairing continues",
);
assert.match(
  modal,
  /enableBackgroundAvailability[\s\S]{0,500}enableDesktopBackgroundAvailability\(reachability\)[\s\S]{0,500}start\(/,
  "the explicit enable path should verify background availability before app-start",
);
assert.match(
  modal,
  /const generation = availabilityGenerationRef\.current;[\s\S]{0,260}await enableDesktopBackgroundAvailability\(reachability\);[\s\S]{0,180}availabilityGenerationRef\.current !== generation\) return;[\s\S]{0,220}start\(autoCopyRequest\)/,
  "a native enable that finishes after dismissal must not publish a pairing route",
);
assert.match(
  modal,
  /continueForThisSession[\s\S]{0,300}setSessionOnly\(true\)/,
  "the gate should retain an explicit session-only choice",
);
assert.match(modal, /Pair for this session/, "the fallback action should be labelled as session-only pairing");
assert.match(
  modal,
  /This session ends when Cave closes\./,
  "session-only pairing must not imply that the phone remains reachable after the GUI closes",
);
assert.match(
  modal,
  /Keep Cave available after this window closes\?/,
  "the durable pairing choice should disclose the LaunchAgent outcome before consent",
);
assert.match(
  modal,
  /Stay awake while paired/,
  "background consent should keep the separate power-cost sleep setting explicit",
);
assert.match(
  settingsPhone,
  /Your paired phone disconnects when this window closes\./,
  "legacy paired phones without daemon mode should receive an actionable availability warning",
);
assert.match(settingsPhone, /Keep available/, "the legacy warning should offer a one-click availability CTA");
assert.match(
  settingsPhone,
  /enableDesktopBackgroundAvailability/,
  "the legacy CTA should use the same verified native availability helper as new pairing",
);
const phoneSection = settingsPhone.slice(settingsPhone.indexOf("export function PhoneSection"));
const reachabilityCard = settingsPhone.slice(
  settingsPhone.indexOf("function DesktopReachabilityCard"),
  settingsPhone.indexOf("function MobileWriteAccessCard"),
);
assert.match(
  reachabilityCard,
  /subscribeDesktopReachability/,
  "the legacy reachability card should follow canonical availability writes",
);
assert.match(
  phoneSection,
  /subscribeDesktopReachability/,
  "the Settings pairing gate should follow canonical availability writes",
);
assert.match(
  phoneSection,
  /const \[mobileModeEnablePending,[\s\S]{0,240}const mobileModeRequested = mobileModeEnabled \|\| mobileModeEnablePending/,
  "an enable request should remain local until the user chooses durable or session-only availability",
);
const mobileModeChange = phoneSection.slice(
  phoneSection.indexOf("const onMobileModeChange"),
  phoneSection.indexOf("const enablePairingAvailability"),
);
assert.ok(
  mobileModeChange.indexOf('pairingAvailabilityGate !== "ready"')
    < mobileModeChange.indexOf("writeMobileModeEnabled(enabled)"),
  "Settings must not publish Mobile Mode=true before its availability consent gate passes",
);
assert.match(
  phoneSection,
  /enablePairingAvailability[\s\S]{0,700}writeMobileModeEnabled\(true\)[\s\S]{0,180}reconcileMobileMode\(true/,
  "verified background availability should publish the shared preference before starting the route",
);
const settingsReachabilityRead = phoneSection.indexOf("readDesktopReachability()");
const settingsAutomaticStart = phoneSection.indexOf("void reconcileMobileMode(mobileModeEnabled)");
assert.ok(
  settingsReachabilityRead !== -1
    && settingsAutomaticStart !== -1
    && settingsReachabilityRead < settingsAutomaticStart,
  "Settings must resolve desktop reachability before its automatic pairing start",
);
assert.match(
  phoneSection,
  /if \(pairingAvailabilityGate !== "ready"\) return;[\s\S]{0,180}void reconcileMobileMode\(mobileModeEnabled\)/,
  "Settings must not mint its first QR while the availability choice is unresolved",
);
assert.match(
  phoneSection,
  /enablePairingAvailability[\s\S]{0,500}enableDesktopBackgroundAvailability\(pairingReachability\)[\s\S]{0,500}reconcileMobileMode\(true/,
  "Settings should verify the helper before requesting a durable pairing code",
);
assert.match(
  phoneSection,
  /continuePairingForSession[\s\S]{0,320}setPairingSessionOnly\(true\)[\s\S]{0,320}reconcileMobileMode\(true/,
  "Settings should require an explicit, accurately-labelled session-only fallback",
);
assert.match(
  desktopReachabilityRust,
  /fn launch_agent_reconciliation_required\(\s*previous: &DesktopReachabilityConfig,\s*next: &DesktopReachabilityConfig,\s*launch_agent_is_ready: bool,\s*launch_agent_is_present: bool,\s*\)[\s\S]{0,420}next\.daemon_mode && !launch_agent_is_ready[\s\S]{0,220}!next\.daemon_mode && launch_agent_is_present/,
  "native reconciliation must repair missing, stale, unloaded, and stray LaunchAgents",
);
assert.match(
  desktopReachabilityRust,
  /fn launch_agent_installed\(\) -> bool \{\s*launch_agent_configuration_is_current\(\) && launch_agent_loaded\(\)/,
  "LaunchAgent readiness must verify both the current plist and the loaded job",
);
assert.match(
  desktopReachabilityRust,
  /fn launch_agent_loaded\(\)[\s\S]{0,260}run_launchctl\(&\["print", &service\]\)\.is_ok\(\)/,
  "LaunchAgent readiness must query launchd instead of trusting a plist file",
);

// ── Handoff modal renders the ladder too (pairing overhaul W6) ───────────────
// The route already reported PairingStep[] on success and failure; the modal
// used to discard it and show one opaque string.
assert.match(modal, /steps\?: PairingStep\[\]/, "modal payload types carry the route's pairing ladder");
assert.match(modal, /errorSteps \? \(/, "a failed handoff renders the ladder — which rung broke — not just an error string");
assert.match(modal, /<PairingStepsList steps=\{errorSteps\}/, "the failure ladder uses the shared renderer");
assert.match(modal, /<PairingStepsList steps=\{displaySteps\}/, "the success body shows the compact ladder with the live phone rung");
assert.match(
  modal,
  /step\.id === "phone" \? \{ \.\.\.step, state: "ok" as const, detail: undefined \} : step/,
  "the polled paired signal flips the phone rung to done without refetching the whole handoff",
);
assert.match(modal, /action: "status"/, "the phone-seen poll uses the cheap status action, not the Tailscale-spawning handoff");
assert.match(
  modal,
  /usePausablePoll\(\(\) => void pollPhoneSeen\(\), 5000, \{ enabled: open && phoneRungPending \}\)/,
  "the poll runs only while the modal is open and the phone rung is still pending, pausing in hidden tabs",
);
assert.match(
  modal,
  /Don’t type this computer’s 127\.0\.0\.1 or Wi‑Fi LAN address/,
  "the host card warns against typing loopback/LAN addresses into the phone (aligns with the iOS-side advice)",
);
assert.match(
  handoffRoute,
  /action === "status"[\s\S]{0,200}readMobileLastSeen\(\)/,
  "the route exposes a cheap paired-signal read that never spawns tailscale",
);
// cave-i74f: the invite may carry a #chat-<id> fragment (Continue on phone),
// so the canonical field is the fragment-aware inviteUrl.
assert.match(handoffRoute, /const inviteUrl = invite\s*\? withChatFragment\(invite\.url, chatId\)\s*: new URL\("\/connect", discovery\.serveUrl\)/, "legacy invites preserve the chat fragment while device approval uses the proven origin");
assert.match(handoffRoute, /inviteUrl,\r?\n\s*url: inviteUrl,/, "API should expose inviteUrl as the canonical invite field");
assert.match(handoffRoute, /appUrl: inviteUrl/, "API should keep appUrl as an inviteUrl alias for compatibility");
assert.match(handoffRoute, /action === "app-start"/, "API should expose a native app mobile-mode start action");
assert.match(handoffRoute, /action === "app-stop"/, "API should expose a native app mobile-mode stop action");
assert.match(handoffRoute, /nativeHost/, "API should return the exact host the native iOS app should connect to");
assert.match(handoffRoute, /nativeUrl/, "API should return the full Tailscale Serve URL for smoke checks and copying");
assert.match(handoffRoute, /ensureNativeAppServe/, "API should share one reconcile path for stale Tailscale Serve targets");
assert.match(handoffRoute, /nativeAppBackendUrl/, "native mobile mode should choose a backend separately from invite handoff");
assert.match(handoffRoute, /COVEN_CAVE_NATIVE_APP_BACKEND_URL/, "native mobile mode should allow an explicit loopback backend override");
// cave-gzje: the packaged bundle publishes ITS OWN sidecar and mints signed
// invites — it must not depend on a dev checkout's tokenless :3000 server.
assert.doesNotMatch(
  handoffRoute,
  /http:\/\/127\.0\.0\.1:3000/,
  "bundled app-start must not hard-depend on the dev checkout's tokenless :3000 server",
);
assert.match(handoffRoute, /function nativeTokenlessMode\(\)/, "the tokenless/invite trust decision should be a single named predicate");
assert.match(
  handoffRoute,
  /if \(!managed && !nativeTokenlessMode\(\)\) \{[\s\S]*?createMobileInvite\(\{[\s\S]*?accessSecret,[\s\S]*?sidecarToken: process\.env\.COVEN_CAVE_AUTH_TOKEN/,
  "legacy token-gated app-start mints an invite, but managed pairing never does",
);
assert.match(
  handoffRoute,
  /qrTarget = withChatFragment\(invite\.url, chatId\)/,
  "the token-gated app-start QR is the SIGNED invite, still carrying the chat fragment",
);
assert.match(
  handoffRoute,
  /appInviteUrl: invite\.appInviteUrl/,
  "app-start returns the covencave:// deep link so the Copy-app-link button works",
);
assert.match(handoffRoute, /verifyNativeAppBackend/, "native mobile mode should verify the tokenless backend before publishing Serve");
assert.match(handoffRoute, /\/api\/familiars/, "native backend readiness should use the same lightweight endpoint as the iOS connection probe");
assert.match(handoffRoute, /pnpm mobile:tailscale:app/, "native backend readiness errors should point to the documented app-mode command");
assert.match(
  handoffRoute,
  /function trustedBackendPort\(\)[\s\S]*process\.env\.PORT \|\| "3000"/,
  "API should derive the backend port from the trusted sidecar PORT instead of the request Host",
);
assert.match(
  handoffRoute,
  /function rejectMismatchedHostPort[\s\S]*hostPort && hostPort !== expectedPort[\s\S]*status: 400/,
  "API should reject request Host ports that do not match the trusted sidecar port",
);
assert.match(
  handoffRoute,
  /const backend = backendUrl\(\)/,
  "API should build the backend URL without passing the request-derived URL into the backend target",
);
assert.doesNotMatch(
  handoffRoute,
  /const port = url\.port \|\| process\.env\.PORT/,
  "API must not use the request URL Host port as the backend Serve target",
);
assert.match(handoffRoute, /NODE_ENV !== "production"[\s\S]*pnpm mobile:tailscale/, "API should give an actionable dev hint when the access token is missing");
// `await` since cave-fawvh: provisioning restricts the state directory and the
// token file to this user before handing back a plaintext secret, and on
// Windows that means reading a DACL out of a subprocess. The `await` is part of
// what this pin protects — dropping it would resolve the guard to a Promise,
// which is truthy, so `if (!access)` would sail past a refusal.
assert.match(
  handoffRoute,
  /async function ensureNativeAppServe[\s\S]*?const access = await resolveMobileAccessSecret\(\);[\s\S]*?if \(!access\) \{[\s\S]*?return mobileAccessUnavailableResponse\(\)/,
  "native app mobile-mode start must await resolving (or self-provisioning) the mobile access secret before starting Tailscale Serve",
);
assert.match(settingsShell, /<PhoneSection onUseAsHub=/, "Settings should render the focused Phone section");
assert.match(settings, /mobileModeEnabled/, "Settings should receive the live mobile mode enabled state");
assert.match(settings, /onMobileModeChange/, "Settings should expose a toggle callback for mobile mode");
// The poll must keep ticking through prerequisite failures — the reconciler's
// TTL breaker rate-limits real probes, and the card self-heals once Tailscale
// comes up (a gated poll shipped a stale "Tailscale isn't running" over a
// live connection).
assert.match(settings, /usePausablePoll\(\(\) => void reconcileMobileMode\(true\), 60_000, \{\s*enabled: mobileModeEnabled && pairingAvailabilityGate === "ready",?\s*\}\)/, "Settings polls only after availability consent; the shared TTL breaker owns retry pacing");
assert.doesNotMatch(settings, /autoRetryBlocked/, "the poll-stopping latch is gone from Settings");
{
  const workspaceSrc = await readFile(new URL("./workspace.tsx", import.meta.url), "utf8");
  assert.match(
    workspaceSrc,
    /usePausablePoll\(\(\) => void reconcileMobileMode\(mobileModeEnabled\), 60_000, \{\s*enabled: mobileModeEnabled,?\s*\}\)/,
    "Workspace keeps polling too; both consumers rely on the shared TTL breaker",
  );
  assert.doesNotMatch(workspaceSrc, /mobileModeAutoRetryBlocked/, "the poll-stopping latch is gone from Workspace");
}
{
  const reconciler = await readFile(new URL("../lib/mobile-mode-reconcile.ts", import.meta.url), "utf8");
  assert.match(reconciler, /RETRY_BLOCK_TTL_MS = 45_000/, "the breaker half-opens on a TTL instead of latching forever");
  assert.match(reconciler, /now\(\) - blocked\.at < RETRY_BLOCK_TTL_MS/, "cached failures expire so the status tracks reality");
}
assert.match(settings, /Mobile mode/, "Settings should label the one-click native iOS route switch");
assert.doesNotMatch(settings, /CopyValue value="pnpm mobile:tailscale:app"/, "Settings should not require copying a terminal command for normal mobile mode");

// ── The pairing card (cave-rkiw): one scan, plain language, jargon demoted ──
assert.match(settings, /classifyTailscaleFailure/, "Settings translates handoff failures into plain language");
assert.match(settingsPhone, /TailscaleRecoveryActions/, "Phone settings offer native Tailscale recovery beside a failed checklist rung");
assert.match(modal, /TailscaleRecoveryActions/, "Open-on-phone offers the same recovery path instead of a dead QR");
assert.match(
  tailscaleRecovery,
  /await invoke\("open_tailscale_app"\)/,
  "frontend recovery reaches only the fixed native Tailscale launcher command",
);
assert.match(
  tauriLib,
  /shell_open,\s*open_tailscale_app,\s*open_x_oauth_url/,
  "the packaged desktop registers the native Tailscale launcher",
);
assert.match(
  tailscaleRecovery,
  /TAILSCALE_RECOVERY_DELAYS_MS\s*=\s*\[\s*750\s*,\s*1_250\s*,\s*2_000\s*,\s*3_000\s*,\s*4_000\s*,\s*5_000\s*\]/,
  "recovery retries are prompt but bounded",
);
assert.match(
  settings,
  /Pairing secret unavailable/,
  "the access-rung failure explains the self-provisioned pairing secret instead of quoting pnpm incantations",
);
assert.match(
  settings,
  /Tailscale Serve needs permission[\s\S]{0,300}sudo tailscale set --operator=\$USER/,
  "Linux Serve permission failures show the one-time operator fix instead of generic restart advice",
);
assert.match(settings, /Technical details/, "the raw handoff error stays available behind a disclosure");

// ── Guided pairing checklist (cave-jr4r.1) ───────────────────────────────────
// The route reports its whole probe ladder as structured steps; the Phone
// card renders them instead of guessing which rung broke from one string.
assert.match(
  handoffRoute,
  /steps: buildPairingSteps\(\{\s*access: \{ ok: false, detail: error \}/,
  "a missing access token reports the ladder with the first rung failed",
);
assert.match(
  handoffRoute,
  /const tailscale = classifyTailscaleSelf\(self\);/,
  "the tailscale probe classifies BackendState (install vs start vs sign in)",
);
assert.match(
  handoffRoute,
  /route: \{ ok: false, detail: routeDetail \}/,
  "a dead tailnet route reports as the route rung, with the serve detail",
);
assert.match(
  handoffRoute,
  /phoneSeenAt: lastSeenAt,\s*\}\)/,
  "the success response carries the full ladder including the phone rung",
);
// The ladder renderer is shared between the Settings Phone card and the
// handoff modal (src/components/pairing-steps-list.tsx) so both surfaces tell
// the same story about which rung broke.
assert.match(stepsList, /aria-label="Pairing checklist"/, "the shared ladder renders as a labelled checklist");
assert.match(
  stepsList,
  /PAIRING_STEP_GLYPH: Record<PairingStep\["state"\], \{ icon: IconName; className: string; announce: string \}>/,
  "each checklist state pairs an icon with screen-reader text — never color alone",
);
assert.match(
  settings,
  /<PairingStepsList[\s\S]*steps=\{displaySteps\}[\s\S]*showAllDetails/,
  "the Phone card renders the full ladder through the shared component",
);
assert.doesNotMatch(settings, /PAIRING_STEP_GLYPH/, "settings no longer owns a private glyph map — the shared component does");
assert.match(
  settings,
  /mobileModeEnabled && friendly && error && !steps/,
  "the one-string friendly fallback only renders when the route couldn't report its ladder",
);
assert.match(
  tailscaleFailure,
  /text\.includes\("signed out"\)/,
  "the shared fallback vocabulary understands signed-out failures",
);
assert.match(
  settings,
  /aria-label="Pairing code for your iPhone camera"[\s\S]{0,80}dangerouslySetInnerHTML=\{\{ __html: handoff\.qrSvg \}\}/,
  "Settings renders the pairing QR right in the phone section",
);
assert.match(settings, /Scan with your iPhone camera/, "the pairing card leads with the one-scan instruction");
assert.match(settings, /Manual setup/, "typing the address is demoted to a collapsed manual-setup path");
assert.doesNotMatch(
  settings,
  /Enter the address in the app/,
  "the four-step type-the-host walkthrough is retired from the section body",
);
assert.match(desktopChromeCss, /\.mobile-handoff-qr/, "QR block should have stable layout CSS");
assert.match(
  shellResponsiveCss,
  /@media \(max-width: 1023px\)[\s\S]*\.top-bar__mobile-handoff[\s\S]*display: none/,
  "Phone handoff button should hide on mobile/tablet chrome",
);
assert.match(mobileStub, /Invite link or Tailscale URL/, "Mobile connection screen should label the real accepted input");
assert.doesNotMatch(mobileStub, /opencoven:\/\/connect/, "Mobile connection screen should not accept custom-scheme app links");
assert.doesNotMatch(mobileStub, /plugin:deep-link/, "Mobile connection screen should not consume native custom-scheme deep links");
assert.match(mobileStub, /Paste invite link/, "Mobile connection screen should make paste the fallback path");
assert.match(mobileStub, /id="clear-url"[\s\S]*hidden/, "Mobile connection screen should hide clear until a saved URL exists");

// ── Guided prerequisite + unreachable journey (cave-jr4r.2 webview slice) ────
assert.match(
  mobileStub,
  /Your Cave lives on your desktop — this phone is a remote for it\./,
  "the connect screen explains the desktop model before asking for a URL",
);
assert.match(
  mobileStub,
  /Both devices need Tailscale[\s\S]*Install the free <strong>Tailscale<\/strong> app from the App Store[\s\S]*same Tailscale account[\s\S]*Turn Tailscale on/,
  "the first-time explainer walks the three Tailscale steps in order",
);
assert.doesNotMatch(
  mobileStub,
  /apps\.apple\.com|itms|tailscale:\/\//,
  "no store/scheme links — the stub webview has no back affordance, so navigation traps; native deep-linking is the Swift half of jr4r.2",
);
assert.match(
  mobileStub,
  /mode: "no-cors"[\s\S]*cache: "no-store"[\s\S]*signal: controller\.signal/,
  "connect probes the desktop origin first (opaque reachability, timed out via AbortController)",
);
assert.match(
  mobileStub,
  /Tailscale is off on this phone\.<\/strong>[\s\S]*Your desktop is asleep\.<\/strong>[\s\S]*CovenCave isn’t open on the desktop\.<\/strong>/,
  "unreachable diagnostics list the causes most-likely-first: phone Tailscale, asleep desktop, Cave quit",
);
assert.match(
  mobileStub,
  /id="connect-anyway"/,
  "a probe false-negative must never trap anyone — Connect anyway skips the reachability gate",
);
assert.match(
  mobileStub,
  /guardedConnect\(input\.value\)\.catch\(showInputError\)/,
  "async connect surfaces normalize() rejections into the visible error line",
);
assert.doesNotMatch(tauriConfig, /"deep-link"[\s\S]*"scheme": \["opencoven"\]/, "iOS app should not register a custom app connect URL scheme");
assert.doesNotMatch(tauriLib, /tauri_plugin_deep_link::init/, "iOS shell should not install the deep-link plugin");

// A `tailscale serve --bg` result is never success evidence on its own. Every
// claim is verified from a fresh Serve status snapshot, and discovery never
// promotes an unverified MagicDNS hostname.
assert.doesNotMatch(
  handoffRoute,
  /error: "failed to start tailscale serve"/,
  "route discovery remains centralized instead of treating a failed Serve mutation as a success",
);
assert.match(
  handoffRoute,
  /serveRouteOwnedByBackend\(verified\.status, backend\)/,
  "a fresh status snapshot must prove exclusive backend ownership after every Serve mutation",
);
assert.equal(
  handoffRoute.match(/tailnetDiscoveryProof\(\{[\s\S]{0,240}allowMagicDnsFallback: false/g)?.length,
  2,
  "browser and native discovery both reject unverified MagicDNS fallback",
);
assert.match(
  handoffRoute,
  /nativeAppDiscoveryProof\(\{[\s\S]{0,300}allowMagicDnsFallback: false/,
  "the explicit native HTTP fallback must use its Tailscale IP instead of an unproven HTTPS hostname",
);
assert.match(
  handoffRoute,
  /`--http=\$\{backendPort\(backend\)\}`/,
  "native mobile mode should ask Tailscale Serve for a plain HTTP port fallback",
);
assert.match(
  handoffRoute,
  /mutateOwnedServeRoute\([\s\S]{0,160}`--http=\$\{backendPort\(backend\)\}`/,
  "native HTTP fallback uses the same post-mutation ownership verification",
);
assert.match(
  handoffRoute,
  /status", "--self", "--json"/,
  "route reads self status as JSON to source the MagicDNS fallback host",
);
assert.match(
  handoffRoute,
  /warning: fallbackWarning \?\? serveWarning/,
  "route returns the serve-start failure as a non-fatal warning alongside the link",
);
assert.match(
  modal,
  /handoff\.warning \?\s*\(\s*<p className="mobile-handoff__warning">\{handoff\.warning\}/,
  "modal shows the non-fatal warning while still rendering the link and QR",
);
assert.match(desktopChromeCss, /\.mobile-handoff__warning/, "the non-fatal warning has stable styling");

console.log("mobile-handoff.test.ts OK");

// ─── Install-the-app QR (cave-jr4r.3, #3802) ─────────────────────────────────
// The Phone card leads its Get-the-app group with an install QR — a phone
// without the app can't act on the pairing code. Config-gated: the route only
// reports a URL when a real TestFlight/App Store link is configured, so
// nothing is ever invented.
assert.match(
  handoffRoute,
  /if \(action === "install-info"\) \{[\s\S]{0,120}resolveIosInstallUrl\(\)/,
  "the route answers install-info from the config-gated resolver",
);
assert.match(
  handoffRoute,
  /if \(!installUrl\) return NextResponse\.json\(\{ ok: true, configured: false \}\)/,
  "an unconfigured install link reports configured:false — never an invented URL",
);
assert.match(settings, /action: "install-info"/, "the Phone card asks the route for the install link");
assert.match(
  settings,
  /aria-label="Install code for your iPhone camera"[\s\S]{0,80}dangerouslySetInnerHTML=\{\{ __html: install\.qrSvg \}\}/,
  "the Phone card renders the install QR when configured",
);
assert.match(
  settings,
  /\{install \? \(\s*<div[\s\S]*aria-label="Install code for your iPhone camera"/,
  "without a configured link the optional install QR stays hidden",
);
assert.match(
  settings,
  /id=\{settingsGroupId\("Get the app"\)\}[\s\S]*Build it with Xcode[\s\S]*Setup guide/,
  "the Get-the-app card keeps the source-build path when no install link is configured",
);
assert.match(
  settings,
  /className="settings-phone-control-grid"[\s\S]*id=\{settingsGroupId\("Pair"\)\}[\s\S]*className="settings-phone-side-stack"/,
  "the control sheet keeps Pair beside its supporting card stack",
);
assert.match(
  settings,
  /className="settings-phone-side-stack">\s*<IosInstallCard \/>\s*<DesktopReachabilityCard \/>/,
  "desktop reachability follows installation in the supporting stack",
);
assert.match(
  settings,
  /<\/div>\s*<\/div>\s*<SettingsDeviceAccess[\s\S]+?<MobileWriteAccessCard \/>/,
  "device approval and phone write access follow the two-column control sheet",
);
