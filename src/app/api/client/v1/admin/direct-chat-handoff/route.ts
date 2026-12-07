import { NextResponse } from "next/server";
import { bindingFor, loadConfig } from "@/lib/cave-config";
import { conversationFileExists, isSafeConversationSessionId, loadConversation, saveConversation, withConversationLock } from "@/lib/cave-conversations";
import { loadProjects } from "@/lib/cave-projects";
import { assertProjectAccess, ProjectAccessDeniedError } from "@/lib/project-permissions";
import { authorizeChatProjectLaunch, ChatProjectLaunchError, projectRootPinIn } from "@/lib/server/chat-project-launch";
import { requireClientV1Admin } from "@/lib/server/client-v1/admin-auth";
import { deliverDirectChatHandoff, type DirectChatHandoff } from "@/lib/server/direct-chat-handoff";
import { validateCaveProjectRoot } from "@/lib/server/project-paths";

export const runtime = "nodejs";

function parse(value: unknown): DirectChatHandoff | null {
  if (!value || typeof value !== "object") return null;
  const { sourceSessionId, familiarId, projectId, brief } = value as Record<string, unknown>;
  if (
    typeof sourceSessionId !== "string" || !isSafeConversationSessionId(sourceSessionId) ||
    typeof familiarId !== "string" || !familiarId.trim() || familiarId.length > 240 ||
    typeof projectId !== "string" || !projectId.trim() || projectId.length > 240 ||
    typeof brief !== "string" || !brief.trim() || brief.length > 32_000
  ) return null;
  return { sourceSessionId, familiarId, projectId, brief };
}

export async function POST(req: Request) {
  const denied = requireClientV1Admin(req, { mutation: true });
  if (denied) return denied;

  const input = parse(await req.json().catch(() => null));
  if (!input) return NextResponse.json({ error: "Choose a destination and enter a brief of 1–32,000 characters." }, { status: 400 });

  try {
    const receipt = await deliverDirectChatHandoff({
      lock: withConversationLock,
      load: async (id) => {
        const conversation = await loadConversation(id);
        if (!conversation && await conversationFileExists(id)) throw new Error("Unreadable handoff transcript");
        return conversation;
      },
      save: saveConversation,
      authorize: async ({ sourceSessionId, familiarId, projectId }) => {
        const source = await loadConversation(sourceSessionId);
        if (!source || source.familiarId === familiarId) {
          throw new ChatProjectLaunchError("project_root_invalid", 400, "Choose a different familiar from an existing one-to-one chat.");
        }
        const config = await loadConfig();
        if (!Object.hasOwn(config.familiars ?? {}, familiarId)) {
          throw new ChatProjectLaunchError("project_root_invalid", 400, "Destination familiar not found.");
        }
        const projects = await loadProjects();
        const project = projects.find(({ id }) => id === projectId);
        if (!project) throw new ChatProjectLaunchError("project_not_registered", 400, "Choose a registered project.");
        const { root } = await authorizeChatProjectLaunch({
          validateProjectRoot: validateCaveProjectRoot,
          resolveProjectId: () => project.id,
          isProjectRegistered: (id) => id === project.id,
          hasProjectAccess: async (id, targetProject, surface) => {
            try {
              await assertProjectAccess({ familiarId: id }, targetProject, surface);
              return true;
            } catch (error) {
              if (error instanceof ProjectAccessDeniedError) return false;
              throw error;
            }
          },
          projectRootPin: projectRootPinIn(projects),
        }, { familiarId, projectRoot: project.root, surface: "session-launch" });
        return { root, harness: bindingFor(config, familiarId).harness };
      },
    }, input);
    return NextResponse.json(receipt);
  } catch (error) {
    if (error instanceof ChatProjectLaunchError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Cave could not verify delivery. Retry with the same brief and destination." }, { status: 500 });
  }
}
