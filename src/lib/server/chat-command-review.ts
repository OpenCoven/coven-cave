import { hostname } from "node:os";
import { isAbsolute } from "node:path";
import { loadConversation, isSafeConversationSessionId } from "../cave-conversations";
import { loadConfig, bindingFor } from "../cave-config";
import { loadProjects } from "../cave-projects";
import { parseConversationRuntime, resolveRequestedRuntime, sshHostRegistry } from "../chat-hosts";
import { canonicalPathForOverlap, overlapsCavePrivateState } from "../cave-private-state";
import { resolveActivePath } from "../conversation-tree";
import { caveHome } from "../coven-paths";
import { assertProjectAccess } from "../project-permissions";
import { bashBlockSources } from "../chat-bash-blocks.mjs";
import { assertPinnedLaunchRoot } from "./project-root-pin";
import { CommandReviewError, type CommandReview } from "./chat-command-runs";

export type CommandSelection = Pick<CommandReview, "sessionId" | "projectId" | "familiarId" | "script">;

export async function resolveCommandReview(
  selection: CommandSelection,
  platform: NodeJS.Platform = process.platform,
): Promise<CommandReview> {
  const { sessionId, projectId, familiarId, script } = selection;
  if (!isSafeConversationSessionId(sessionId) || !script || Buffer.byteLength(script) > 64 * 1024) {
    throw new CommandReviewError(400, "Command selection is invalid.");
  }
  const chat = await loadConversation(sessionId);
  if (!chat || chat.familiarId !== familiarId || chat.pendingRuntimeHandoff || (chat.origin && chat.origin !== "chat")) {
    throw new CommandReviewError(409, "The original chat is unavailable.");
  }
  const path = chat.activeLeafId ? resolveActivePath(chat.turns, chat.activeLeafId) : chat.turns;
  if (!path.some(turn => turn.role === "assistant" && bashBlockSources(turn.text).includes(script))) {
    throw new CommandReviewError(409, "The command has changed. Reopen the original reply.");
  }
  const recorded = parseConversationRuntime(chat.runtime);
  const project = (await loadProjects()).find(entry => entry.id === projectId);
  if (!project || !recorded?.cwd || !isAbsolute(recorded.cwd)) {
    throw new CommandReviewError(409, "The original project or working directory is unavailable.");
  }
  const scope = JSON.parse(chat.runtimeAccessFingerprint ?? "null");
  if (scope?.version !== 2 || scope.permissionMode !== "full") {
    throw new CommandReviewError(403, "This chat does not have verified shell access.");
  }
  await assertProjectAccess({ familiarId }, projectId, "shell");
  const config = await loadConfig();
  const binding = bindingFor(config, familiarId);
  const resolved = resolveRequestedRuntime({
    requestedHost: recorded.kind === "ssh" ? recorded.host : "local", conversationRuntime: chat.runtime,
    currentRuntime: binding.runtime,
    registry: sshHostRegistry({ remoteHosts: config.remoteHosts, familiarRuntimes: [binding.runtime, config.defaults.runtime] }),
  });
  if (!resolved.ok || !resolved.runtime || resolved.runtime.kind !== recorded.kind) {
    throw new CommandReviewError(403, "The chat host is no longer authorized.");
  }
  if (resolved.runtime.kind === "ssh") {
    if (resolved.runtime.cwd !== recorded.cwd || project.root !== recorded.cwd || resolved.runtime.host.startsWith("-")) {
      throw new CommandReviewError(403, "The remote host and project folder no longer match.");
    }
  } else {
    if (platform !== "darwin") {
      throw new CommandReviewError(409, "This computer can't keep a command inside its project yet. Commands from your phone work on a Mac or over SSH.");
    }
    assertPinnedLaunchRoot(project, recorded.cwd);
    // The command may write anywhere in this folder, so it must not hold the
    // grants, credentials and phone switches Cave keeps for itself.
    if (overlapsCavePrivateState(recorded.cwd, canonicalPathForOverlap(caveHome()))) {
      throw new CommandReviewError(403, "This project's folder contains Cave's own settings, so commands can't run there.");
    }
  }
  return { sessionId, projectId, familiarId, script, cwd: recorded.cwd, access: "write",
    host: resolved.runtime.kind === "ssh" ? resolved.runtime.host : hostname(),
    hostKind: recorded.kind, interpreter: "/bin/bash" };
}
