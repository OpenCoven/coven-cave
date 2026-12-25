/**
 * Harness/runtime failure detection — turns the daemon's raw error prose into
 * a structured, actionable shape so error surfaces can render inline fixes
 * instead of a dead-end message.
 *
 * The canonical example (from `coven`):
 *
 *   unsupported harness `copilot`. Configured harnesses: codex, claude.
 *   To use Hermes, run `coven adapter install hermes`, then
 *   `coven adapter doctor hermes`. For other external harnesses, create a
 *   trusted adapter manifest under COVEN_HOME/adapters or set
 *   COVEN_HARNESS_ADAPTER_MANIFEST / COVEN_HARNESS_ADAPTER_DIRS before
 *   starting Coven.
 *
 * Pure and React-free so every surface (chat strip, group chat, board) and the
 * unit test can share it.
 */

import {
  COMPATIBILITY_ADAPTERS,
  canonicalHarnessId,
  isTrustedChatHarness,
} from "./harness-adapters.ts";

export type HarnessFailure = {
  /** Canonical id of the harness that failed, when identifiable. */
  harness: string | null;
  /** Display label for the failed harness (adapter catalog, else raw id). */
  harnessLabel: string | null;
  /** Canonical ids parsed from a "Configured harnesses: …" list (failed one excluded). */
  configured: string[];
  /** Shell commands the error quotes as the fix (e.g. `coven adapter install hermes`). */
  commands: string[];
};

export type HarnessSwitchTarget = { id: string; label: string };

function adapterLabel(id: string): string {
  return COMPATIBILITY_ADAPTERS.find((adapter) => adapter.id === id)?.label ?? id;
}

// "unsupported harness `copilot`" / "unknown harness copilot" /
// "unrecognized harness 'copilot'"
const FAILED_HARNESS_RE =
  /\b(?:unsupported|unknown|unrecognized|invalid)\s+harness\s+[`'"]?([\w.-]+)[`'"]?/i;
// "harness `copilot` is not configured" / "harness copilot not installed/available/found/supported"
const HARNESS_NOT_RE =
  /\bharness\s+[`'"]?([\w.-]+)[`'"]?\s+(?:is\s+)?not\s+(?:configured|installed|available|supported|found)\b/i;
// "Configured harnesses: codex, claude." — capture up to the sentence end.
const CONFIGURED_RE = /\bconfigured\s+harnesses?\s*:\s*([^.\n]+)/i;
// Backtick-quoted fix commands: only trust the coven adapter verbs.
const COMMAND_RE = /`(coven\s+adapter\s+[^`]+)`/gi;
// Missing runtime binary: "spawn claude ENOENT" / "claude: command not found" /
// "command not found: claude" — only meaningful when the binary maps to a
// known adapter.
const SPAWN_ENOENT_RE = /\bspawn\s+([\w.-]+)\s+ENOENT\b/i;
const NOT_FOUND_A_RE = /(?:^|[\s"'`])([\w.-]+):\s*command not found\b/im;
const NOT_FOUND_B_RE = /\bcommand not found[:\s]+[`'"]?([\w.-]+)[`'"]?/i;

function knownAdapterId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const canonical = canonicalHarnessId(raw);
  return COMPATIBILITY_ADAPTERS.some((adapter) => adapter.id === canonical)
    ? canonical
    : null;
}

/** Prefer the server's actual run over a resumed session or edited familiar. */
export function authRecoveryHarness(
  failedHarness: string | null | undefined,
  sessionHarness: string | null | undefined,
  familiarHarness: string | null | undefined,
): string | null {
  return knownAdapterId(failedHarness) ?? knownAdapterId(sessionHarness) ?? knownAdapterId(familiarHarness);
}

/**
 * Parse a harness/runtime failure out of error text. Returns null when the
 * text doesn't look like a harness problem (so surfaces render nothing extra).
 */
export function parseHarnessFailure(
  text: string | null | undefined,
): HarnessFailure | null {
  if (!text || typeof text !== "string") return null;

  let harness: string | null = null;
  let matched = false;

  const failed = FAILED_HARNESS_RE.exec(text) ?? HARNESS_NOT_RE.exec(text);
  if (failed) {
    matched = true;
    harness = canonicalHarnessId(failed[1]);
  }

  // A missing adapter binary is a runtime failure even without the word
  // "harness" — but only when the binary is a known adapter's (a random
  // tool's ENOENT is not a harness problem).
  if (!matched) {
    const candidates = [
      SPAWN_ENOENT_RE.exec(text)?.[1],
      NOT_FOUND_A_RE.exec(text)?.[1],
      NOT_FOUND_B_RE.exec(text)?.[1],
    ];
    for (const binary of candidates) {
      const known = knownAdapterId(binary);
      if (known) {
        matched = true;
        harness = known;
        break;
      }
    }
  }

  const configuredMatch = CONFIGURED_RE.exec(text);
  const configured = configuredMatch
    ? [
        ...new Set(
          configuredMatch[1]
            .split(/[,;/]|\band\b/i)
            .map((token) => token.trim().replace(/^[`'"]|[`'"]$/g, ""))
            .filter(Boolean)
            .map((token) => canonicalHarnessId(token))
            .filter(
              (id) => id !== harness && isTrustedChatHarness(id),
            ),
        ),
      ]
    : [];
  if (configured.length > 0) matched = true;

  const commands: string[] = [];
  for (const match of text.matchAll(COMMAND_RE)) {
    const command = match[1].replace(/\s+/g, " ").trim();
    if (!commands.includes(command)) commands.push(command);
  }
  if (commands.length > 0 && (harness || configured.length > 0)) matched = true;

  if (!matched || (harness === null && configured.length === 0)) return null;

  return {
    harness,
    harnessLabel: harness ? adapterLabel(harness) : null,
    configured,
    commands: harness || configured.length > 0 ? commands : [],
  };
}

// ── Runtime auth failures ─────────────────────────────────────────────────────
// The onboarding wizard greens a runtime the moment its binary installs — it
// never verifies login — so an unauthenticated runtime fails at the user's
// FIRST MESSAGE with raw stderr (cave-f6ol). Recognize the common sign-in
// failure shapes and hand surfaces a copyable login command. Patterns are
// deliberately conservative: a bare "unauthorized" is NOT matched (the app's
// own access-gate 401s use that word and are not a runtime-login problem).

export type HarnessAuthFailure = {
  /** Canonical id of the runtime needing login, when the caller knows it. */
  harness: string | null;
  harnessLabel: string | null;
  /** Copyable terminal command that starts the sign-in flow, when known. */
  loginCommand: string | null;
  /** API-key failures need the familiar's scoped Vault, not a CLI login. */
  kind: "login" | "configuration";
};

const LOGIN_FAILURE_PATTERNS: RegExp[] = [
  /\bnot (?:signed|logged) in\b/i,
  // The Antigravity CLI's sign-in check (#6857): "Antigravity CLI is signed out."
  /\bis signed out\b/i,
  /\bplease (?:run )?[`'"]?\/?login\b/i,
  /\brun [`'"]?(?:codex login|claude \/login|copilot \/login|gh auth login|opencode auth login)[`'"]?/i,
  /\bauthentication (?:error|failed|required)\b/i,
  /\bauthentication[_-]error\b/i,
  /\bcredentials? (?:missing|not found|expired|invalid|required)\b/i,
  // Claude Code OAuth 401s (#5969): "Failed to authenticate. API Error: 401
  // OAuth access token is invalid." / "OAuth token has expired" / "OAuth token
  // revoked" / "Invalid authentication credentials". The 401 itself is never
  // matched on its own — Cave's access gate emits bare 401s too — and
  // "failed to authenticate" only counts in Claude Code's "API Error: 401"
  // shape: the Coven daemon uses the bare phrase for its own socket and
  // health handshakes, which no runtime sign-in can repair.
  /\bfailed to authenticate[.:]?\s+api error:?\s*401\b/i,
  /\boauth (?:access )?token (?:is |has |was )?(?:invalid|expired|revoked|missing)\b/i,
  /\binvalid authentication (?:credentials?|token)\b/i,
];
const CONFIGURATION_FAILURE_PATTERNS: RegExp[] = [
  /\b(?:invalid|incorrect)[ _](?:x[-_])?api[-_ ]key\b/i,
  /\b(?:x[-_])?api[-_ ]key (?:not set|missing|not found|expired|invalid|required)\b/i,
];

/** Start each runtime's interactive sign-in from a shell. Copilot accepts
 * /login inside its TUI, after the CLI has started. The
 * Antigravity CLI prints a sign-in address when it is signed out, then reads
 * the authorization code from the terminal. */
const LOGIN_COMMANDS: Record<string, string> = {
  agy: "agy",
  claude: "claude auth login",
  codex: "codex login",
  copilot: "copilot",
  grok: "grok login",
  hermes: "hermes setup",
  opencode: "opencode auth login",
};

/**
 * Detect a runtime sign-in failure in error text. `harnessId` is the runtime
 * the failing send used (the stderr rarely names it) — pass it when known so
 * the fix can name the runtime and its exact login command.
 */
export function parseHarnessAuthFailure(
  text: string | null | undefined,
  harnessId?: string | null,
): HarnessAuthFailure | null {
  if (!text || typeof text !== "string") return null;
  // A key-specific verdict wins even when the same diagnostic also suggests
  // /login: a generic PTY cannot repair a familiar-scoped Vault credential.
  const kind = CONFIGURATION_FAILURE_PATTERNS.some((re) => re.test(text))
    ? "configuration"
    : LOGIN_FAILURE_PATTERNS.some((re) => re.test(text)) ? "login" : null;
  if (!kind) return null;
  const harness = knownAdapterId(harnessId);
  return {
    harness,
    harnessLabel: harness ? adapterLabel(harness) : null,
    loginCommand: kind === "login" && harness ? LOGIN_COMMANDS[harness] ?? null : null,
    kind,
  };
}

/** Runtimes whose sign-in Cave can run in its own window. */
const SIGN_IN_WINDOW_HARNESSES = new Set(["agy", "claude", "codex", "copilot", "grok", "opencode"]);

/** Whether Cave can run this sign-in in its own window. */
export function opensSignInWindow(failure: HarnessAuthFailure): boolean {
  return Boolean(failure.kind === "login" && failure.loginCommand && failure.harness && SIGN_IN_WINDOW_HARNESSES.has(failure.harness));
}

/** The sign-in window's input for a runtime, or null when Cave has none. */
export function runtimeSignIn(harnessId: string | null | undefined): HarnessAuthFailure | null {
  const failure = parseHarnessAuthFailure("authentication required", harnessId);
  return failure && opensSignInWindow(failure) ? failure : null;
}

// Whole-text matches only, so a reply that mentions signing in stays a reply.
const SAVED_SIGN_IN_NOTICES: RegExp[] = [
  // Claude Code's own line, saved as a reply before #7201:
  // "Not logged in · Please run /login"
  /^[^\n]{1,300} · Please run \/login\.?$/i,
  // What Cave saves for the same failure since.
  /^[^\n]{2,40} needs sign-in\. Connect it, then retry\.$/,
];

/** A failed, saved reply that only says the runtime was signed out (#7201). */
export function savedSignInNotice(
  text: string | null | undefined,
  harnessId: string | null | undefined,
): HarnessAuthFailure | null {
  const notice = text?.trim();
  return notice && SAVED_SIGN_IN_NOTICES.some((re) => re.test(notice)) ? runtimeSignIn(harnessId) : null;
}

// ── Runtime usage limits (#5938) ──────────────────────────────────────────────
// A harness that runs out of plan quota reports it as ordinary assistant text
// (Claude Code: an `assistant` envelope with model `<synthetic>`, then a
// `result` with is_error) or as a relayed failure reason. Neither reaches the
// auth classifier, so Chat offered a plain Retry that re-sent the exhausted
// model. Recognize the quota and rate-limit shapes so the strip can offer a
// one-turn model switch instead. Verdict only: the provider text never leaves
// this function.

export type HarnessUsageLimit = {
  /** Canonical id of the limited runtime, when the caller knows it. */
  harness: string | null;
  /** Display label for the runtime, or a neutral fallback. */
  harnessLabel: string;
  /** `quota`: the plan allowance is spent until it resets. `rate`: transient
   *  request throttling, where a plain retry is still the right action. */
  kind: "quota" | "rate";
};

// Each pattern is bounded to one line (no `.*`, no `[\s\S]`) so a long
// transcript cannot make a match span unrelated sentences.
const USAGE_QUOTA_PATTERNS: RegExp[] = [
  // "You've reached your Fable limit." / "You've hit your usage limit."
  /\byou(?:'|’)?ve (?:reached|hit) your(?: [\w-]+){0,3} limit\b/i,
  /\busage limit (?:reached|exceeded)\b/i,
  /\busage_limit_reached\b/i,
  /\binsufficient_quota\b/i,
  /\bexceeded your current quota\b/i,
];
const USAGE_RATE_PATTERNS: RegExp[] = [
  /\b429\b[^\n]{0,80}\b(?:too many requests|rate[ _-]?limit)/i,
  /\b(?:too many requests|rate[ _-]?limit)[^\n]{0,80}\b429\b/i,
  /\brate_limit_exceeded\b/i,
  /\brate[- ]limit(?:ed|s)?\b/i,
];

/**
 * Detect a runtime usage limit in error or assistant text. `harnessId` is the
 * runtime the failing send used; pass it so the fix can name the runtime.
 * Quota wins over rate when both match. Returns null for every other kind of
 * limit ("Attachment limit reached", "context window limit", ordinary prose).
 */
export function parseHarnessUsageLimit(
  text: unknown,
  harnessId?: string | null,
): HarnessUsageLimit | null {
  if (!text || typeof text !== "string") return null;
  const kind = USAGE_QUOTA_PATTERNS.some((re) => re.test(text))
    ? "quota"
    : USAGE_RATE_PATTERNS.some((re) => re.test(text)) ? "rate" : null;
  if (!kind) return null;
  const harness = knownAdapterId(harnessId);
  return {
    harness,
    harnessLabel: harness ? adapterLabel(harness) : "The runtime",
    kind,
  };
}

/**
 * The harnesses a fix UI should offer to switch to: the configured list when
 * the error names one, otherwise every other chat-supported adapter. Capped so
 * the button row never crowds the surface.
 */
export function harnessSwitchTargets(
  failure: HarnessFailure,
  limit = 3,
): HarnessSwitchTarget[] {
  const ids =
    failure.configured.length > 0
      ? failure.configured
      : COMPATIBILITY_ADAPTERS.filter(
          (adapter) => adapter.chatSupported && adapter.id !== failure.harness,
        ).map((adapter) => adapter.id);
  return ids.slice(0, limit).map((id) => ({ id, label: adapterLabel(id) }));
}

/** One copy-pasteable fix command line (install + doctor chained). */
export function harnessFixCommand(failure: HarnessFailure): string | null {
  if (failure.commands.length === 0) return null;
  return failure.commands.join(" && ");
}
