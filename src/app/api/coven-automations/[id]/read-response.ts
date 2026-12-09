import { NextResponse } from "next/server";

type ReadResult = { kind: "available" | "invalid" | "expired" | "unsupported" | "unavailable" };

export function automationReadResponse(result: ReadResult) {
  const status = result.kind === "available" ? 200 : result.kind === "invalid" ? 400 : result.kind === "expired" ? 410 : 503;
  return NextResponse.json(result, { status, headers: { "Cache-Control": "no-store" } });
}

export function automationReadRoute(read: (id: string, query: URLSearchParams, signal: AbortSignal) => Promise<ReadResult>) {
  return async (request: Request, { params }: { params: Promise<{ id: string }> }) => {
    const { id } = await params;
    return automationReadResponse(await read(id, new URL(request.url).searchParams, request.signal));
  };
}
