import { readOmnigentFleet } from "@/lib/omnigent/read-fleet";
import { rejectNonLocalRequest } from "@/lib/server/api-security";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/omnigent/agents — catalog agents (GET /v1/agents). */
export async function GET(req: Request) {
  const forbidden = rejectNonLocalRequest(req);
  if (forbidden) return forbidden;

  return readOmnigentFleet("agents");
}
