// @ts-nocheck
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const componentUrl = new URL("./familiar-x-section.tsx", import.meta.url);
const cssUrl = new URL("../styles/familiar-x-section.css", import.meta.url);
assert.ok(existsSync(componentUrl), "FamiliarXSection must exist");
assert.ok(existsSync(cssUrl), "FamiliarXSection must own a stylesheet");

const source = readFileSync(componentUrl, "utf8");
const css = readFileSync(cssUrl, "utf8");
const brain = readFileSync(new URL("./familiar-studio-brain-tab.tsx", import.meta.url), "utf8");
const familiarRoute = readFileSync(new URL("../app/api/familiars/route.ts", import.meta.url), "utf8");
const types = readFileSync(new URL("../lib/types.ts", import.meta.url), "utf8");

assert.match(source, /import "@\/styles\/familiar-x-section\.css"/);
assert.match(source, /import \{ Button \} from "@\/components\/ui\/button"/);
assert.match(source, /import \{ ErrorState \} from "@\/components\/ui\/error-state"/);
assert.match(source, /import \{ Skeleton/);
assert.match(source, /useArmedConfirm/);
assert.match(source, /useAnnouncer/);

assert.match(source, /fetch\("\/api\/x\/connection"/);
assert.match(source, /fetch\("\/api\/x\/oauth\/start"/);
assert.match(source, /sanitizeXConnection/);
assert.match(source, /X_SCOPES/);
assert.match(source, /oauthFlowId/);
assert.match(source, /oauthOutcome/);
assert.doesNotMatch(source, /accessToken|refreshToken/, "connection UI must never handle credentials");

assert.match(
  source,
  /X_GRANT_OPTIONS\.map\(\(option\) => \(\s*<div[\s\S]*?<Switch\b[\s\S]*?onCheckedChange=\{\(\) => void toggleGrant\(option\)\}/,
  "both grants use the shared switch and pass their own capability",
);
assert.match(source, /import \{ Switch \} from "@opencoven\/ui\/components\/ui\/switch"/);
assert.match(source, /\[grant\]: enabled \? true : null/, "grant patches write true or delete with null");
assert.match(
  source,
  /window\.dispatchEvent\(new Event\("cave:familiars-refresh"\)\)/,
  "successful grant saves refresh canonical familiar state",
);
assert.match(source, /disconnectConfirm\.trigger/);
assert.match(source, /Really disconnect X\?/);
assert.match(
  source,
  /const busy =[\s\S]{0,180}\|\| disconnecting/,
  "disconnecting interlocks every connection and grant control",
);
assert.match(
  source,
  /disconnectGenerationRef[\s\S]{0,800}oauthAttemptGenerationRef/,
  "disconnect completion is correlated against both its request and OAuth generation",
);

assert.match(source, /capability: "research", grant: "xResearchEnabled", scope: "tweet\.read"/);
assert.match(source, /capability: "publish", grant: "xPublishEnabled", scope: "tweet\.write"/);
assert.match(
  source,
  /!enabled && \(!connection\?\.connected \|\| !connection\.scopes\.includes\(scope\)\)[\s\S]{0,120}startOAuth\(capability, grant\)[\s\S]{0,120}saveGrant\(grant, !enabled\)/,
  "enabling a grant without its scope upgrades OAuth before writing the grant",
);
assert.match(
  source,
  /next\.oauthFlowId === oauthAttempt\.flowId[\s\S]{0,160}next\.oauthOutcome === "succeeded"[\s\S]{0,220}saveGrant\(oauthAttempt\.grant, true\)/,
  "OAuth polling grants only after the exact started flow succeeds",
);
assert.match(source, /if \(!oauthAttempt\) return;/, "polling is gated by a user-started attempt");
assert.match(
  source,
  /familiarId: familiar\.id/,
  "OAuth attempts retain the exact initiating familiar",
);
assert.match(
  source,
  /oauthAttempt\.familiarId !== familiar\.id[\s\S]{0,180}setOauthAttempt\(null\)/,
  "switching familiars cancels the old attempt instead of granting the new familiar",
);
assert.match(source, /pendingOAuthRef/, "OAuth startup is tracked before polling begins");
assert.match(
  source,
  /activeOAuthReservationRef = useRef<ActiveOAuthReservation \| null>/,
  "the non-serializable browser reservation stays in a flow-correlated ref",
);
assert.match(
  source,
  /activeOAuthReservationRef\.current = \{\s*reservation,\s*familiarId: pending\.familiarId,\s*flowId: pending\.flowId,\s*\};[\s\S]{0,120}pendingOAuthRef\.current = null/,
  "browser ownership transfers atomically from startup to the active attempt",
);
assert.match(
  source,
  /settleOAuthReservation\(oauthAttempt\.flowId, false\)[\s\S]{0,100}setOauthAttempt\(null\)/,
  "successful OAuth leaves the navigated X tab to complete its own callback lifecycle",
);
assert.match(
  source,
  /cancelXOAuthFlow\(pending\.flowId\)/,
  "OAuth startup cleanup cancels only its own server-side flow",
);
assert.match(
  source,
  /keepalive: true/,
  "OAuth teardown cancellation opts into unload-safe delivery",
);
assert.match(
  source,
  /window\.addEventListener\("pagehide"/,
  "an owned OAuth attempt registers hard page-exit cleanup",
);
assert.match(
  source,
  /window\.removeEventListener\("pagehide"/,
  "owned OAuth page-exit cleanup is removed when ownership changes",
);
const pageHideRegistrationIndex = source.indexOf(
  "registerOAuthPageHideHandler(pending.flowId)",
);
const oauthPostIndex = source.indexOf(
  'const response = await fetch("/api/x/oauth/start"',
  pageHideRegistrationIndex,
);
assert.ok(
  pageHideRegistrationIndex >= 0
  && oauthPostIndex > pageHideRegistrationIndex,
  "page-exit cleanup is installed synchronously before OAuth start can suspend",
);
assert.match(
  source,
  /FLOW_ID_PATTERN\.test\(flowId\)/,
  "OAuth cancellation payloads are limited to sanitized flow IDs",
);
assert.match(
  source,
  /cancelXOAuthFlow\(connection\.oauthFlowId\)/,
  "inherited-flow recovery cancels only the exposed active flow",
);
const cancelInheritedFlowSource = source.slice(
  source.indexOf("async function cancelInheritedFlow"),
  source.indexOf("const busy ="),
);
assert.doesNotMatch(
  cancelInheritedFlowSource,
  /\|\| connection\.connected/,
  "connected accounts may cancel an inherited OAuth flow without disconnecting",
);
assert.match(source, /Cancel connection attempt/);
assert.match(source, /if \(!oauthAttempt\) return;/, "inherited flows never start polling");
assert.match(
  source,
  /const ownsPending = \(\) =>[\s\S]{0,240}pending\.familiarId === familiarIdRef\.current[\s\S]{0,160}pendingOAuthRef\.current === pending/,
  "post-await startup work cannot navigate after the Studio switches familiars",
);
assert.match(
  source,
  /if \(!ownsPending\(\)\) \{\s*await cancelPending\(\);\s*return;/,
  "ownership loss closes the reserved browser and cancels the returned old flow",
);
assert.match(source, /10 \* 60 \* 1000/, "OAuth polling is bounded to ten minutes");
assert.match(source, /window\.clearInterval/);
assert.match(source, /controller\.abort\(\)/, "polling stops on cleanup and unmount");
assert.match(
  source,
  /if \(!saved[\s\S]{0,180}setOauthAttempt\(null\)/,
  "a failed grant save stops polling instead of repeating the PATCH",
);

const reserveIndex = source.indexOf("reserveSystemBrowserWindow");
const startIndex = source.indexOf('fetch("/api/x/oauth/start"');
assert.ok(reserveIndex >= 0 && reserveIndex < startIndex, "the click reserves before guarded OAuth start");
assert.match(source, /cancelSystemBrowserOpen\(reservation\)/, "start failure closes a reserved window");
assert.match(source, /openSystemBrowser\(authorizationUrl, reservation\)/);
assert.match(
  source,
  /cancelXOAuthFlow\(pending\.flowId\)/,
  "post-start browser failures cancel only their server-side OAuth listener",
);

assert.match(brain, /import \{ FamiliarXSection \} from "@\/components\/familiar-x-section"/);
assert.match(
  brain,
  // Still beside Asana, but now behind the cave-lsj8u capability gate: the X
  // routes never landed, so the section stays hidden until they do. Ordering is
  // what this pins; the gate itself is pinned in x-surface-gating.test.ts.
  /<FamiliarAsanaSection familiar=\{familiar\} \/>[\s\S]{0,700}?<FamiliarXSection familiar=\{familiar\} \/>/,
  "X settings render beside Asana",
);
assert.match(types, /xResearchEnabled\?: boolean/);
assert.match(types, /xPublishEnabled\?: boolean/);
assert.match(familiarRoute, /xResearchEnabled: configEntry\.xResearchEnabled === true/);
assert.match(familiarRoute, /xPublishEnabled: configEntry\.xPublishEnabled === true/);

assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i, "stylesheet uses theme tokens");
assert.doesNotMatch(css, /\b(?:rgb|hsl|oklch)\(/i, "stylesheet does not hardcode colors");
assert.doesNotMatch(css, /\b\d+px\b/, "stylesheet uses spacing, type, radius, and border tokens");

console.log("familiar-x-section.test.ts: ok");
