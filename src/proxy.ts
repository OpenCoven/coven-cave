import { NextResponse, type NextRequest } from "next/server";
import { MAX_PROXY_BODY_BYTES } from "./lib/request-body-limit.ts";

import {
  ACCESS_TOKEN_COOKIE,
  ACCESS_TOKEN_QUERY_PARAM,
  LEGACY_ACCESS_PROMPT_QUERY_PARAM,
  TOKEN_PARAM,
  TOKEN_HEADER,
  MOBILE_ACCESS_HEADER,
  CLIENT_V1_ADMIN_HEADER,
  VALIDATED_SIDECAR_QUERY_HEADER,
  LOCAL_PEER_HEADER,
  SAFE_CONTENT_TYPES,
  timingSafeEqualString,
  isLoopbackHost,
  isAllowedApiHost,
  isTokenlessApiPeerAllowed,
  sameOrigin,
  isAllowedRequestSource,
  isAllowedRequestSourceAny,
  expectedRequestOrigins,
  bearerFromReferer,
  bearerFromRefererAny,
  shouldRequireMobileAccessCredential,
  shouldBypassMobileAccessGate,
  isTrustedLocalPeer,
  isHtmlNavigationRequest,
  accessGatePage,
  TAILNET_PEER_HEADER,
  verifiedTailnetNode,
  requiresPasskeyPresence,
  CLIENT_V1_PUBLIC_INGRESS,
  clientV1IngressKind,
  presentsClientV1Bearer,
  presentsClientV1BoundAuthority,
  isClientV1AdminPath,
  isClientV1Path,
  isRefusedClientV1Path,
} from "./proxy-helpers";
import { isValidMobileAccessCredential } from "./lib/mobile-access-token.ts";
import { PRESENCE_COOKIE, verifyPresenceToken } from "./lib/passkey-presence.ts";
import {
  RESEARCH_MEDIA_PATH,
  isValidResearchMediaTicketRequest,
} from "./lib/research-media-ticket.ts";
import {
  DEVICE_GRANT_HEADER,
  DEVICE_PAIRING_PAGE_HEADER,
  hasDeviceAccessStamp,
} from "./lib/device-access-markers.ts";

// Re-exported here so existing call sites (and tests) that imported these
// from "./proxy" keep working.
export {
  timingSafeEqualString,
  isLoopbackHost,
  isAllowedApiHost,
  sameOrigin,
  isAllowedRequestSource,
  bearerFromReferer,
  shouldRequireMobileAccessCredential,
  MOBILE_ACCESS_HEADER,
};

function jsonError(status: number, error: string) {
  return NextResponse.json({ ok: false, error }, { status });
}

function configuredMobileAccessToken() {
  const token = process.env.COVEN_CAVE_ACCESS_TOKEN?.trim();
  return token && token.length > 0 ? token : null;
}

const DEV_READINESS_TOKEN_HEADER = "x-coven-cave-readiness-token";
const DEV_READINESS_PROOF_HEADER = "x-coven-cave-readiness";

function isAuthenticatedDevReadinessProbe(req: NextRequest, trustedLocalPeer: boolean) {
  const expected = process.env.COVEN_CAVE_DEV_PROBE_TOKEN?.trim();
  const supplied = req.headers.get(DEV_READINESS_TOKEN_HEADER);
  return Boolean(
    trustedLocalPeer
    && expected
    && supplied
    && req.method === "GET"
    && req.nextUrl.pathname === "/"
    && req.nextUrl.searchParams.get("__devShellProbe") === "1"
    && timingSafeEqualString(supplied, expected)
  );
}

function bearerToken(req: NextRequest) {
  const header = req.headers.get("authorization");
  const prefix = "Bearer ";
  if (!header?.startsWith(prefix)) return null;
  return header.slice(prefix.length).trim();
}

function mobileAccessSuppliedTokens(req: NextRequest) {
  return [
    bearerToken(req),
    req.cookies.get(ACCESS_TOKEN_COOKIE)?.value,
    req.nextUrl.searchParams.get(ACCESS_TOKEN_QUERY_PARAM),
  ].filter((token): token is string => Boolean(token));
}

const mobileVerificationByRequest = new WeakMap<
  NextRequest,
  { expected: string; result: Awaited<ReturnType<typeof isValidMobileAccessCredential>> | null }
>();

async function mobileAccessVerification(
  req: NextRequest,
  expected: string,
  suppliedTokens = mobileAccessSuppliedTokens(req),
) {
  const cached = mobileVerificationByRequest.get(req);
  if (cached && cached.expected === expected) return cached.result;
  for (const token of suppliedTokens) {
    const result = await isValidMobileAccessCredential({
      supplied: token,
      expectedSecret: expected,
    });
    if (result.ok) {
      mobileVerificationByRequest.set(req, { expected, result });
      return result;
    }
  }
  mobileVerificationByRequest.set(req, { expected, result: null });
  return null;
}

async function mobileAccessQueryTokenRedirect(
  req: NextRequest,
  expected: string,
  queryToken: string,
) {
  const url = req.nextUrl.clone();
  url.searchParams.delete(ACCESS_TOKEN_QUERY_PARAM);
  url.searchParams.delete(LEGACY_ACCESS_PROMPT_QUERY_PARAM);
  const res = NextResponse.redirect(url);
  const queryVerification = await isValidMobileAccessCredential({
    supplied: queryToken,
    expectedSecret: expected,
  });
  if (queryVerification.ok) {
    const maxAge = queryVerification.legacy
      ? undefined
      : Math.max(1, Math.floor((queryVerification.expiresAt - Date.now()) / 1000));
    res.cookies.set(ACCESS_TOKEN_COOKIE, queryToken, {
      httpOnly: true,
      sameSite: "lax",
      secure: req.nextUrl.protocol === "https:",
      path: "/",
      maxAge,
    });
  }
  return res;
}

async function mobileAccessGate(
  req: NextRequest,
  trustedLocalPeer: boolean,
  tailnetPeerVerified: boolean,
  sidecarAuthenticated: boolean,
) {
  const expected = configuredMobileAccessToken();
  if (!expected) return null;
  const queryToken = req.nextUrl.searchParams.get(ACCESS_TOKEN_QUERY_PARAM);

  // A local pairing link is already trusted for app access, but its query
  // credential still needs the audited cookie exchange and URL cleanup before
  // the prompt-free loopback bypass runs.
  if (
    trustedLocalPeer
    && queryToken
    && (req.method === "GET" || req.method === "HEAD")
  ) {
    return mobileAccessQueryTokenRedirect(req, expected, queryToken);
  }

  // A server.ts-stamped direct loopback DOCUMENT navigation is this machine's
  // own window asking for a page, and it is the one request shape that cannot
  // carry a credential: a navigation is not a fetch, so SidecarAuthBridge —
  // which attaches x-coven-cave-token to `/api/*` fetches — never sees it, and
  // the sidecar token is not exchanged for a cookie. Gating it serves the
  // access page instead of the app on any hard reload, which is the v0.3.0
  // lockout (#4559 removed the whole gate because of it).
  //
  // This does NOT reopen the bypass this change exists to close. The stamp is
  // minted per boot, never leaves server.ts, and is applied only to loopback
  // sockets carrying no forwarding markers — Tailscale-Serve traffic always
  // arrives with x-forwarded-*, so it can never earn the stamp. `/api/*`
  // follows the same direct-loopback decision below, so a browser tab does not
  // fall into a pairing loop merely because mobile access is armed.
  if (
    shouldBypassMobileAccessGate(
      trustedLocalPeer,
      req.method,
      req.nextUrl.pathname,
      req.headers.get("accept"),
    )
  ) {
    return null;
  }

  const suppliedTokens = mobileAccessSuppliedTokens(req);
  if (
    !shouldRequireMobileAccessCredential(
      req.headers.get("host"),
      suppliedTokens.length > 0,
      trustedLocalPeer,
      tailnetPeerVerified,
      sidecarAuthenticated,
    )
  ) {
    return null;
  }

  const verification = await mobileAccessVerification(req, expected, suppliedTokens);
  if (!verification) {
    // Browser page navigations get an HTML access page instead of a raw JSON
    // dead end. Same 401, same fail-closed posture — the page's form submits
    // the token as ACCESS_TOKEN_QUERY_PARAM, re-entering the audited
    // query-token exchange below. API routes and non-browser clients keep the
    // machine-readable envelope.
    if (isHtmlNavigationRequest(req.method, req.nextUrl.pathname, req.headers.get("accept"))) {
      return new NextResponse(accessGatePage({ invalidToken: suppliedTokens.length > 0 }), {
        status: 401,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
        },
      });
    }
    return jsonError(401, "unauthorized");
  }

  if (queryToken && (req.method === "GET" || req.method === "HEAD")) {
    return mobileAccessQueryTokenRedirect(req, expected, queryToken);
  }

  return null;
}

function hasSafeContentType(req: NextRequest) {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return true;
  const contentType = req.headers.get("content-type");
  if (!contentType) return true;
  const mediaType = contentType.split(";", 1)[0].trim().toLowerCase();
  return SAFE_CONTENT_TYPES.includes(mediaType);
}

function hasReviewedPairingContentType(req: NextRequest) {
  if (
    req.method !== "POST"
    || req.nextUrl.pathname !== "/api/client/v1/pairing/requests"
  ) {
    return true;
  }
  const contentType = req.headers.get("content-type")?.trim();
  return Boolean(
    contentType
    && /^application\/json(?:\s*;\s*charset\s*=\s*(?:"utf-8"|utf-8))?$/i.test(contentType)
  );
}

const CLIENT_V1_CONTROL_BODY_LIMIT_BYTES = 64 * 1024;
const CLIENT_V1_BODY_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function clientV1RequestBodyError(
  req: NextRequest,
  clientV1Ingress: ReturnType<typeof clientV1IngressKind>,
) {
  if (!clientV1Ingress || !CLIENT_V1_BODY_METHODS.has(req.method)) {
    return null;
  }
  if (req.headers.has("transfer-encoding")) {
    return { status: 400, error: "invalid content-length" };
  }
  const contentLength = req.headers.get("content-length");
  if (contentLength === null) {
    return { status: 411, error: "content-length required" };
  }
  if (!/^\d+$/.test(contentLength)) {
    return { status: 400, error: "invalid content-length" };
  }
  if (BigInt(contentLength) > BigInt(CLIENT_V1_CONTROL_BODY_LIMIT_BYTES)) {
    return { status: 413, error: "request body too large" };
  }
  return null;
}

function isLocalOnlyAutomationRun(pathname: string, method: string) {
  return method === "POST" && /^\/api\/codex-automations\/[^/]+\/run$/.test(pathname);
}

const HEADER_CSRF_TRUSTED_API_PATHS = new Set([
  "/api/app/native-readiness",
  "/api/mobile-handoff",
  "/api/mobile-token/refresh",
]);

function isHeaderCsrfTrustedApiPath(pathname: string) {
  return HEADER_CSRF_TRUSTED_API_PATHS.has(pathname);
}

function isProductionWebhookGet(pathname: string, method: string) {
  return (
    method === "GET" &&
    (pathname === "/api/flows/webhook" ||
      pathname.startsWith("/api/flows/webhook/") ||
      pathname === "/api/flows/webhook-test" ||
      pathname.startsWith("/api/flows/webhook-test/"))
  );
}

const RESEARCH_RUN_STREAM_PATH_RE = /^\/api\/research\/runs\/[^/]+\/stream$/;

function nextWithInternalAuthMarkers(
  req: NextRequest,
  mobileAccessAuthenticated: boolean,
  clientV1AdminSecret?: string,
  validatedSidecarQuery = false,
) {
  // Only reached after the ingress checks. Refuse known oversized bodies
  // explicitly instead of forwarding Next's silently truncated JSON.
  const contentLength = req.headers.get("content-length");
  if (contentLength && /^\d+$/.test(contentLength)
    && BigInt(contentLength) > BigInt(MAX_PROXY_BODY_BYTES)) {
    return jsonError(413, `Request too large (${MAX_PROXY_BODY_BYTES / 1024 / 1024} MiB limit). Send fewer attachments at a time.`);
  }
  const requestHeaders = new Headers(req.headers);
  requestHeaders.delete(MOBILE_ACCESS_HEADER);
  requestHeaders.delete(CLIENT_V1_ADMIN_HEADER);
  requestHeaders.delete(VALIDATED_SIDECAR_QUERY_HEADER);
  if (mobileAccessAuthenticated) requestHeaders.set(MOBILE_ACCESS_HEADER, "1");
  if (clientV1AdminSecret) {
    requestHeaders.set(CLIENT_V1_ADMIN_HEADER, clientV1AdminSecret);
  }
  if (validatedSidecarQuery) {
    requestHeaders.set(VALIDATED_SIDECAR_QUERY_HEADER, "1");
  }
  return NextResponse.next({ request: { headers: requestHeaders } });
}

export async function proxy(req: NextRequest) {
  const deviceAccessSecret = process.env.COVEN_CAVE_DEVICE_ACCESS_SECRET;
  const deviceAuthenticated = hasDeviceAccessStamp(
    req.headers.get(DEVICE_GRANT_HEADER), deviceAccessSecret,
  );
  if (req.nextUrl.pathname === "/connect" && hasDeviceAccessStamp(
    req.headers.get(DEVICE_PAIRING_PAGE_HEADER), deviceAccessSecret,
  )) {
    return NextResponse.next();
  }
  const mobileAccessToken = configuredMobileAccessToken();
  const sidecarToken = process.env.COVEN_CAVE_AUTH_TOKEN;
  const sidecarTokenMatches = (supplied: string | null | undefined) => {
    if (!sidecarToken || !supplied) return false;
    return timingSafeEqualString(supplied, sidecarToken);
  };
  const pathname = req.nextUrl.pathname;
  const mediaTicketAuthenticated =
    pathname === RESEARCH_MEDIA_PATH
      ? await isValidResearchMediaTicketRequest(req, sidecarToken)
      : false;
  const sidecarAuthenticatedAtGate = sidecarTokenMatches(
    req.headers.get(TOKEN_HEADER) ?? req.nextUrl.searchParams.get(TOKEN_PARAM),
  ) || mediaTicketAuthenticated;
  // The local-peer stamp distinguishes direct from forwarded traffic. Direct,
  // unforwarded loopback is the browser's no-prompt path; remote traffic still
  // requires a mobile or sidecar credential.
  const localPeerSecret = process.env.COVEN_CAVE_LOCAL_PEER_SECRET?.trim();
  const trustedLocalPeer = isTrustedLocalPeer(
    req.headers.get(LOCAL_PEER_HEADER),
    localPeerSecret,
  );
  const validatedSidecarQuery =
    req.method === "GET"
    && RESEARCH_RUN_STREAM_PATH_RE.test(req.nextUrl.pathname)
    && trustedLocalPeer
    && sidecarTokenMatches(req.nextUrl.searchParams.get(TOKEN_PARAM));
  if (isAuthenticatedDevReadinessProbe(req, trustedLocalPeer)) {
    const response = NextResponse.next();
    response.headers.set(DEV_READINESS_PROOF_HEADER, "1");
    return response;
  }
  // Tailnet device context behind a Tailscale-Serve-forwarded request. This is
  // never sufficient authentication because direct loopback clients can forge
  // forwarding headers; it is consumed only after bearer authentication for
  // optional passkey-presence binding.
  const tailnetNodeId = verifiedTailnetNode(
    req.headers.get(TAILNET_PEER_HEADER),
    process.env.COVEN_CAVE_TAILNET_PEER_SECRET,
  );
  const tailnetPeerVerified = tailnetNodeId !== null;
  // Reject noncanonical conversation path spellings and every escaped
  // pairing/admin target before classification (cave-f1xki, #4854).
  // Canonically encoded conversation IDs are the narrow exception; the helper
  // validates them before the authenticated matcher can apply the gates below.
  const isClientV1 = isClientV1Path(pathname);
  if (isClientV1 && isRefusedClientV1Path(pathname)) {
    return jsonError(400, "invalid client v1 path");
  }
  const clientV1Ingress = isClientV1 ? clientV1IngressKind(pathname) : null;
  const mobileRes = clientV1Ingress || deviceAuthenticated
    ? null
    : await mobileAccessGate(
      req,
      trustedLocalPeer,
      tailnetPeerVerified,
      sidecarAuthenticatedAtGate,
    );
  if (mobileRes) return mobileRes;

  if (!pathname.startsWith("/api/")) {
    return NextResponse.next();
  }

  // CSRF / cross-origin guards always apply to /api/ requests, regardless of
  // whether a sidecar auth token is configured. Plain `pnpm dev` (no token)
  // historically returned NextResponse.next() before these checks ran, which
  // would have left every workspace-driving route open to non-loopback
  // callers if the dev server were ever bound to anything other than
  // 127.0.0.1. The token equality check below is the only thing
  // legitimately optional in browser-dev mode.
  const requestHost = req.headers.get("host");
  // Next constructs nextUrl from the loopback backend, not Serve's origin.
  // Only the raw gateway's grant stamp makes the verified forwarding host
  // authoritative; unstamped traffic retains the existing local origin gate.
  const expectedOrigins = deviceAuthenticated
    ? [`https://${req.headers.get("x-forwarded-host")}`]
    : expectedRequestOrigins(
      req.nextUrl.origin,
      req.nextUrl.protocol,
      requestHost,
    );
  // The mobile-access marker classifies MOBILE INGRESS, not merely "a valid
  // mobile credential was presented". A trusted local peer is this machine's
  // desktop app or a local browser; a mobile invite cookie riding along
  // (e.g. a pairing link once opened in the desktop browser writes the
  // auto-sent access cookie) must not reclassify it as a phone — that marker
  // makes isLocalOrigin() 403 every desktop-only route (research missions,
  // links, automations) for a genuinely local user.
  const needsMobileAccessCheck =
    !trustedLocalPeer
    || isProductionWebhookGet(req.nextUrl.pathname, req.method)
    || isClientV1;
  const mobileAccessVerified = deviceAuthenticated || (mobileAccessToken
    ? (needsMobileAccessCheck ? Boolean(await mobileAccessVerification(req, mobileAccessToken)) : false)
    : false);
  const mobileAccessAuthenticated = !trustedLocalPeer && mobileAccessVerified;
  // Tailscale app mode (`pnpm mobile:tailscale:app`) now always provisions the
  // mobile access credential, so a remote-looking (Tailscale Serve) Host is
  // accepted only when that credential verifies. COVEN_CAVE_TAILNET_TRUST no
  // longer relaxes this gate — tailnet membership alone is not authorization —
  // but the flag still marks tailnet ingress below so local-only automation
  // runs stay off that path.
  const tailnetTrusted = process.env.COVEN_CAVE_TAILNET_TRUST === "1";
  // Forwarded tailnet identity alone is spoofable by another local process.
  // Remote ingress therefore requires a bearer credential; the tailnet node
  // remains useful only as additional device context for passkey presence.
  const remoteIngress =
    mobileAccessAuthenticated || (sidecarAuthenticatedAtGate && !trustedLocalPeer);
  if (!isAllowedApiHost(requestHost, remoteIngress)) {
    return jsonError(403, "forbidden host");
  }

  // Passkey presence (cave-brksh). Tailnet identity proves WHICH DEVICE; a
  // WebAuthn assertion proves A HUMAN JUST AUTHENTICATED ON IT. When the
  // requirement is armed, remote ingress needs both.
  //
  // A mobile-invite-authenticated caller can never satisfy this, and that is
  // the intended reading rather than an oversight: the presence token is bound
  // to a device identity, and a shared bearer secret does not carry one. Arming
  // the requirement means remote access is by tailnet device identity plus
  // biometrics, full stop.
  if (
    requiresPasskeyPresence(
      req.nextUrl.pathname,
      remoteIngress,
      process.env.COVEN_CAVE_PASSKEY_REQUIRED === "1",
    )
  ) {
    const presenceSecret = process.env.COVEN_CAVE_PASSKEY_SESSION_SECRET;
    const presenceCookie = req.cookies.get(PRESENCE_COOKIE)?.value;
    const presence =
      tailnetNodeId && presenceSecret && presenceCookie
        ? await verifyPresenceToken(presenceCookie, presenceSecret)
        : null;
    // Re-check the binding even though it is inside the MAC: the MAC proves we
    // issued the token, not that we issued it to THIS device.
    if (!presence?.ok || presence.tailnetNodeId !== tailnetNodeId) {
      return jsonError(401, "passkey presence required");
    }
  }

  // Running a Codex automation launches the local `codex` binary with the
  // user's repository/filesystem authority. Keep that execution surface off
  // the mobile and tailnet ingress paths even when those paths are otherwise
  // authenticated: their forwarded Host value is client/forwarder-controlled
  // and cannot prove that the original peer was loopback.
  if (isLocalOnlyAutomationRun(req.nextUrl.pathname, req.method)) {
    if (remoteIngress || tailnetTrusted || !isLoopbackHost(requestHost)) {
      return jsonError(403, "forbidden local-only endpoint");
    }
  }

  // A request bearing the sidecar token in the CUSTOM HEADER (x-coven-cave-token)
  // can be sent by native/mobile clients over Tailscale Serve, where the proxy
  // forwards `Host: 127.0.0.1` but preserves the real ts.net source in Origin.
  // Only explicitly mobile-capable API routes may use that header to relax the
  // Origin/Referer gate. Local-only routes such as automation and inbox APIs
  // rely on their route-level loopback Host checks, so they must still fail
  // closed when a remote Serve origin reaches the loopback backend.
  // Scope is deliberately the header ONLY: NOT the access cookie (auto-sent
  // cross-origin → CSRF) and NOT the query/referer token paths. The token value
  // is still validated below; this only relaxes the CSRF source gate for the
  // allowlisted mobile endpoints.
  // Match PTY auth: constant-time compare so token checks stay consistent across
  // the REST proxy and server.ts upgrade path.
  const headerCsrfTrusted =
    sidecarTokenMatches(req.headers.get(TOKEN_HEADER)) &&
    isHeaderCsrfTrustedApiPath(req.nextUrl.pathname);

  if (!headerCsrfTrusted) {
    const origin = req.headers.get("origin");
    const referer = req.headers.get("referer");
    if (!isAllowedRequestSourceAny(origin, expectedOrigins)) {
      return jsonError(403, "forbidden origin");
    }
    if (!isAllowedRequestSourceAny(referer, expectedOrigins)) {
      return jsonError(403, "forbidden referer");
    }
    // Production GET webhooks are intentionally state-changing: a matching
    // request starts an agent-backed flow. When no sidecar secret is configured
    // there is nothing to prove the caller is first-party, and browsers can
    // issue cross-site GET navigations/subresources with both Origin and
    // Referer omitted (for example via Referrer-Policy: no-referrer). The same
    // applies to a request authenticated only by the mobile-access cookie
    // (SameSite=Lax still rides top-level GET navigations). Require a
    // same-origin source header for that narrow state-changing GET surface so
    // absent headers cannot bypass the CSRF gate.
    if (
      (!sidecarToken || mobileAccessVerified) &&
      isProductionWebhookGet(req.nextUrl.pathname, req.method) &&
      !origin &&
      !referer
    ) {
      return jsonError(403, "missing request source");
    }
  }
  if (!hasSafeContentType(req) || !hasReviewedPairingContentType(req)) {
    return jsonError(415, "unsupported content-type");
  }
  const clientV1BodyError = clientV1RequestBodyError(req, clientV1Ingress);
  if (clientV1BodyError) {
    return jsonError(clientV1BodyError.status, clientV1BodyError.error);
  }

  // The Client v1 administrative family is bound to the same direct-loopback
  // peer the public family requires (#4843) — but only bound, never excused.
  // It deliberately does NOT join the clientV1Ingress branch below: matching
  // there is a demotion (mobileAccessGate skipped, the sidecar-token block
  // returned before), and admin's whole protection is that sidecar token. So
  // this refuses, then falls through to the ordinary gate.
  //
  // requireClientV1Admin's own comment — that transport locality is not proof
  // of the administrator, and the per-launch credential is — argues for
  // requiring the token, not against also requiring locality. The two answer
  // different questions (who, and from where), and the route family this
  // protects is the human-consent surface for the entire authority: the
  // pairing-approval queue and the credential list. A bearer token alone let a
  // forwarded caller off the machine READ both, which is measurably what
  // happened before this line existed.
  if (isClientV1AdminPath(req.nextUrl.pathname)) {
    if (!trustedLocalPeer || remoteIngress) {
      return jsonError(403, "forbidden peer: client v1 admin requires direct loopback");
    }
  }

  if (clientV1Ingress) {
    if (!trustedLocalPeer || remoteIngress) {
      return jsonError(403, "forbidden peer: client v1 requires direct loopback");
    }
    // Resource ingress returns below without ever reaching the sidecar-token
    // block, so a route reached this way is guarded by its own requireScope
    // call and nothing else. Demanding a well-formed presented bearer here
    // makes the paired credential a condition of arrival rather than a
    // courtesy each handler pays separately, which is what the first author to
    // forget one would otherwise cost (cave-q5mwb, revived from cave-d1sjz).
    // Presentation, not verification: a 12-byte fake "Bearer AAAA" satisfies
    // this check and still lands on the route's own 401, so requireScope stays
    // mandatory. Public ingress is exempt by definition: pairing is how a
    // client obtains the credential.
    if (
      clientV1Ingress !== CLIENT_V1_PUBLIC_INGRESS
      && !presentsClientV1Bearer(req.headers.get("authorization"))
      && !presentsClientV1BoundAuthority(req.headers)
    ) {
      return jsonError(401, "unauthorized");
    }
    return nextWithInternalAuthMarkers(req, false);
  }

  const suppliedToken =
    req.headers.get(TOKEN_HEADER) ??
    req.nextUrl.searchParams.get(TOKEN_PARAM) ??
    bearerFromRefererAny(req.headers.get("referer"), expectedOrigins);
  const sidecarAuthenticated = sidecarTokenMatches(suppliedToken);

  if (!sidecarToken) {
    if (process.env.COVEN_CAVE_BUNDLE === "1") {
      return jsonError(500, "missing sidecar auth token");
    }
    if (!isTokenlessApiPeerAllowed(trustedLocalPeer, remoteIngress)) {
      return jsonError(403, "forbidden peer: missing trusted local peer or verified remote ingress");
    }
    return nextWithInternalAuthMarkers(
      req,
      remoteIngress,
      isClientV1AdminPath(req.nextUrl.pathname)
        ? localPeerSecret
        : undefined,
    );
  }

  // Direct loopback is the prompt-free browser path for ordinary app APIs.
  // Client v1 is different: its reviewed public/authenticated routes returned
  // above, while every remaining path intentionally stays on this credential
  // boundary (especially the human-consent admin surface).
  const trustedLocalBrowserApi =
    trustedLocalPeer && !isClientV1Path(req.nextUrl.pathname);
  if (!sidecarAuthenticated && !mobileAccessVerified && !trustedLocalBrowserApi) {
    if (mediaTicketAuthenticated) {
      return nextWithInternalAuthMarkers(req, remoteIngress, undefined, validatedSidecarQuery);
    }
    // A verified signed mobile invite is the paired phone's credential: the
    // token is minted by this desktop from its access secret and already
    // passed mobileAccessGate above. Requiring the webview's per-launch
    // sidecar token ON TOP would 401 every native REST call in the packaged
    // bundle — the phone can never learn that token — which is exactly the
    // "packaged app cannot pair" failure (cave-gzje). CSRF stays covered: the
    // Origin/Referer gates above ran for every non-header-trusted request.
    return jsonError(401, "unauthorized");
  }

  return nextWithInternalAuthMarkers(req, remoteIngress, undefined, validatedSidecarQuery);
}

export const config = {
  // The pdf.js module worker is a public, immutable build asset. Worker module
  // requests cannot carry the Tauri sidecar header, so gating this one file
  // makes every authenticated desktop PDF load fail before parsing begins.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|pdf\\.worker\\.min\\.mjs$).*)"],
};
