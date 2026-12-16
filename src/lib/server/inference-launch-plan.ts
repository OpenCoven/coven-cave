import { createHash } from "node:crypto";
import {
  inferenceRouteFingerprint,
  resolveInferenceRoute,
  type InferenceRoute,
} from "../inference-routes.ts";

const firstPartyKeyRoutes = {
  codex: { provider: "openai", protocol: "openai-responses", endpoint: "https://api.openai.com/v1" },
  claude: { provider: "anthropic", protocol: "anthropic-messages", endpoint: "https://api.anthropic.com" },
} as const;

function firstPartyKeyRouteError(route: InferenceRoute): string | null {
  if (route.supportTier !== "native-byok") return null;
  const spec = route.harness === "codex" || route.harness === "claude" ? firstPartyKeyRoutes[route.harness] : undefined;
  if (!spec || route.provider !== spec.provider || route.protocol !== spec.protocol) {
    return "API-key Chat requires a supported provider and harness combination.";
  }
  if (route.runtimeProfile || route.gatewayKind || (route.endpoint && route.endpoint !== spec.endpoint)) {
    return "Select the first-party provider endpoint for API-key Chat.";
  }
  return route.credentialRef ? null : "Select a Vault credential for this Chat.";
}

export type InferenceModelRef = {
  routeId: string;
  id: string;
};

export type InferenceLaunchPlan = {
  harness: string;
  route: InferenceRoute;
  requestedModel: InferenceModelRef | null;
  launchModel: string | null;
  confirmedBy: "stream-echo" | "successful-forwarding" | "unconfirmed";
  fingerprint: string;
  resumeSafe: boolean;
  resumeReason?: "inference-route-changed";
};

type RouteBinding = {
  harness: string;
  inferenceRouteId?: string;
  hasInvalidInferenceRouteBinding?: boolean;
};

type ExistingInferenceRoute = {
  harness: string;
  inferenceRouteId?: string;
  inferenceRouteFingerprint?: string;
};

function launchFingerprint(route: InferenceRoute, translationMode: string): string {
  return createHash("sha256")
    .update(JSON.stringify([
      inferenceRouteFingerprint(route),
      translationMode,
    ]))
    .digest("hex");
}

export function resolveInferenceLaunchPlan(input: {
  routes: Record<string, InferenceRoute>;
  binding: RouteBinding;
  requestedModel: string | null;
  launchModel?: string | null;
  translationMode?: string;
  existingConversation?: ExistingInferenceRoute | null;
}):
  | { ok: true; plan: InferenceLaunchPlan }
  | {
      ok: false;
      code: "route-not-found" | "route-disabled" | "harness-mismatch" | "invalid-key-route";
      message: string;
    } {
  const resolved = resolveInferenceRoute(input.routes, input.binding);
  if (!resolved.ok) return resolved;

  const credentialError = firstPartyKeyRouteError(resolved.route);
  if (credentialError) return { ok: false, code: "invalid-key-route", message: credentialError };

  const translationMode = input.translationMode ?? "identity";
  const fingerprint = launchFingerprint(resolved.route, translationMode);
  const existing = input.existingConversation;
  let previousFingerprint: string | null = null;
  if (existing?.inferenceRouteFingerprint) {
    previousFingerprint = existing.inferenceRouteFingerprint;
  } else if (existing) {
    const previous = resolveInferenceRoute(input.routes, {
      harness: existing.harness,
      inferenceRouteId: existing.inferenceRouteId,
    });
    if (previous.ok) {
      previousFingerprint = launchFingerprint(previous.route, "identity");
    }
  }
  const resumeSafe =
    !existing ||
    (previousFingerprint !== null && previousFingerprint === fingerprint);

  return {
    ok: true,
    plan: {
      harness: resolved.route.harness,
      route: resolved.route,
      requestedModel: input.requestedModel
        ? { routeId: resolved.route.id, id: input.requestedModel }
        : null,
      launchModel: input.launchModel === undefined
        ? input.requestedModel
        : input.launchModel,
      confirmedBy: "unconfirmed",
      fingerprint,
      resumeSafe,
      ...(!resumeSafe ? { resumeReason: "inference-route-changed" as const } : {}),
    },
  };
}
