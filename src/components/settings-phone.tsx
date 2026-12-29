"use client";

import { Switch } from "@opencoven/ui/components/ui/switch";
import { Disclosure, DisclosureSection } from "@/components/ui/disclosure";
import "@/styles/settings-phone.css";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { PairingStepsList } from "@/components/pairing-steps-list";
import { SettingsDeviceAccess } from "@/components/settings-device-access";
import { TailscaleRecoveryActions } from "@/components/tailscale-recovery-actions";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { useAnnouncer } from "@/components/ui/live-region";
import { settingsGroupId } from "@/components/ui/settings-group";
import { copyText } from "@/lib/clipboard";
import {
  backgroundAvailabilityReadiness,
  enableDesktopBackgroundAvailability,
  readDesktopReachability,
  subscribeDesktopReachability,
  writeDesktopReachability,
  type DesktopReachabilityConfig,
  type DesktopReachabilityStatus,
} from "@/lib/desktop-reachability";
import { Icon } from "@/lib/icon";
import type { PairingStep } from "@/lib/mobile-handoff";
import {
  readMobileModeEnabled,
  subscribeMobileModeEnabled,
  writeMobileModeEnabled,
} from "@/lib/mobile-mode-pref";
import {
  reconcileMobileModeRequest,
  type MobileModeResponse,
} from "@/lib/mobile-mode-reconcile";
import { openExternalUrl } from "@/lib/open-external";
import {
  PasskeyError,
  deletePasskey,
  listPasskeys,
  passkeySupport,
  provePasskeyPresence,
  registerPasskey,
  type PasskeyCredentialSummary,
} from "@/lib/passkey-client";
import { relativeTime } from "@/lib/relative-time";
import { classifyTailscaleFailureKind } from "@/lib/tailscale-failure";
import { usePausablePoll } from "@/lib/use-pausable-poll";
import { suggestedHubEndpoint } from "./settings-multihost";

type MobileHandoffCardState = {
  nativeHost: string | null;
  inviteUrl: string | null;
  appInviteUrl: string | null;
  qrSvg: string | null;
  lastSeenAt: number | null;
  pairingMode?: "device-approval";
};

type ReachabilitySettingKey = keyof DesktopReachabilityConfig;
type MobileWriteFlagKey = "grantMutations" | "fileWrites" | "canvasWrites" | "commandRuns";
type ChipTone = "success" | "warning" | "muted";
type PairingAvailabilityGate = "checking" | "needs-consent" | "ready";

const PAUSED_PAIRING_STEPS: PairingStep[] = [
  { id: "access", label: "Pairing service ready", state: "skipped", detail: "Mobile mode off" },
  { id: "backend", label: "Cave server reachable", state: "skipped", detail: "Mobile mode off" },
  { id: "tailscale", label: "Tailscale connected", state: "skipped", detail: "Mobile mode off" },
  { id: "route", label: "Tailnet route live", state: "skipped", detail: "Mobile mode off" },
  { id: "phone", label: "Phone seen", state: "skipped", detail: "Mobile mode off" },
];

const CHECKING_PAIRING_STEPS: PairingStep[] = [
  { id: "access", label: "Pairing service ready", state: "pending", detail: "Checking…" },
  { id: "backend", label: "Cave server reachable", state: "pending", detail: "Waiting" },
  { id: "tailscale", label: "Tailscale connected", state: "pending", detail: "Waiting" },
  { id: "route", label: "Tailnet route live", state: "pending", detail: "Waiting" },
  { id: "phone", label: "Phone seen", state: "pending", detail: "Waiting" },
];

const WRITE_ACCESS_ROWS: Array<{
  key: MobileWriteFlagKey;
  label: string;
  hint: string;
}> = [
  {
    key: "grantMutations",
    label: "Allow permission changes from phone",
    hint: "Grant or revoke familiar project access, and decide grant requests, from the Cave app. Off keeps those desktop-only.",
  },
  {
    key: "fileWrites",
    label: "Allow file edits from phone",
    hint: "Save files, revert, commit and open pull requests in the Code tab from your phone. Off keeps phone access read-only.",
  },
  {
    key: "canvasWrites",
    label: "Allow canvas edits from phone",
    hint: "Generate, refine, comment on, and delete canvas artifacts. Off keeps the phone’s Canvas tab view-only.",
  },
  {
    key: "commandRuns",
    label: "Allow commands from phone",
    hint: "Review and run one Bash block at a time from a saved chat reply. It can change files in that chat’s project and has no network access. Off refuses every command.",
  },
];

/** Plain-language framing for handoff failures. Raw diagnostics stay behind a
 * disclosure while the headline tells a person what to do next. */
export function classifyTailscaleFailure(raw: string): { headline: string; hint: string } {
  const kind = classifyTailscaleFailureKind(raw);
  if (kind === "pairing-secret") {
    return {
      headline: "Pairing secret unavailable",
      hint: "Cave provisions the pairing secret automatically — retry below. If this persists, restart Cave and check the app data folder’s permissions.",
    };
  }
  if (kind === "not-installed") {
    return {
      headline: "Tailscale isn’t installed",
      hint: "Install Tailscale from tailscale.com/download and sign in — pairing resumes here automatically.",
    };
  }
  if (kind === "signed-out") {
    return {
      headline: "Tailscale is signed out",
      hint: "Open Tailscale and sign in — pairing resumes here automatically.",
    };
  }
  if (kind === "not-running") {
    return {
      headline: "Tailscale isn’t running",
      hint: "Open Tailscale and sign in — pairing resumes here automatically.",
    };
  }
  if (kind === "serve-permission") {
    return {
      headline: "Tailscale Serve needs permission",
      hint: "On Linux, run `sudo tailscale set --operator=$USER` once, then retry phone pairing.",
    };
  }
  if (kind === "serve-failed") {
    return {
      headline: "Tailscale Serve couldn’t start",
      hint: "Retry below; if it keeps failing, quit and reopen Tailscale.",
    };
  }
  return {
    headline: "Phone pairing is unavailable",
    hint: "Retry below — the technical details may help if it persists.",
  };
}

function SettingsSwitch({
  checked,
  label,
  disabled,
  onChange,
}: {
  checked: boolean;
  label: string;
  disabled?: boolean;
  onChange: () => void;
}) {
  return (
    <Switch
      checked={checked}
      aria-label={label}
      disabled={disabled}
      onCheckedChange={onChange}
    />
  );
}

function StatusChip({ tone, children }: { tone: ChipTone; children: string }) {
  return (
    <span className={`settings-phone-chip settings-phone-chip--${tone}`}>
      <i aria-hidden="true" />
      {children}
    </span>
  );
}

function SectionRule({
  children,
  aside,
  asideTone = "muted",
}: {
  children: string;
  aside?: string;
  asideTone?: ChipTone;
}) {
  return (
    <div className="settings-phone-rule">
      <h2>{children}</h2>
      <i aria-hidden="true" />
      {aside ? (
        <span className={`settings-phone-rule__aside settings-phone-rule__aside--${asideTone}`}>
          {aside}
        </span>
      ) : null}
    </div>
  );
}

function IosInstallCard() {
  const [install, setInstall] = useState<{ url: string; qrSvg: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/mobile-handoff", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "install-info" }),
      signal: controller.signal,
    })
      .then((res) => res.json())
      .then((json: { ok?: boolean; configured?: boolean; url?: string; qrSvg?: string }) => {
        if (controller.signal.aborted) return;
        if (json?.ok && json.configured && json.url && json.qrSvg) {
          setInstall({ url: json.url, qrSvg: json.qrSvg });
        }
      })
      .catch(() => {
        // Optional install metadata is absent in source builds.
      });
    return () => controller.abort();
  }, []);

  return (
    <section
      id={settingsGroupId("Get the app")}
      data-settings-group
      className="settings-phone-card settings-phone-install"
    >
      <p className="settings-phone-card__kicker">Get the app</p>
      <div className="settings-phone-install__body">
        <div className="settings-phone-install__copy">
          <h3>Build it with Xcode</h3>
          <p>
            Open <code>apps/ios/CovenCave</code> and run on your device, or install the TestFlight build.
          </p>
        </div>
        {install ? (
          <div
            className="settings-phone-install__qr"
            role="img"
            aria-label="Install code for your iPhone camera"
            dangerouslySetInnerHTML={{ __html: install.qrSvg }}
          />
        ) : null}
      </div>
      <div className="settings-phone-card__actions">
        <Button
          variant="secondary"
          size="sm"
          onClick={() =>
            openExternalUrl(
              "https://github.com/OpenCoven/coven-cave/blob/main/docs/ios-native-rebuild.md",
            )
          }
          leadingIcon="ph:file-text"
        >
          Setup guide
        </Button>
        {install ? (
          <Button
            variant="ghost"
            size="sm"
            leadingIcon="ph:arrow-square-out"
            onClick={() => openExternalUrl(install.url)}
          >
            TestFlight
          </Button>
        ) : null}
      </div>
    </section>
  );
}

function DesktopReachabilityCard() {
  const [status, setStatus] = useState<DesktopReachabilityStatus | null>(null);
  const [busyKey, setBusyKey] = useState<ReachabilitySettingKey | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const { announce } = useAnnouncer();

  useEffect(() => {
    let cancelled = false;
    const unsubscribe = subscribeDesktopReachability((next) => {
      if (cancelled) return;
      setStatus(next);
      setError(null);
    });
    setError(null);
    void readDesktopReachability()
      .catch(() => {
        if (!cancelled) setError("Couldn’t load Mac reachability settings.");
      });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [reloadKey]);

  const update = async (key: ReachabilitySettingKey, enabled: boolean) => {
    if (!status?.supported || busyKey) return;
    const config = { ...status.config, [key]: enabled };
    setBusyKey(key);
    setError(null);
    try {
      const next = key === "daemonMode" && enabled
        ? await enableDesktopBackgroundAvailability(status)
        : await writeDesktopReachability(config);
      setStatus(next);
      const labels: Record<ReachabilitySettingKey, string> = {
        preventSleep: "Stay awake while paired",
        preventSleepOnAcOnly: "Only keep awake on power",
        daemonMode: "Background availability",
      };
      announce(`${labels[key]} ${enabled ? "enabled" : "disabled"}.`, "polite");
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Couldn’t update Mac reachability.";
      setError(message);
      announce(message, "assertive");
    } finally {
      setBusyKey(null);
    }
  };

  const renderSwitch = (
    key: ReachabilitySettingKey,
    label: string,
    disabled = false,
  ) => (
    <SettingsSwitch
      checked={status?.config[key] === true}
      label={label}
      disabled={!status?.supported || busyKey !== null || disabled}
      onChange={() => void update(key, status?.config[key] !== true)}
    />
  );

  const primaryHint = status?.pairedPhoneSeen
    ? status.preventSleepActive
      ? "A paired phone is present, so macOS idle sleep is currently prevented."
      : "Prevent idle sleep whenever this Mac has a paired phone."
    : "Starts after a phone pairs. Off leaves the Mac’s normal sleep settings unchanged.";

  // Desktop reachability is a macOS-only feature: the sleep policy and the
  // LaunchAgent-backed background helper have no Windows or browser equivalent.
  // While the native status is unresolved, and once it reports an unsupported
  // platform, render nothing so Windows never sees macOS-specific reachability
  // copy (issue #5191). A failed native read keeps the retry card below — that
  // failure shape belongs to the desktop shell too.
  if (!status && !error) return null;
  if (status && !status.supported) return null;

  return (
    <section
      id={settingsGroupId("Keep this Mac reachable")}
      data-settings-group
      className="settings-phone-card settings-phone-reachability"
    >
      <p className="settings-phone-card__kicker">Keep this Mac reachable</p>
      {!status ? (
        <ErrorState
          compact
          headline="Couldn’t load reachability settings"
          subtitle={error}
          actions={
            <Button size="xs" onClick={() => setReloadKey((key) => key + 1)}>
              Retry
            </Button>
          }
        />
      ) : (
        <>
          {status.pairedPhoneSeen && (!status.config.daemonMode || !status.launchAgentInstalled) ? (
            <div className="settings-phone-reachability__warning" role="status">
              <div>
                <strong>Your paired phone disconnects when this window closes.</strong>
                <span>
                  Enable the loopback-only background helper so the iOS app can reconnect
                  without reopening Cave on this Mac.
                </span>
              </div>
              <Button
                size="xs"
                onClick={() => void update("daemonMode", true)}
                loading={busyKey === "daemonMode"}
              >
                Keep available
              </Button>
            </div>
          ) : null}
          <div className="settings-phone-reachability__primary">
            <div>
              <h3>Stay awake while paired</h3>
              <p>{primaryHint}</p>
            </div>
            {renderSwitch("preventSleep", "Stay awake while paired")}
          </div>
          <Disclosure className="settings-phone-details" summary="Availability options" preview="2 settings">
            <DisclosureSection>
              <div className="settings-phone-details__body">
                <div className="settings-phone-option-row">
                  <div>
                    <strong>Only keep awake on power</strong>
                    <span>Recommended. Battery use follows normal sleep settings.</span>
                  </div>
                  {renderSwitch(
                    "preventSleepOnAcOnly",
                    "Only keep awake on power",
                    !status.config.preventSleep,
                  )}
                </div>
                <div className="settings-phone-option-row">
                  <div>
                    <strong>Background availability</strong>
                    <span>
                      {status.backgroundAvailabilitySupported === false
                        ? "Packaged macOS builds can keep the server available after the window closes."
                        : "A macOS LaunchAgent keeps the Cave server available after this window closes."}
                    </span>
                  </div>
                  {renderSwitch(
                    "daemonMode",
                    "Background availability",
                    status.backgroundAvailabilitySupported === false,
                  )}
                </div>
                <p className="settings-phone-reachability__caveat">
                  Tailscale can’t wake a sleeping Mac. Keep it awake or use an always-on hub when the phone must stay connected.
                </p>
                {status.config.daemonMode && status.launchAgentInstalled ? (
                  <p className="settings-phone-reachability__active" role="status">
                    Background availability is installed and takes over when this window closes.
                  </p>
                ) : null}
              </div>
            </DisclosureSection>
          </Disclosure>
          {error ? (
            <p role="alert" className="settings-phone-inline-error">
              {error}
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}

function MobileWriteAccessCard() {
  const [flags, setFlags] = useState<Record<MobileWriteFlagKey, boolean> | null>(null);
  const [busyKey, setBusyKey] = useState<MobileWriteFlagKey | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { announce } = useAnnouncer();

  useEffect(() => {
    let cancelled = false;
    setError(null);
    void fetch("/api/mobile-permissions", { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json().catch(() => null);
        if (!res.ok || !body?.ok) {
          throw new Error(body?.error ?? "Couldn’t load phone write access.");
        }
        return body;
      })
      .then((body) => {
        if (cancelled) return;
        setFlags({
          grantMutations: body.grantMutations === true,
          fileWrites: body.fileWrites === true,
          canvasWrites: body.canvasWrites === true,
          commandRuns: body.commandRuns === true,
        });
      })
      .catch((cause) => {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : "Couldn’t load phone write access.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const toggle = async (key: MobileWriteFlagKey) => {
    if (!flags || busyKey) return;
    const next = !flags[key];
    setBusyKey(key);
    setError(null);
    try {
      const res = await fetch("/api/mobile-permissions", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ [key]: next }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ok) {
        const message = body?.error ?? "Couldn’t update phone write access.";
        setError(message);
        announce(message, "assertive");
        return;
      }
      setFlags({
        grantMutations: body.grantMutations === true,
        fileWrites: body.fileWrites === true,
        canvasWrites: body.canvasWrites === true,
        commandRuns: body.commandRuns === true,
      });
      const labels: Record<MobileWriteFlagKey, string> = {
        grantMutations: "Permission changes from phone",
        fileWrites: "File edits from phone",
        canvasWrites: "Canvas edits from phone",
        commandRuns: "Commands from phone",
      };
      announce(`${labels[key]} ${next ? "enabled" : "disabled"}.`, "polite");
    } catch {
      const message = "Couldn’t reach the desktop API.";
      setError(message);
      announce(message, "assertive");
    } finally {
      setBusyKey(null);
    }
  };

  const allowedCount = flags
    ? WRITE_ACCESS_ROWS.filter((row) => flags[row.key]).length
    : 0;
  const summary = error
    ? "needs attention"
    : flags
      ? `${allowedCount} of ${WRITE_ACCESS_ROWS.length} allowed`
      : "loading permissions";
  const summaryTone: ChipTone = error
    ? "warning"
    : allowedCount > 0
      ? "success"
      : "muted";

  return (
    <section
      id={settingsGroupId("Phone write access")}
      data-settings-group
      className="settings-phone-permissions"
    >
      <SectionRule aside={summary} asideTone={summaryTone}>
        Phone write access
      </SectionRule>
      <div className="settings-phone-permissions-grid">
        {WRITE_ACCESS_ROWS.map((row) => {
          const checked = flags?.[row.key] === true;
          return (
            <div className="settings-phone-permission" key={row.key}>
              <div>
                <h3>{row.label}</h3>
                <p>{row.hint}</p>
              </div>
              <SettingsSwitch
                checked={checked}
                label={row.label}
                disabled={!flags || busyKey !== null}
                onChange={() => void toggle(row.key)}
              />
            </div>
          );
        })}
      </div>
      {error ? (
        <p role="alert" className="settings-phone-inline-error settings-phone-permissions__error">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function PasskeyCard() {
  const [credentials, setCredentials] = useState<PasskeyCredentialSummary[] | null>(null);
  const [busy, setBusy] = useState<"enroll" | "prove" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [provenUntil, setProvenUntil] = useState<number | null>(null);
  const { announce } = useAnnouncer();
  const support = passkeySupport();

  const refresh = useCallback(async () => {
    setCredentials(await listPasskeys());
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const run = useCallback(
    async (kind: "enroll" | "prove", action: () => Promise<string>) => {
      setBusy(kind);
      setError(null);
      try {
        announce(await action());
      } catch (err) {
        // A cancelled Face ID prompt is not a failure worth shouting about;
        // everything else is something the operator has to see.
        if (err instanceof PasskeyError && err.kind === "cancelled") return;
        // cave-01v4u: the server now refuses enrollments whose browser did not
        // return device attestation (Chrome on macOS commonly returns "none"
        // even under "direct"). Translate the raw reason into guidance instead
        // of showing an opaque "attestation" string.
        if (err instanceof PasskeyError && err.kind === "server" && err.message === "attestation") {
          setError(
            "This browser did not return device attestation. Enroll from Safari (iOS or macOS), or from the browser built into the device itself, so the Secure Enclave can be verified.",
          );
          return;
        }
        setError(err instanceof Error ? err.message : "Passkey step failed");
      } finally {
        setBusy(null);
        void refresh();
      }
    },
    [announce, refresh],
  );

  const enroll = useCallback(
    () =>
      run("enroll", async () => {
        const created = await registerPasskey(
          typeof navigator === "undefined" ? "Device" : navigator.platform || "Device",
        );
        return `Passkey enrolled: ${created.label}`;
      }),
    [run],
  );

  const prove = useCallback(
    () =>
      run("prove", async () => {
        const { expiresAt } = await provePasskeyPresence();
        setProvenUntil(expiresAt);
        return "Biometric check verified";
      }),
    [run],
  );

  return (
    <section
      id={settingsGroupId("Passkey")}
      data-settings-group
      className="settings-phone-card settings-phone-passkeys"
    >
      <p className="settings-phone-card__kicker">Passkey</p>
      <h3>Prove it&rsquo;s you, not just your phone</h3>
      <p>
        Tailnet identity proves <em>which device</em>. A passkey adds <em>which human</em> — the key
        lives in the Secure Enclave and cannot sign without Face ID, so the server can check the
        biometric rather than take the app&rsquo;s word for it.
      </p>

      {support !== "supported" ? (
        <p className="settings-phone-passkeys__note">
          {support === "insecure-context"
            ? "Passkeys need a secure origin. Open Cave over the Tailscale HTTPS address."
            : "This browser doesn’t support passkeys."}
        </p>
      ) : (
        <>
          <ul className="settings-phone-passkeys__list">
            {credentials === null ? (
              <li className="settings-phone-passkeys__empty">Checking…</li>
            ) : credentials.length === 0 ? (
              <li className="settings-phone-passkeys__empty">No passkey enrolled on this device.</li>
            ) : (
              credentials.map((credential) => (
                <li key={credential.credentialId}>
                  <span>{credential.label}</span>
                  <small>
                    {credential.lastUsedAt
                      ? `used ${relativeTime(new Date(credential.lastUsedAt).toISOString())}`
                      : "never used"}
                  </small>
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={async () => {
                      await deletePasskey(credential.credentialId);
                      void refresh();
                    }}
                  >
                    Remove
                  </Button>
                </li>
              ))
            )}
          </ul>

          <div className="settings-phone-passkeys__actions">
            <Button size="xs" onClick={enroll} disabled={busy !== null}>
              {busy === "enroll" ? "Waiting for Face ID…" : "Add a passkey"}
            </Button>
            {credentials && credentials.length > 0 ? (
              <Button size="xs" variant="ghost" onClick={prove} disabled={busy !== null}>
                {busy === "prove" ? "Waiting for Face ID…" : "Verify now"}
              </Button>
            ) : null}
          </div>

          {provenUntil ? (
            <p className="settings-phone-passkeys__note">
              Verified until {new Date(provenUntil).toLocaleTimeString()}.
            </p>
          ) : null}
        </>
      )}

      {error ? <ErrorState compact headline="Passkey step failed" subtitle={error} /> : null}
    </section>
  );
}

export function PhoneSection({ onUseAsHub }: { onUseAsHub: (url: string) => void }) {
  const mobileModeEnabled = useSyncExternalStore(
    subscribeMobileModeEnabled,
    readMobileModeEnabled,
    readMobileModeEnabled,
  );
  // Consent is a local setup intent, not the canonical enabled preference.
  // Publishing `true` before the user chooses durable vs session-only would
  // make Workspace start the route and bypass this gate.
  const [mobileModeEnablePending, setMobileModeEnablePending] = useState(false);
  const mobileModeRequested = mobileModeEnabled || mobileModeEnablePending;
  const [pairingAvailabilityGate, setPairingAvailabilityGate] =
    useState<PairingAvailabilityGate>("checking");
  const [pairingReachability, setPairingReachability] =
    useState<DesktopReachabilityStatus | null>(null);
  const [pairingSessionOnly, setPairingSessionOnly] = useState(false);
  const [pairingAvailabilityError, setPairingAvailabilityError] =
    useState<string | null>(null);
  const [handoff, setHandoff] = useState<MobileHandoffCardState | null>(null);
  const [steps, setSteps] = useState<PairingStep[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<"link" | "app" | "host" | null>(null);
  const initialReconcileDoneRef = useRef(false);
  const pairingSessionOnlyRef = useRef(false);
  const copyResetRef = useRef<number | null>(null);
  const { announce } = useAnnouncer();

  const reconcileMobileMode = useCallback(
    async (
      enabled: boolean,
      options?: { busy?: boolean; force?: boolean },
    ): Promise<MobileModeResponse> => {
      if (options?.busy) setBusy(true);
      setError(null);
      if (!enabled) {
        setHandoff(null);
        setSteps(null);
      }
      try {
        const result = await reconcileMobileModeRequest(enabled, {
          force: options?.force,
        });
        setSteps(enabled && Array.isArray(result.steps) ? result.steps : null);
        if (!result.ok) {
          setHandoff(null);
          setError(result.stderr || result.error || "Mobile mode unavailable.");
          return result;
        }
        setHandoff(
          enabled
            ? {
                nativeHost: result.nativeHost ?? null,
                inviteUrl: result.inviteUrl ?? null,
                appInviteUrl: result.appInviteUrl ?? null,
                qrSvg: result.qrSvg ?? null,
                lastSeenAt: result.lastSeenAt ?? null,
                pairingMode: result.pairingMode,
              }
            : null,
        );
        return result;
      } catch (cause) {
        setHandoff(null);
        const message = cause instanceof Error ? cause.message : "Mobile mode unavailable.";
        setError(message);
        return {
          ok: false,
          status: 0,
          error: message,
          retryBlocked: false,
        };
      } finally {
        if (options?.busy) setBusy(false);
      }
    },
    [],
  );

  // Settings has its own pairing surface, so it must resolve the same durable
  // availability choice as the top-bar modal before it can request or display
  // a QR. Plain web/development shells remain explicitly session-only.
  useEffect(() => {
    let cancelled = false;
    let receivedStatus = false;
    const applyReachability = (status: DesktopReachabilityStatus) => {
      if (cancelled) return;
      receivedStatus = true;
      setPairingReachability(status);
      setPairingAvailabilityError(null);
      const readiness = backgroundAvailabilityReadiness(status);
      if (readiness === "needs-consent") {
        // An unrelated sleep-policy write must not revoke an explicit
        // session-only choice. A real background disable still reopens the
        // gate because durable mode keeps this ref false.
        if (!pairingSessionOnlyRef.current) {
          setPairingAvailabilityGate("needs-consent");
        }
        return;
      }
      const sessionOnly = readiness === "not-applicable";
      pairingSessionOnlyRef.current = sessionOnly;
      setPairingSessionOnly(sessionOnly);
      setPairingAvailabilityGate("ready");
    };
    const unsubscribe = subscribeDesktopReachability(applyReachability);
    void readDesktopReachability()
      .catch((cause) => {
        if (cancelled) return;
        if (!receivedStatus) setPairingAvailabilityGate("needs-consent");
        setPairingAvailabilityError(
          cause instanceof Error
            ? cause.message
            : "Couldn’t check background availability.",
        );
      });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const onMobileModeChange = useCallback(
    async (enabled: boolean) => {
      if (enabled && pairingAvailabilityGate !== "ready") {
        setMobileModeEnablePending(true);
        announce("Choose how Cave stays available before showing a pairing code.", "polite");
        return;
      }
      setMobileModeEnablePending(false);
      writeMobileModeEnabled(enabled);
      const result = await reconcileMobileMode(enabled, { busy: true, force: true });
      announce(
        enabled
          ? result.ok
            ? "Mobile mode on."
            : "Mobile mode on; pairing needs attention."
          : "Mobile mode off.",
        result.ok ? "polite" : "assertive",
      );
    },
    [pairingAvailabilityGate, reconcileMobileMode],
  );

  useEffect(() => {
    if (!mobileModeEnablePending || pairingAvailabilityGate !== "ready" || mobileModeEnabled) return;
    void onMobileModeChange(true);
  }, [
    mobileModeEnablePending,
    mobileModeEnabled,
    onMobileModeChange,
    pairingAvailabilityGate,
  ]);

  const enablePairingAvailability = async () => {
    if (!pairingReachability || busy) return;
    setBusy(true);
    setPairingAvailabilityError(null);
    try {
      const next = await enableDesktopBackgroundAvailability(pairingReachability);
      setPairingReachability(next);
      pairingSessionOnlyRef.current = false;
      setPairingSessionOnly(false);
      setPairingAvailabilityGate("ready");
      setMobileModeEnablePending(false);
      writeMobileModeEnabled(true);
      const result = await reconcileMobileMode(true, { force: true });
      announce(
        result.ok
          ? "Background availability enabled. Pairing code ready."
          : "Background availability enabled; pairing still needs attention.",
        result.ok ? "polite" : "assertive",
      );
    } catch (cause) {
      const message = cause instanceof Error
        ? cause.message
        : "Couldn’t enable background availability.";
      setPairingAvailabilityError(message);
      announce(message, "assertive");
    } finally {
      setBusy(false);
    }
  };

  const continuePairingForSession = async () => {
    if (busy) return;
    pairingSessionOnlyRef.current = true;
    setPairingSessionOnly(true);
    setPairingAvailabilityGate("ready");
    setPairingAvailabilityError(null);
    setMobileModeEnablePending(false);
    writeMobileModeEnabled(true);
    const result = await reconcileMobileMode(true, { busy: true, force: true });
    announce(
      result.ok ? "Session-only pairing code ready." : "Pairing still needs attention.",
      result.ok ? "polite" : "assertive",
    );
  };

  useEffect(() => {
    if (initialReconcileDoneRef.current) return;
    if (!mobileModeEnabled) {
      initialReconcileDoneRef.current = true;
      return;
    }
    if (pairingAvailabilityGate !== "ready") return;
    initialReconcileDoneRef.current = true;
    void reconcileMobileMode(mobileModeEnabled);
  }, [mobileModeEnabled, pairingAvailabilityGate, reconcileMobileMode]);

  useEffect(
    () => () => {
      if (copyResetRef.current !== null) {
        window.clearTimeout(copyResetRef.current);
      }
    },
    [],
  );

  usePausablePoll(() => void reconcileMobileMode(true), 60_000, {
    enabled: mobileModeEnabled && pairingAvailabilityGate === "ready",
  });

  const copy = (kind: "link" | "app" | "host", value: string) => {
    void copyText(value).then((ok) => {
      if (!ok) {
        announce("Couldn’t copy the phone pairing value.", "assertive");
        return;
      }
      setCopied(kind);
      announce(
        kind === "host"
          ? "Desktop address copied."
          : kind === "app"
            ? "App pairing link copied."
            : "Pairing link copied.",
        "polite",
      );
      if (copyResetRef.current !== null) {
        window.clearTimeout(copyResetRef.current);
      }
      copyResetRef.current = window.setTimeout(() => {
        setCopied((current) => (current === kind ? null : current));
        copyResetRef.current = null;
      }, 1500);
    });
  };

  const friendly = error ? classifyTailscaleFailure(error) : null;
  const pairingAvailabilityPending =
    mobileModeRequested && pairingAvailabilityGate !== "ready";
  const pairingReady = mobileModeEnabled
    && pairingAvailabilityGate === "ready"
    && !friendly
    && Boolean(handoff?.qrSvg);
  const paired = mobileModeEnabled && Boolean(handoff?.lastSeenAt);
  const statusLine = busy
    ? "Updating…"
    : !mobileModeRequested
      ? "Turn on to let a phone pair over the tailnet."
      : pairingAvailabilityGate === "checking"
        ? "Checking background availability…"
        : pairingAvailabilityGate === "needs-consent"
          ? "Choose background or session-only availability before pairing."
      : friendly
        ? friendly.headline
        : pairingReady
          ? "Ready — scan the code with your iPhone camera."
          : "Starting the tailnet route…";
  const pairState = !mobileModeRequested
    ? "not accepting scans"
    : pairingAvailabilityGate === "checking"
      ? "checking availability"
      : pairingAvailabilityGate === "needs-consent"
        ? "availability choice needed"
    : friendly
      ? "needs attention"
      : paired && handoff?.lastSeenAt
        ? `paired · last seen ${relativeTime(new Date(handoff.lastSeenAt).toISOString())}`
        : pairingReady
          ? "ready to scan"
          : "checking route";
  const pairTone: ChipTone = pairingAvailabilityGate === "needs-consent" || friendly
    ? "warning"
    : pairingReady
      ? "success"
      : "muted";
  const displaySteps =
    steps ?? (mobileModeRequested ? CHECKING_PAIRING_STEPS : PAUSED_PAIRING_STEPS);

  return (
    <section className="settings-phone" aria-labelledby="settings-phone-title">
      <header className="settings-phone-hero">
        <span className="settings-phone-hero__mark" aria-hidden="true">
          <Icon name="ph:device-mobile" width={18} />
        </span>
        <div className="settings-phone-hero__identity">
          <p className="settings-phone-hero__kicker">Settings · Phone</p>
          <h1 id="settings-phone-title">Phone</h1>
          <p className="settings-phone-hero__description">
            Native iOS handoff over your Tailscale network — no password, no cloud relay.
          </p>
        </div>
        <div className="settings-phone-hero__chips">
          <StatusChip tone={mobileModeEnabled ? "success" : "muted"}>
            {mobileModeEnabled ? "mobile mode on" : "mobile mode off"}
          </StatusChip>
          <StatusChip tone={pairTone}>
            {pairingAvailabilityPending
              ? "availability choice needed"
              : friendly
              ? "pairing needs attention"
              : pairingReady
                ? "pairing ready"
                : mobileModeEnabled
                  ? "pairing starting"
                  : "pairing paused"}
          </StatusChip>
          <StatusChip tone={paired ? "success" : "muted"}>
            {paired ? "phone paired" : "waiting for phone"}
          </StatusChip>
        </div>
      </header>

      <div className="settings-phone-mode">
        <div className="settings-phone-mode__status">
          <h2>Mobile mode</h2>
          <p>
            <span
              className={`settings-phone-live-dot settings-phone-live-dot--${pairTone}`}
              aria-hidden="true"
            />
            {statusLine}
          </p>
        </div>
        <div className="settings-phone-mode__pairing">
          <span>{pairState}</span>
          <small>
            {mobileModeEnabled
              ? pairingSessionOnly
                ? "Session-only pairing ends when Cave closes."
                : "The pairing path refreshes automatically."
              : "Pairing stays private until mobile mode is on."}
          </small>
        </div>
        <div className="settings-phone-mode__actions">
          {handoff?.inviteUrl ? (
            <Button
              size="xs"
              variant="secondary"
              leadingIcon={copied === "link" ? "ph:check" : "ph:copy"}
              onClick={() => copy("link", handoff.inviteUrl ?? "")}
            >
              {copied === "link" ? "Copied" : "Copy link"}
            </Button>
          ) : null}
          {handoff?.appInviteUrl ? (
            <Button
              size="xs"
              variant="ghost"
              leadingIcon={copied === "app" ? "ph:check" : "ph:copy"}
              onClick={() => copy("app", handoff.appInviteUrl ?? "")}
            >
              {copied === "app" ? "Copied" : "Copy app link"}
            </Button>
          ) : null}
          <SettingsSwitch
            checked={mobileModeRequested}
            label="Mobile mode"
            disabled={busy || pairingAvailabilityGate === "checking"}
            onChange={() => void onMobileModeChange(!mobileModeRequested)}
          />
        </div>
      </div>

      <div className="settings-phone-control-grid">
        <section
          id={settingsGroupId("Pair")}
          data-settings-group
          className="settings-phone-pair"
        >
          <SectionRule aside={pairState} asideTone={pairTone}>
            Pair
          </SectionRule>
          <div className="settings-phone-pair-sheet">
            <div className="settings-phone-qr-column">
              <div
                className={`settings-phone-qr${pairingReady ? "" : " settings-phone-qr--inactive"}`}
              >
                {pairingReady && handoff?.qrSvg ? (
                  <div
                    className="settings-phone-qr__svg"
                    role="img"
                    aria-label="Pairing code for your iPhone camera"
                    dangerouslySetInnerHTML={{ __html: handoff.qrSvg }}
                  />
                ) : (
                  <div
                    className="settings-phone-qr__placeholder"
                    role="status"
                    aria-busy={mobileModeEnabled && !friendly ? true : undefined}
                  >
                    <Icon
                      name={friendly ? "ph:warning" : "ph:device-mobile"}
                      width={20}
                      aria-hidden
                    />
                    <span>
                      {!mobileModeRequested
                        ? "Mobile mode is off"
                        : pairingAvailabilityGate === "checking"
                          ? "Checking availability…"
                          : pairingAvailabilityGate === "needs-consent"
                            ? "Choose availability below"
                        : friendly
                          ? "Pairing needs attention"
                          : "Preparing pairing code…"}
                    </span>
                  </div>
                )}
              </div>
              <p>
                {handoff?.pairingMode === "device-approval"
                  ? "Scan to request access, then compare the request code and allow this device below."
                  : pairingSessionOnly
                  ? "Scan with your iPhone camera. This connection ends when Cave closes."
                  : "Scan with your iPhone camera — Cave opens already paired."}
              </p>
              <Button
                size="xs"
                variant="secondary"
                leadingIcon="ph:arrows-clockwise"
                disabled={
                  !mobileModeEnabled
                  || busy
                  || pairingAvailabilityGate !== "ready"
                }
                onClick={() =>
                  void reconcileMobileMode(true, { busy: true, force: true })
                }
              >
                New code
              </Button>
            </div>

            <div className="settings-phone-pair__details">
              {mobileModeRequested && pairingAvailabilityGate === "needs-consent" ? (
                <div className="settings-phone-pair__warning" role="status">
                  <strong>Keep Cave available after this window closes?</strong>
                  <p>
                    Remote reconnect needs a per-user background helper. It stays
                    loopback-only, still requires Tailscale and your paired token, and
                    does not prevent Mac sleep.
                  </p>
                  <div className="settings-phone-pair__availability-actions">
                    <Button
                      size="xs"
                      onClick={() => void enablePairingAvailability()}
                      loading={busy}
                      disabled={!pairingReachability}
                    >
                      Enable &amp; show pairing code
                    </Button>
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => void continuePairingForSession()}
                      disabled={busy}
                    >
                      Pair for this session
                    </Button>
                  </div>
                  <p>
                    To stay reachable while idle, separately enable “Stay awake while
                    paired” below. Battery sleep remains unchanged by default.
                  </p>
                  {pairingAvailabilityError ? (
                    <p className="settings-phone-inline-error" role="alert">
                      {pairingAvailabilityError}
                    </p>
                  ) : null}
                </div>
              ) : null}
              <PairingStepsList
                steps={displaySteps}
                showAllDetails
                className="settings-phone-checklist"
              >
                {steps?.some((step) => step.state === "fail") ? (
                  <li className="settings-phone-checklist__retry">
                    <TailscaleRecoveryActions
                      failure={error}
                      steps={steps}
                      busy={busy}
                      attempt={() =>
                        reconcileMobileMode(true, {
                          busy: true,
                          force: true,
                        })
                      }
                    />
                  </li>
                ) : null}
              </PairingStepsList>

              {mobileModeEnabled && friendly && error && !steps ? (
                <div className="settings-phone-pair__warning" role="status">
                  <strong>{friendly.headline}</strong>
                  <p>{friendly.hint}</p>
                  <TailscaleRecoveryActions
                    failure={error}
                    busy={busy}
                    attempt={() =>
                      reconcileMobileMode(true, { busy: true, force: true })
                    }
                  />
                </div>
              ) : null}

              <Disclosure className="settings-phone-details settings-phone-manual" summary="Manual setup" preview={handoff?.nativeHost ? "if the camera won’t cooperate" : "available after the route starts"}>
                <DisclosureSection>
                  <div className="settings-phone-details__body">
                    {handoff?.nativeHost ? (
                      <div className="settings-phone-manual__address">
                        <span>Desktop address</span>
                        <code>{handoff.nativeHost}</code>
                        <Button
                          size="xs"
                          variant="ghost"
                          leadingIcon={copied === "host" ? "ph:check" : "ph:copy"}
                          onClick={() => copy("host", handoff.nativeHost ?? "")}
                        >
                          {copied === "host" ? "Copied" : "Copy"}
                        </Button>
                      </div>
                    ) : (
                      <p className="settings-phone-details__empty">
                        Turn on mobile mode and wait for the tailnet route.
                      </p>
                    )}
                    <p>
                      Sign your iPhone and this computer into the same Tailscale network, then enter the desktop address on the app’s connect screen.
                    </p>
                    {handoff?.nativeHost ? (
                      <Button
                        size="xs"
                        variant="secondary"
                        leadingIcon="ph:desktop"
                        onClick={() =>
                          onUseAsHub(suggestedHubEndpoint(handoff.nativeHost ?? ""))
                        }
                      >
                        Use this device as hub
                      </Button>
                    ) : null}
                  </div>
                </DisclosureSection>
              </Disclosure>

              {error ? (
                <Disclosure className="settings-phone-technical" summary="Technical details" preview="Connection error">
                  <DisclosureSection>
                    <code>{error}</code>
                  </DisclosureSection>
                </Disclosure>
              ) : null}
            </div>
          </div>
        </section>

        <div className="settings-phone-side-stack">
          <IosInstallCard />
          <DesktopReachabilityCard />
          <section
            id={settingsGroupId("Why there’s no password")}
            data-settings-group
            className="settings-phone-card settings-phone-security"
          >
            <span className="settings-phone-security__mark" aria-hidden="true">
              <Icon name="ph:lock-simple-bold" width={14} />
            </span>
            <div>
              <h3>Why there’s no password</h3>
              <p>
                Tailscale keeps the connection private. With device approval enabled,
                an allowed device also holds its own credential, stored by the browser
                or in the app’s Keychain. Tailnet membership alone never grants access.
              </p>
            </div>
          </section>
          <PasskeyCard />
        </div>
      </div>

      <SettingsDeviceAccess onPolicyChange={() => {
        if (mobileModeEnabled) void reconcileMobileMode(true, { force: true });
      }} />
      <MobileWriteAccessCard />
    </section>
  );
}
