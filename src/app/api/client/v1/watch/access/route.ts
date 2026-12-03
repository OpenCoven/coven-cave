import { chargeClientV1AuthFailure, clientV1BearerFrom, CLIENT_V1_WATCH_SCOPE } from "@/lib/server/client-v1/read-guard.ts";
import { clientV1ErrorResponse, clientV1RateLimitResponse, clientV1SuccessResponse } from "@/lib/server/client-v1/responses.ts";
import { getClientV1Runtime, type ClientV1Runtime } from "@/lib/server/client-v1/runtime.ts";
import { LOCAL_PEER_HEADER } from "@/proxy-helpers.ts";

export const dynamic = "force-dynamic";

export function createClientV1WatchAccessGetHandler(clientV1: ClientV1Runtime) {
  return async function clientV1WatchAccessGet(request: Request): Promise<Response> {
    return clientV1.authority.handle({
      operation: "watch.access.read",
      request,
      invoke: async request => {
        const stamp = request.headers.get(LOCAL_PEER_HEADER);
        if (!clientV1.authenticator.isTrustedLoopback(stamp)) {
          return clientV1ErrorResponse("unauthorized", "Unauthorized.");
        }
        const auth = await clientV1.authenticator.requireScope({
          bearer: clientV1BearerFrom(request),
          scope: CLIENT_V1_WATCH_SCOPE,
        });
        if (!auth.ok) return chargeClientV1AuthFailure(clientV1, auth, stamp!);
        const budget = clientV1.rateLimiter.consumeAuthenticated(auth.credential.id);
        if (!budget.allowed) return clientV1RateLimitResponse(budget);
        if (new URL(request.url).search) {
          return clientV1ErrorResponse("invalid_request", "Watch access takes no query parameters.");
        }
        return clientV1SuccessResponse(
          { access: true, scope: CLIENT_V1_WATCH_SCOPE },
          { headers: { "Cache-Control": "no-store" } },
        );
      },
    });
  };
}

export async function GET(request: Request): Promise<Response> {
  return createClientV1WatchAccessGetHandler(getClientV1Runtime())(request);
}
