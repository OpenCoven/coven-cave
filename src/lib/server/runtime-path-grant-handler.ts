import { RuntimePathGrantError, type PathGrantSnapshot } from "../runtime-path-grants.ts";

type Dependencies = {
  trusted: (req: Request) => Promise<Response | null>;
  ownsConversation: (sessionId: string, familiarId: string) => Promise<boolean>;
  load: (familiarId: string, sessionId: string) => Promise<PathGrantSnapshot>;
  save: (input: { familiarId: string; sessionId: string; enabled: boolean; expectedRevision: string | null }) => Promise<PathGrantSnapshot>;
  stop: (sessionId: string) => unknown;
};
export function runtimePathGrantHandler(deps: Dependencies) {
  return async (req: Request): Promise<Response> => {
    const denied = await deps.trusted(req);
    if (denied) return denied;
    let payload: Record<string, unknown>;
    try { payload = req.method === "GET" ? Object.fromEntries(new URL(req.url).searchParams) : await req.json(); }
    catch { return Response.json({ ok: false, error: "invalid JSON body." }, { status: 400 }); }
    if (!payload || typeof payload !== "object" || payload.familiarId != null || payload.proposedBy != null || payload.claimedHumanApproval != null) {
      return Response.json({ ok: false, error: "Grant changes must be confirmed directly by the human." }, { status: 403 });
    }
    const familiarId = payload.targetFamiliarId;
    const sessionId = payload.sessionId;
    if (familiarId !== "charm" || typeof sessionId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(sessionId)) {
      return Response.json({ ok: false, error: "Choose an existing Charm conversation." }, { status: 400 });
    }
    if (!await deps.ownsConversation(sessionId, familiarId)) return Response.json({ ok: false, error: "Conversation not found." }, { status: 404 });
    try {
      if (req.method === "GET") return Response.json({ ok: true, grant: await deps.load(familiarId, sessionId) });
      if (typeof payload.enabled !== "boolean" || !(payload.expectedRevision === null || typeof payload.expectedRevision === "string")) {
        return Response.json({ ok: false, error: "enabled and expectedRevision are required." }, { status: 400 });
      }
      const grant = await deps.save({ familiarId, sessionId, enabled: payload.enabled, expectedRevision: payload.expectedRevision });
      // The admitted run is registered before its async launch preparation.
      // A change stops both a running native child and setup still in flight.
      deps.stop(sessionId);
      return Response.json({ ok: true, grant });
    } catch (error) {
      return Response.json({ ok: false, error: error instanceof RuntimePathGrantError ? error.message : "Runtime path access could not be saved." }, { status: error instanceof RuntimePathGrantError ? error.status : 503 });
    }
  };
}
