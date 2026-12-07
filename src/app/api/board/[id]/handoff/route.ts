import { prepareTaskHandoff } from "@/lib/cave-board";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const result = await prepareTaskHandoff(id, await request.json().catch(() => null));
  return Response.json(result, { status: result.status });
}
