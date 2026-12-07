import { observeTaskClaim } from "@/lib/cave-board";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const input: unknown = await request.json().catch(() => null);
  const result = await observeTaskClaim(id, input);
  return Response.json(result, { status: result.status });
}
