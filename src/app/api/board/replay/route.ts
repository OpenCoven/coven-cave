import { loadProjectReplay } from "@/lib/cave-board";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const project = params.get("project");
  if (!(project && !params.has("unassigned")) && !(project === null && params.get("unassigned") === "1")) {
    return Response.json({ error: "Select one project or unassigned work." }, { status: 400 });
  }
  const headers = { "Cache-Control": "private, no-store" };
  try {
    return Response.json({ stream: await loadProjectReplay(project) }, { headers });
  } catch {
    return Response.json({ error: "Board history could not be verified." }, { status: 503, headers });
  }
}
