import type { ChatModelState } from "./chat-model-state.ts";
import { runtimeDisplayLabel } from "./harness-adapters.ts";
import { modelLabel } from "./model-label.ts";
import type { RuntimeModelOption } from "./runtime-models.ts";

/** What Cave did about a saved model this chat's runtime can't run (#7192). */
export function modelReplacementMessage(
  state: Pick<ChatModelState, "harness" | "effectiveModel" | "replacedModel">,
  models: readonly RuntimeModelOption[] = [],
): string | null {
  if (!state.replacedModel) return null;
  const runtime = runtimeDisplayLabel(state.harness);
  const label = (id: string) => models.find((option) => option.id === id)?.label ?? modelLabel(id);
  const saved = state.replacedModel.model ? modelLabel(state.replacedModel.model) : "The saved model";
  const current = state.effectiveModel ? label(state.effectiveModel) : `${runtime}’s default model`;
  return `${saved} can’t run on ${runtime}, so this chat now uses ${current}.`;
}
