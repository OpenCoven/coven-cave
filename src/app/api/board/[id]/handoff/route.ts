import { readJsonBody } from "@/lib/server/api-security";
import { prepareTaskHandoff } from "@/lib/cave-board";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const input = await readJsonBody<unknown>(request, 32_768);
  if (!input.ok) return input.response;
  const { id } = await params;
  const result = await prepareTaskHandoff(id, input.body);
  return Response.json(result, { status: result.status });
}
