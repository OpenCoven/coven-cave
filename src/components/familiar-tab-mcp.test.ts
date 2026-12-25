// @ts-nocheck
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Familiar tab · MCP & plugins section (design-handoff rebuild). Pins the
// honest behaviors: no invented per-server marketing copy for the registry,
// a primary modal action that copies a real config snippet (there is no
// backend that persists an MCP connection — a dead "Connect" would lie),
// a Rescan that genuinely refetches /api/capabilities, and copy feedback
// whose pop animation respects prefers-reduced-motion.

const src = readFileSync(new URL("./familiar-tab-mcp.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../styles/familiar-tab-mcp.css", import.meta.url), "utf8");

test("section export + hub contract: FamiliarMcpSection({ data })", () => {
  assert.match(src, /export function FamiliarMcpSection\(\{ data \}: \{ data: FamiliarSectionData \}\)/, "exact export signature");
  assert.match(src, /import "@\/styles\/familiar-tab-mcp\.css"/, "section owns its stylesheet import");
  assert.match(src, /className="familiar-tab__card familiar-mcp"/, "reuses the shared card scaffold read-only");
});

test("well-known servers render registry facts only — no invented descriptions", () => {
  // The /api/mcp registry carries id/transport/target and nothing else; the
  // design mock's per-server marketing blurbs must not be hardcoded here.
  assert.doesNotMatch(src, /Issues, pull requests, and repo search/, "no fake github blurb");
  assert.doesNotMatch(src, /Read and write files under an allowed root/, "no fake filesystem blurb");
  assert.doesNotMatch(src, /Knowledge-graph memory shared across sessions/, "no fake memory blurb");
  assert.doesNotMatch(src, /\bdesc\b\s*:/, "no desc field synthesized for catalog entries");
  assert.match(src, /fetch\("\/api\/mcp"\)/, "catalog comes from the marketplace registry route");
  assert.match(src, /familiar-mcp__server-transport">\{transportLabel\(server\.transport\)\}/, "transport from registry data, in words");
  assert.match(src, /<SearchInput[\s\S]*?aria-label="Search well-known servers"/, "catalog has a named search field");
  assert.match(src, /\[server\.id, server\.transport, serverTitle\(server\.id\)\]\.some/, "search covers identity, transport and the shown name");
  assert.match(src, /<Disclosure[\s\S]*?<code className="familiar-mcp__server-target">\{server\.target\}/, "the full raw target is in the disclosure");
  assert.match(src, /<section aria-label="Installed capabilities">/, "installed capabilities have a separate group");
});

test("searching for a withdrawn server explains its absence", () => {
  assert.match(src, /const withdrawnMatches = query\s*\?/, "withdrawn servers appear only in search results");
  assert.match(src, /\{server\.displayName\} was withdrawn\.<\/strong> \{server\.reason\}/, "the result carries the Marketplace's reason");
  const route = readFileSync(new URL("../app/api/mcp/route.ts", import.meta.url), "utf8");
  assert.match(route, /withdrawn: await withdrawnServers\(\)/, "the registry route supplies the reasons");
});

test("an installed server whose command changed is shown first, with a way to copy it again (#7149)", () => {
  const route = readFileSync(new URL("../app/api/mcp/route.ts", import.meta.url), "utf8");
  assert.match(src, /const changedServers = catalog\?\.filter\(\(server\) => server\.launchChange\)/, "changed servers come from the registry route");
  assert.match(src, /<strong>Copy these commands again\.<\/strong>/, "the notice says what to do");
  assert.match(src, /onClick=\{\(\) => openConnect\(server\)\}\s*aria-label=\{`Copy \$\{serverTitle\(server\.id\)\} again`\}/, "each changed server opens its Copy config dialog");
  assert.match(src, /server\.launchChange\.known \? "New command" : "May have changed"/, "the row says whether Cave could compare the commands");
  assert.match(src, /\.sort\(\(a, b\) => Number\(Boolean\(b\.launchChange\)\) - Number\(Boolean\(a\.launchChange\)\)\)/, "changed servers lead the directory");
  assert.match(src, /This replaces the command you copied for \{draftChange\.from\}/, "the dialog says the copy replaces the old entry");
  assert.ok(css.indexOf(".familiar-mcp__hint--change {") > css.indexOf(".familiar-mcp__hint {"), "the replacement notice's primary text follows the muted base it overrides");
  assert.match(route, /for \(const server of out\) if \(changed\[server\.id\]\) server\.launchChange = changed\[server\.id\]/, "the registry route marks changed servers");
});

test("modal primary action is honest: Copy config, not a dead Connect that pretends to persist", () => {
  assert.match(src, /buildMcpConfigSnippet\(draft\.name, draft\.command, draft\.env\), "config"/, "primary copies the built snippet");
  assert.match(src, />\s*Copy config\s*</, "primary label says what it does");
  assert.match(src, /mcpServers: \{ \[key\]: server \}/, "snippet is a ready-to-paste mcpServers block");
  assert.match(src, /\{ type: "http", url: target \}/, "http targets get the http config shape");
  assert.match(src, /target\.split\(\/\\s\+\/\)\.filter\(Boolean\)/, "stdio commands split into command + args");
  assert.match(src, /then Rescan to pick it up/, "helper copy points at the runtime config + rescan path");
  // No POST/PUT pretending the cave stores the connection.
  assert.doesNotMatch(src, /method:\s*"(POST|PUT|PATCH)"/, "no fake persistence call");
});

test("rescan refetches /api/capabilities for this harness, uncached, with a busy state", () => {
  assert.match(
    src,
    /fetch\(`\/api\/capabilities\?harness=\$\{encodeURIComponent\(data\.harnessId\)\}&refresh=1`,\s*\{\s*cache: "no-store",?\s*\}/,
    "harness-scoped refetch with refresh=1 (the route forwards it to the daemon scanner) and no-store",
  );
  assert.match(src, /\{rescanning \? "Rescanning…" : "Rescan"\}/, "busy label");
  assert.match(src, /disabled=\{rescanning\}/, "button disables while scanning");
  assert.match(src, /setFreshManifest\(next\)/, "fresh manifest overrides the prop snapshot");
  assert.match(src, /\}, \[data\.harnessId\]\);/, "stale override drops when the harness changes");
});

test("copy feedback: single timer, check + success flip, role=status band", () => {
  assert.match(src, /navigator\.clipboard\.writeText\(value\)/, "clipboard write goes through the async API");
  // "Copied" must be earned: setCopied only fires in the promise's success
  // handler — a rejected write (permissions, insecure context) shows nothing.
  assert.match(src, /write\.then\(\s*\(\) => \{[\s\S]{0,240}?setCopied\(\{ field, value \}\)/, "success handler owns the Copied flip");
  assert.doesNotMatch(src, /writeText\(value\)\.catch\(\(\) => \{\}\)/, "no swallowed failure with an unconditional Copied");
  const timerClears = src.match(/window\.clearTimeout\(copyTimer\.current\)/g) ?? [];
  assert.ok(timerClears.length >= 2, "one timer ref, cleared on re-copy and on unmount");
  assert.match(src, /leadingIcon=\{copiedConfig \? "ph:check" : "ph:copy"\}/, "icon flips to a check");
  assert.match(src, /role="status"/, "Copied confirmation is a live status region");
});

test("rescan failures surface in the status band and stale responses are dropped", () => {
  assert.match(src, /const generation = \+\+rescanGeneration\.current/, "each rescan takes a generation ticket");
  assert.match(src, /rescanGeneration\.current \+= 1;[\s\S]{0,80}?setFreshManifest\(null\)/, "harness switch retires in-flight rescans");
  assert.match(src, /if \(rescanGeneration\.current !== generation\) return;/, "superseded responses can't apply a stale manifest");
  assert.match(src, /Rescan failed — daemon unreachable\. Showing the last snapshot\./, "network failure is stated, not swallowed");
  assert.match(src, /Rescan returned no capability data — is the daemon running\?/, "empty response is stated too");
  assert.match(src, /familiar-mcp__status-error" role="alert"/, "error renders as an alert in the status band");
  assert.match(css, /\.familiar-mcp__status-error \{[^}]*var\(--color-danger/, "error tone rides the danger token");
});

test("css: copy-pop animation has a reduced-motion guard; pills stay neutral", () => {
  assert.match(css, /@keyframes familiar-mcp-copy-pop/, "pop animation defined");
  assert.match(
    css,
    /@media \(prefers-reduced-motion: reduce\) \{[^}]*\.familiar-mcp__copy-pop \{[^}]*animation: none/,
    "reduced-motion users skip the scale pop",
  );
  assert.match(css, /\.familiar-mcp__copy-ok[\s\S]{0,80}?color: var\(--color-success\)/, "success color rides the flip");
  assert.match(css, /\.familiar-mcp__pill \{[^}]*background: var\(--bg-raised\)/, "kind/transport pill is quiet metadata");
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, "design tokens only — no hardcoded hex colors");
});

test("plugin rows mirror the capabilities idiom: disabled dims + marker, mono command line", () => {
  assert.match(src, /p\.enabled \? "" : " familiar-mcp__row--disabled"/, "disabled rows dim");
  assert.match(src, /\{p\.enabled \? null : <span className="familiar-mcp__disabled-marker">disabled<\/span>\}/, "only the disabled exception gets a marker");
  assert.match(src, /familiar-mcp__row-cmd" title=\{cmd\}/, "command line truncates with a tooltip");
  assert.match(src, /Choose a server below or connect a custom server\./, "the empty catalog explains both connection paths");
});

test("health check is real and on-demand: GET /api/mcp/health, verdict pills, no invented states", () => {
  // The doctor runs only when the user asks — never on mount — and the fetch
  // is uncached so a re-check reflects the machine as it is now.
  assert.match(src, /fetch\("\/api\/mcp\/health", \{ cache: "no-store" \}\)/, "health comes from the doctor route, uncached");
  assert.match(src, /\{checking \? "Checking…" : "Check servers"\}/, "busy label while the doctor runs");
  assert.match(src, /disabled=\{checking \|\| !catalog \|\| catalog\.length === 0\}/, "no dead check with an empty registry");
  // Verdicts render exactly what the route returned: status class + detail
  // tooltip with unmet requirement *names* (never values).
  assert.match(src, /familiar-mcp__health--\$\{h\.status\}/, "pill tone rides the doctor's verdict");
  assert.match(src, /requires \$\{h\.requires\.join\(", "\)\}/, "unmet requirement names surface in the tooltip");
  assert.match(src, /\{verdict \? <HealthPill h=\{verdict\} \/> : null\}/, "no pill until a check has run");
  assert.match(src, /Health check failed — the cave server did not respond\./, "failure is stated, not swallowed");
  assert.match(src, /Health check returned no servers — is the marketplace registry present\?/, "empty result is stated too");
  // Tones ride the semantic tokens — ready/needs-config/unavailable.
  assert.match(css, /\.familiar-mcp__health--ready \{[^}]*var\(--color-success\)/, "ready rides the success token");
  assert.match(css, /\.familiar-mcp__health--needs-config \{[^}]*var\(--color-warning\)/, "needs-config rides the warning token");
  assert.match(css, /\.familiar-mcp__health--unavailable \{[^}]*var\(--color-danger\)/, "unavailable rides the danger token");
});
