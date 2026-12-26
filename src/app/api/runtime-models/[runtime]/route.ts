import { upstreamFetch } from "@/lib/server/upstream-fetch";
import { isVaultKeyGrantedTo, loadVaultMap, resolveVaultManagedSecret } from "@/lib/vault";
import { NextResponse } from "next/server";
import { warmHarnessSpawnPath } from "@/lib/harness-spawn-env";
import { canonicalHarnessId } from "@/lib/harness-adapters";
import { catalogForRuntime } from "@/lib/runtime-models";
import { bindingFor, loadConfig } from "@/lib/cave-config";
import { isSshRuntime } from "@/lib/familiar-runtime";
import { isValidFamiliarId } from "@/lib/server/familiar-id";
import { rejectNonLocalRequest } from "@/lib/server/api-security";
import { listRuntimeModelInventory } from "@/lib/server/runtime-model-options";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function cleanFamiliarId(value: string | null): string | null {
  const familiarId = value?.trim() ?? "";
  if (!familiarId || !isValidFamiliarId(familiarId)) {
    return null;
  }
  return familiarId;
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ runtime: string }> },
) {
  // Model inventory builds spawn environments synchronously; join the server's
  // PATH warm-up off the event loop first, or a chat open that lands before it
  // finishes runs the login shell on the loop (3.1 s measured, #5621).
  await warmHarnessSpawnPath();
  const rawRuntime = (await params).runtime;
  const runtime = canonicalHarnessId(rawRuntime);
  const catalog = catalogForRuntime(runtime);
  if (!catalog) {
    return NextResponse.json(
      { ok: false, error: "runtime not found" },
      { status: 404 },
    );
  }
  // OpenCode and Hermes provider discovery remains desktop-local. Other
  // authenticated clients can read the bounded CLI control catalog.
  const localInventoryRequest = rejectNonLocalRequest(req) === null;
  const rawFamiliarId = new URL(req.url).searchParams.get("familiarId");
  const familiarId = cleanFamiliarId(rawFamiliarId);
  if (rawFamiliarId !== null && !familiarId) {
    return NextResponse.json(
      { ok: false, error: "invalid familiar id" },
      { status: 400 },
    );
  }
  const binding = familiarId ? bindingFor(await loadConfig(), familiarId) : null;
  const remoteRuntime = new URL(req.url).searchParams.get("remote") === "true" || Boolean(binding && isSshRuntime(binding.runtime));
  let allowHermesInventory =
    runtime === "hermes" && localInventoryRequest && familiarId === null;
  if (runtime === "hermes" && localInventoryRequest && binding) {
    allowHermesInventory =
      canonicalHarnessId(binding.harness) === "hermes" &&
      !binding.hermesProfile &&
      !binding.hasInvalidHermesProfileBinding &&
      !isSshRuntime(binding.runtime);
  }
  // This endpoint is authenticated by the proxy. CLI control discovery reads
  // public model metadata without creating a thread, prompt, or tool call.
  // A conversation may retain its runtime after the familiar is rebound.
  const allowCliInventory = !remoteRuntime;
  const inventoryRestriction = remoteRuntime ? "remote-runtime"
    : (runtime === "hermes" || runtime === "opencode") && !localInventoryRequest ? "local-only"
    : runtime === "hermes" && !allowHermesInventory ? "profile-managed"
    : undefined;
  const inventory = await listRuntimeModelInventory(runtime, familiarId, {
    forceRefresh: new URL(req.url).searchParams.get("refresh") === "1",
    allowCliInventory,
    inventoryRestriction,
    allowOpenCodeInventory: runtime === "opencode" && localInventoryRequest,
    allowHermesInventory,
  });
  if (new URL(req.url).searchParams.get("credentialMode") === "api-key") {
    if (!localInventoryRequest || !familiarId || remoteRuntime || (runtime !== "codex" && runtime !== "claude")) {
      return NextResponse.json({ ok: false, error: "API-key inventory requires a local Chat runtime." }, { status: 403 });
    }
    const openai = runtime === "codex";
    const name = openai ? "OPENAI_API_KEY" : "ANTHROPIC_API_KEY";
    const entry = loadVaultMap(true)[name];
    const key = entry && isVaultKeyGrantedTo(entry, familiarId) ? resolveVaultManagedSecret(name, entry)?.trim() : undefined;
    if (!key) return NextResponse.json({ ok: false, discoveryIssue: "key-unavailable", error: "Configure the selected credential in Vault." }, { status: 409 });
    try {
      const headers = new Headers();
      if (openai) headers.set("Authorization", `Bearer ${key}`);
      else {
        headers.set("x-api-key", key);
        headers.set("anthropic-version", "2023-06-01");
      }
      const response = await upstreamFetch(openai ? "openai" : "anthropic", openai ? "https://api.openai.com/v1/models" : "https://api.anthropic.com/v1/models?limit=1000", {
        headers, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000),
      }, { retries: 0, honorCooldown: false });
      if (response.status === 401 || response.status === 403) {
        return NextResponse.json({ ok: false, discoveryIssue: "key-access-denied" }, { status: 403 });
      }
      if (response.status === 429) {
        return NextResponse.json({ ok: false, discoveryIssue: "provider-rate-limit" }, { status: 429 });
      }
      if (!response.ok) return NextResponse.json({ ok: false, error: "The provider could not list models for this key." }, { status: 502 });
      const payload = await response.json();
      if (!Array.isArray(payload?.data)) throw new Error("Invalid model list");
      const ids = new Set(payload.data.map((model: { id?: unknown } | null) => model?.id));
      const models = inventory.models.filter((model) => ids.has(model.id) || ids.has(model.id.replace(/^(openai|anthropic)\//, "")));
      return NextResponse.json({
        ...inventory, ok: true, models,
        ...(models.length ? {} : { provenance: "unavailable", availability: "unavailable", freshness: "unavailable", refreshState: "degraded", discoveryIssue: "no-models" }),
      }, { headers: { "Cache-Control": "no-store" } });
    } catch {
      return NextResponse.json({ ok: false, error: "Provider model discovery is unavailable." }, { status: 502 });
    }
  }
  return NextResponse.json({
    ok: true,
    ...inventory,
  });
}
