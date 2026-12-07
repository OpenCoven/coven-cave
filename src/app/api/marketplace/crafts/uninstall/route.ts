import { rejectNonLocalRequest } from "@/lib/server/api-security";
import { applyCraftTransaction } from "../craft-transaction-route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  const forbidden = rejectNonLocalRequest(req);
  if (forbidden) return forbidden;
  return applyCraftTransaction(req, "uninstall");
}
