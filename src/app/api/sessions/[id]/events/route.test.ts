// @ts-nocheck
// Security regression tests for the daemon session API hardening.
// Verifies that session endpoints reject non-local requests, validate session
// IDs against the shared safe session-id grammar, and confirm session ownership before proxying
// to the daemon — preventing unauthenticated access and SSRF via crafted IDs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const eventsSource = readFileSync(new URL("./route.ts", import.meta.url), "utf8");
const inputSource = readFileSync(new URL("../input/route.ts", import.meta.url), "utf8");
const sessionSource = readFileSync(new URL("../route.ts", import.meta.url), "utf8");

// ── events route ─────────────────────────────────────────────────────────────

assert.match(
  eventsSource,
  /rejectNonLocalRequest/,
  "events route must reject non-local requests (loopback guard)",
);

assert.match(
  eventsSource,
  /isValidSessionId/,
  "events route must validate session ID format before proxying to daemon",
);

assert.match(
  eventsSource,
  /isOwnedSession/,
  "events route must verify session ownership to prevent cross-session data access",
);

assert.match(
  eventsSource,
  /loadConversation/,
  "events route must resolve an owned Cave conversation before proxying to the daemon",
);

assert.match(
  eventsSource,
  /const daemonSessionId = \(await loadConversation\(id\)\)\?\.harnessSessionId \?\? id/,
  "replayed conversations proxy events through their persisted harness session id",
);

assert.match(
  eventsSource,
  /encodeURIComponent\(daemonSessionId\)/,
  "the daemon event request uses the resolved harness session id rather than the display id",
);

assert.match(
  eventsSource,
  /status.*400|400.*status/,
  "events route must return 400 on invalid session ID, not 500 or silent proxy",
);

// cave-pfu8: the daemon 404s sessions it has no event log for (Cave-local
// chats, rows lost on restart). The route must surface that as a
// machine-readable 404 — not flatten it into a 502 — so the trace overlay can
// render its calm empty state.
assert.match(
  eventsSource,
  /if \(!res\.ok && res\.status === 404\) \{\s*\n\s*return NextResponse\.json\(\{ ok: false, error: "no_event_timeline" \}, \{ status: 404 \}\);/,
  "a daemon 404 maps to a machine-readable no_event_timeline 404",
);

// ── input route ───────────────────────────────────────────────────────────────

assert.match(
  inputSource,
  /rejectNonLocalRequest/,
  "input route must reject non-local requests (loopback guard)",
);

assert.match(
  inputSource,
  /isValidSessionId/,
  "input route must validate session ID format",
);

assert.match(
  inputSource,
  /isOwnedSession/,
  "input route must verify session ownership before forwarding input",
);

assert.match(
  inputSource,
  /boundedString|MAX_INPUT_CHARS/,
  "input route must bound input length to prevent oversized payload injection",
);

assert.match(
  inputSource,
  /MAX_SESSION_JSON_BYTES/,
  "input route must limit request body size to prevent memory exhaustion",
);

// The daemon's input contract (coven `record_input`) requires a string field
// named `data`. A `{ text }` body is rejected with 400 "input payload requires
// string field `data`", so every live send through this route came back 502.
// The client-facing field stays `text`; the daemon payload must be `data`.
assert.match(
  inputSource,
  /body:\s*\{\s*data:\s*text\s*\}/,
  "input route must forward the text to the daemon as the `data` field",
);

assert.doesNotMatch(
  inputSource,
  /body:\s*\{\s*text\s*\}/,
  "input route must not forward a `text` field the daemon rejects",
);

// ── session route (kill / general) ───────────────────────────────────────────

// PATCH/DELETE admit the proxy-authenticated mobile marker so the phone can
// archive, pin and delete; everything else still gets the strict local rule.
assert.equal(
  (sessionSource.match(/const forbidden = rejectNonLocal(?:OrMobile)?Request\(req\);/g) ?? []).length,
  (sessionSource.match(/^export async function (?:GET|POST|PATCH|PUT|DELETE)\b/gm) ?? []).length,
  "every session route handler must reject non-local requests",
);

const apiSecuritySource = readFileSync(
  new URL("../../../../../lib/server/api-security.ts", import.meta.url),
  "utf8",
);
assert.match(
  apiSecuritySource,
  /export function rejectNonLocalOrMobileRequest[\s\S]{0,200}if \(isMobileAccessRequest\(req\)\) return null;\s*return rejectNonLocalRequest\(req\);[\s\S]*export function isMobileAccessRequest[\s\S]{0,120}MOBILE_ACCESS_HEADER\) === "1";/,
  "the mobile variant admits only the proxy marker and otherwise applies the strict local rule",
);

assert.match(
  sessionSource,
  /isValidSessionId/,
  "session route must validate session ID format to block path traversal via crafted IDs",
);

console.log("sessions/[id] security route.test.ts: ok");
