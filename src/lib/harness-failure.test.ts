// @ts-nocheck
import assert from "node:assert/strict";
import {
  authRecoveryHarness,
  harnessFixCommand,
  harnessSwitchTargets,
  parseHarnessAuthFailure,
  parseHarnessFailure,
  parseHarnessUsageLimit,
  runtimeSignIn,
  savedSignInNotice,
} from "./harness-failure.ts";

assert.equal(authRecoveryHarness("codex", "copilot", "claude"), "codex", "the failed run wins over a changed familiar default");
assert.equal(authRecoveryHarness(null, "copilot", "claude"), "copilot", "a resumed session wins when older events lack a harness");
assert.equal(authRecoveryHarness("untrusted", "codex", "claude"), "codex", "unknown event ids cannot become shell commands");

// ── The canonical daemon message ─────────────────────────────────────────────
{
  const text =
    "unsupported harness `copilot`. Configured harnesses: codex, claude. " +
    "To use Hermes, run `coven adapter install hermes`, then `coven adapter doctor hermes`. " +
    "For other external harnesses, create a trusted adapter manifest under COVEN_HOME/adapters " +
    "or set COVEN_HARNESS_ADAPTER_MANIFEST / COVEN_HARNESS_ADAPTER_DIRS before starting Coven.";
  const failure = parseHarnessFailure(text);
  assert.ok(failure, "the canonical unsupported-harness message must be detected");
  assert.equal(failure.harness, "copilot");
  assert.equal(failure.harnessLabel, "Copilot");
  assert.deepEqual(failure.configured, ["codex", "claude"], "configured list parsed and canonicalized");
  assert.deepEqual(
    failure.commands,
    ["coven adapter install hermes", "coven adapter doctor hermes"],
    "quoted coven adapter commands captured in order",
  );
  assert.equal(
    harnessFixCommand(failure),
    "coven adapter install hermes && coven adapter doctor hermes",
    "fix command chains install + doctor",
  );
  const targets = harnessSwitchTargets(failure);
  assert.deepEqual(
    targets,
    [
      { id: "codex", label: "Codex" },
      { id: "claude", label: "Claude Code" },
    ],
    "switch targets are the configured harnesses with catalog labels",
  );
}

// ── The board route's wrapped variant still parses (embedded daemon detail) ──
{
  const failure = parseHarnessFailure(
    "This familiar uses the 'copilot' harness, which the daemon doesn't start as a task session. " +
      "Reassign the card to a familiar with a daemon-supported harness, or use the regular Chat " +
      "surface (daemon detail: unsupported harness `copilot`. Configured harnesses: codex, claude.).",
  );
  assert.ok(failure);
  assert.equal(failure.harness, "copilot");
  assert.deepEqual(failure.configured, ["codex", "claude"]);
}

// ── Alias + "not configured" phrasing canonicalize ───────────────────────────
{
  const failure = parseHarnessFailure("harness `claude-code` is not configured on this daemon");
  assert.ok(failure);
  assert.equal(failure.harness, "claude", "aliases map to canonical adapter ids");
  assert.deepEqual(failure.configured, []);
  const targets = harnessSwitchTargets(failure);
  assert.ok(targets.length > 0, "without a configured list, other chat adapters are offered");
  assert.ok(!targets.some((t) => t.id === "claude"), "the failed harness is never offered");
  assert.ok(targets.length <= 3, "switch targets are capped");
}

// ── Missing adapter binary reads as a runtime failure ────────────────────────
{
  const failure = parseHarnessFailure("Error: spawn codex ENOENT");
  assert.ok(failure, "a known adapter binary ENOENT is a harness failure");
  assert.equal(failure.harness, "codex");
  assert.ok(parseHarnessFailure("/bin/sh: hermes: command not found"));
  assert.equal(parseHarnessFailure("zsh: command not found: claude")?.harness, "claude");
}

// ── Non-harness errors stay null (no false positives) ────────────────────────
{
  assert.equal(parseHarnessFailure(null), null);
  assert.equal(parseHarnessFailure(""), null);
  assert.equal(parseHarnessFailure("project access denied for /tmp/foo"), null);
  assert.equal(
    parseHarnessFailure("Error: spawn ffmpeg ENOENT"),
    null,
    "an unknown binary's ENOENT is not a harness failure",
  );
  assert.equal(
    parseHarnessFailure("bash: rg: command not found"),
    null,
    "a random missing tool is not a harness failure",
  );
  assert.equal(
    parseHarnessFailure("run `coven adapter install hermes` for docs"),
    null,
    "a quoted command alone (no failed harness, no configured list) is not a failure",
  );
}

// ── Junk in the configured list is dropped, duplicates collapse ──────────────
{
  const failure = parseHarnessFailure(
    "unsupported harness `mystery`. Configured harnesses: codex, codex, weird-thing, claude",
  );
  assert.ok(failure);
  assert.equal(failure.harness, "mystery", "unknown harness ids pass through raw");
  assert.equal(failure.harnessLabel, "mystery", "unknown ids label as themselves");
  assert.deepEqual(failure.configured, ["codex", "claude"], "untrusted entries and dupes drop out");
}

// ── Saved sign-in notices and /login (#7201) ──────────────────────────────────
{
  const saved = savedSignInNotice("Not logged in · Please run /login", "claude");
  assert.equal(saved?.harness, "claude");
  assert.equal(saved?.loginCommand, "claude auth login");
  assert.ok(savedSignInNotice("API Error: 401 OAuth token has expired · Please run /login\n", "claude"));
  assert.ok(savedSignInNotice("Claude Code needs sign-in. Connect it, then retry.", "claude"), "what Cave saves for the same failure");
  for (const reply of [
    "The log says: Not logged in · Please run /login. That means the token expired, so sign in again.",
    "Here is the message:\n\nNot logged in · Please run /login",
    "You are not logged in.",
    "",
    null,
  ]) assert.equal(savedSignInNotice(reply, "claude"), null, `an ordinary reply stays a reply: ${reply}`);
  assert.equal(savedSignInNotice("Not logged in · Please run /login", "hermes"), null, "no button without a sign-in Cave can run");

  for (const [harness, command] of [["claude", "claude auth login"], ["codex", "codex login"], ["copilot", "copilot"], ["agy", "agy"], ["grok", "grok login"], ["opencode", "opencode auth login"]]) {
    assert.equal(runtimeSignIn(harness)?.loginCommand, command);
  }
  for (const harness of ["hermes", "openclaw", "nonsense", null]) assert.equal(runtimeSignIn(harness), null);
}

// ── Runtime auth failures (cave-f6ol) ─────────────────────────────────────────
{
  const auth = parseHarnessAuthFailure("Error: not logged in. Please run /login to continue.", "claude");
  assert.ok(auth, "claude sign-in failure detected");
  assert.equal(auth.harness, "claude");
  assert.equal(auth.loginCommand, "claude auth login", "claude goes straight to its sign-in");
  assert.equal(auth.kind, "login");

  const codex = parseHarnessAuthFailure("stream error: invalid API key — run `codex login`", "codex");
  assert.ok(codex);
  assert.equal(codex.kind, "configuration", "key-specific failures take priority over generic login advice");
  assert.equal(codex.loginCommand, null, "a shell login cannot repair a scoped API key");
  for (const message of ["Incorrect API key provided", "invalid_api_key"]) {
    assert.equal(parseHarnessAuthFailure(message, "codex")?.kind, "configuration");
  }
  assert.equal(parseHarnessAuthFailure("api key missing", "copilot")?.kind, "configuration");
  assert.equal(parseHarnessAuthFailure("invalid x-api-key", "claude")?.kind, "configuration");
  assert.equal(parseHarnessAuthFailure("credentials expired", "claude")?.kind, "login", "expired CLI credentials still need sign-in");

  // Claude Code OAuth / credential 401s (#5969). A fresh Windows install hit
  // the first shape on its first Chat message and fell through to the generic
  // run-error banner instead of the sign-in repair.
  for (const text of [
    "Failed to authenticate. API Error: 401 OAuth access token is invalid.",
    "API Error: 401 OAuth token has expired",
    "Failed to authenticate: OAuth token revoked",
    "OAuth token revoked",
    "API Error: 401 Invalid authentication credentials",
    "Failed to authenticate. API Error: 401 Invalid bearer token",
    "Your account does not have access to Claude. Please login again or contact your administrator.",
  ]) {
    const oauth = parseHarnessAuthFailure(text, "claude");
    assert.ok(oauth, `claude OAuth 401 detected: ${text}`);
    assert.equal(oauth.kind, "login", `OAuth 401 is a sign-in problem: ${text}`);
    assert.equal(oauth.harness, "claude");
    assert.equal(oauth.loginCommand, "claude auth login", `claude goes straight to its sign-in: ${text}`);
  }
  // The same OAuth wording with an API-key verdict still routes to the Vault.
  assert.equal(
    parseHarnessAuthFailure("Failed to authenticate. API Error: 401 Invalid API key", "claude")?.kind,
    "configuration",
    "configuration patterns are checked before the OAuth login patterns",
  );
  // The Coven daemon says "failed to authenticate" about its own socket and
  // health handshakes; a Claude sign-in cannot repair those, so the phrase only
  // counts when it carries Claude Code's "API Error: 401" shape.
  for (const text of [
    "failed to authenticate the default Coven daemon socket",
    "failed to authenticate BASE Coven daemon health before the lifecycle deadline",
  ]) {
    assert.equal(parseHarnessAuthFailure(text, "claude"), null, `daemon socket auth is not a runtime sign-in failure: ${text}`);
  }

  const copilot = parseHarnessAuthFailure("Not logged in. Use /login to continue.", "copilot");
  assert.ok(copilot);
  assert.equal(copilot.loginCommand, "copilot", "copilot opens its interactive sign-in");

  // OpenCode (registry runtime): its sign-in flow is `opencode auth login`,
  // and the package alias must canonicalize before the command lookup.
  const opencode = parseHarnessAuthFailure("Error: no credentials found. Run `opencode auth login` first.", "opencode");
  assert.ok(opencode, "opencode sign-in failure detected");
  assert.equal(opencode.harness, "opencode");
  assert.equal(opencode.loginCommand, "opencode auth login", "opencode login command offered");
  const opencodeAlias = parseHarnessAuthFailure("authentication required", "opencode-ai");
  assert.ok(opencodeAlias);
  assert.equal(opencodeAlias.harness, "opencode", "npm package alias canonicalizes");
  assert.equal(opencodeAlias.loginCommand, "opencode auth login");

  // The Antigravity CLI (#6857): Cave's own preflight copy, and a turn that
  // timed out waiting for sign-in, both offer `agy`, which prints the sign-in
  // address and reads the authorization code from the terminal.
  for (const text of [
    "HTTP 409: runtime_signed_out: Antigravity CLI is signed out. Run `agy` in a terminal to sign in, then retry.",
    "authentication failed or timed out",
  ]) {
    const agy = parseHarnessAuthFailure(text, "agy");
    assert.ok(agy, `agy sign-in failure detected: ${text}`);
    assert.equal(agy.harness, "agy");
    assert.equal(agy.harnessLabel, "Antigravity CLI");
    assert.equal(agy.kind, "login");
    assert.equal(agy.loginCommand, "agy");
  }
  assert.equal(parseHarnessAuthFailure("The daemon signed out of the broker", "agy"), null,
    "only the \"is signed out\" shape counts");

  const unknownRuntime = parseHarnessAuthFailure("authentication required", "mystery-harness");
  assert.ok(unknownRuntime, "auth failure still detected without a known runtime");
  assert.equal(unknownRuntime.harness, null, "unknown runtime ids don't map");
  assert.equal(unknownRuntime.loginCommand, null, "no command invented for unknown runtimes");

  assert.equal(
    parseHarnessAuthFailure("request failed (401): unauthorized", "claude"),
    null,
    "a bare access-gate 'unauthorized' is NOT a runtime sign-in failure",
  );
  assert.equal(
    parseHarnessAuthFailure("spawn claude ENOENT", "claude"),
    null,
    "a missing binary is a harness failure, not an auth failure",
  );
}

// ── Runtime usage limits (#5938) ──────────────────────────────────────────────
{
  const CLAUDE_NOTICE =
    "You've reached your Fable limit. Switch to another model, or manage usage credits at " +
    "claude.ai/settings/usage?from=cc_cli_limit_message, to continue.";
  const claude = parseHarnessUsageLimit(CLAUDE_NOTICE, "claude");
  assert.ok(claude, "the Claude Code quota notice is detected");
  assert.equal(claude.kind, "quota");
  assert.equal(claude.harness, "claude");
  assert.equal(claude.harnessLabel, "Claude Code");
  assert.doesNotMatch(JSON.stringify(claude), /settings\/usage|cc_cli|Switch to another model/, "the verdict carries no provider text");

  const codex = parseHarnessUsageLimit("You've hit your usage limit. Upgrade to Pro or try again in 2 hours", "codex");
  assert.equal(codex?.kind, "quota", "the Codex quota notice is a quota");
  assert.equal(codex?.harnessLabel, "Codex");
  assert.equal(parseHarnessUsageLimit('{"error":{"code":"insufficient_quota","message":"You exceeded your current quota"}}', "codex")?.kind, "quota", "OpenAI insufficient_quota is a quota");
  assert.equal(parseHarnessUsageLimit("Error: usage limit reached for this plan", "claude")?.kind, "quota");
  assert.equal(parseHarnessUsageLimit("usage_limit_reached", "codex")?.kind, "quota");
  assert.equal(parseHarnessUsageLimit("You’ve reached your 5-hour usage limit.", "claude")?.kind, "quota", "a typographic apostrophe and a qualifier still match");

  assert.equal(parseHarnessUsageLimit("429 Too Many Requests", "claude")?.kind, "rate", "a 429 with its reason phrase is transient throttling");
  assert.equal(parseHarnessUsageLimit("rate_limit_exceeded", "codex")?.kind, "rate");
  assert.equal(parseHarnessUsageLimit("Rate limited by the provider. Retry shortly.", "codex")?.kind, "rate");
  assert.equal(
    parseHarnessUsageLimit("429 rate limit: you've reached your usage limit for today", "codex")?.kind,
    "quota",
    "quota wins when both shapes match",
  );

  const unknownRuntime = parseHarnessUsageLimit("usage limit reached", "mystery-harness");
  assert.equal(unknownRuntime?.harness, null, "unknown runtime ids don't map");
  assert.equal(unknownRuntime?.harnessLabel, "The runtime", "a neutral label stands in for an unknown runtime");

  for (const negative of [
    "Attachment limit reached",
    "Terminal limit reached",
    "The context window limit was exceeded; compacting.",
    "I kept the change list short to limit the diff.",
    "There is a limit to how far this refactor should go.",
    "429",
    "",
  ]) {
    assert.equal(parseHarnessUsageLimit(negative, "claude"), null, `not a usage limit: ${JSON.stringify(negative)}`);
  }
  assert.equal(parseHarnessUsageLimit(undefined, "claude"), null);
  assert.equal(parseHarnessUsageLimit(42, "claude"), null);
}

console.log("harness-failure.test.ts: ok");
