import { NextResponse } from "next/server";

import { resolveSecret } from "@/lib/vault";
import { readJsonBody, rejectNonLocalRequest } from "@/lib/server/api-security";
import { requestGeminiImage, requestOpenAIImage } from "@/lib/server/image-provider-request";
import { loadConfig } from "@/lib/cave-config";
import { buildProjectIconPrompt } from "@/lib/project-icon-prompt";
import { resolveIconImageProvider } from "@/lib/project-icon-image-provider";
import { validateProviderIconImage } from "@/lib/server/project-icon-image";
import { projectIconRateLimiter } from "@/lib/server/project-icon-rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// ProjectAvatar renders at 16–28px — low quality webp keeps payloads far
// under the 2MB avatar-store cap while staying crisp at tile size.
const OPENAI_IMAGE_OPTIONS = { size: "1024x1024", quality: "low", output_format: "webp" } as const;

/**
 * POST /api/projects/icon — generate a distinct AI icon for a project.
 *
 * Body: { name: string; root: string; variant?: number; model?: string }
 * The image provider follows the connected model of the selected runtime:
 * `model` in the body (a chat's effective model) wins, else the configured
 * default model. OpenAI-namespaced models render through GPT Image 2.5 Flare,
 * Gemini-namespaced models through Imagen; providers without an image API
 * fall back to whichever image-capable vault key resolves.
 * Returns { ok: true, dataUrl, mime, provider } on success; the client
 * persists the image through the existing project-image store so it renders
 * everywhere chats show a ProjectAvatar.
 */
export async function POST(req: Request) {
  const forbidden = rejectNonLocalRequest(req);
  if (forbidden) return forbidden;

  const parsed = await readJsonBody<{
    name?: string;
    root?: string;
    variant?: number;
    model?: string;
  }>(req, 16 * 1024);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  const name = typeof body.name === "string" ? body.name.trim() : "";
  const root = typeof body.root === "string" ? body.root.trim() : "";
  if (!name || !root) {
    return NextResponse.json(
      { ok: false, error: "missing_fields", hint: "name and root are required" },
      { status: 400 },
    );
  }

  let connectedModel = typeof body.model === "string" ? body.model.trim() : "";
  if (!connectedModel) {
    try {
      const config = await loadConfig();
      connectedModel = config.defaults.model;
    } catch {
      /* config unreadable — provider resolution falls back to available keys */
    }
  }

  const resolved = resolveIconImageProvider(connectedModel, resolveSecret);
  if (!resolved.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: "vault_key_unresolved",
        missingKey: resolved.missingKey,
        hint: `Set ${resolved.missingKey} in Vault settings to generate project icons.`,
      },
      { status: 400 },
    );
  }

  // Charge only a request that is otherwise ready to call a paid provider.
  // Invalid input and a missing vault key remain free and repairable.
  const budget = projectIconRateLimiter.consume(root);
  if (!budget.allowed) {
    const wait = `${budget.retryAfterSeconds} ${budget.retryAfterSeconds === 1 ? "second" : "seconds"}`;
    return NextResponse.json(
      {
        ok: false,
        error: "rate_limited",
        retryAfterSeconds: budget.retryAfterSeconds,
        hint: `Try again in ${wait}.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(budget.retryAfterSeconds) },
      },
    );
  }

  const prompt = buildProjectIconPrompt({
    name,
    root,
    variant: typeof body.variant === "number" ? body.variant : Date.now(),
  });

  const { apiKey, provider, model } = resolved;
  const result = provider === "openai"
    ? await requestOpenAIImage(apiKey, { model, prompt, n: 1, ...OPENAI_IMAGE_OPTIONS })
    : await requestGeminiImage(apiKey, model, prompt, "1:1");
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error, providerMessage: result.providerMessage },
      { status: 502 },
    );
  }

  // The provider's bytes are untrusted: sniffed by magic number, bounded, and
  // re-encoded to one canonical format before they can reach the avatar store.
  const validated = await validateProviderIconImage(result.image.b64);
  if (!validated.ok) {
    return NextResponse.json({ ok: false, error: validated.reason }, { status: 502 });
  }

  return NextResponse.json({
    ok: true,
    dataUrl: validated.dataUrl,
    mime: validated.mime,
    provider: resolved.provider,
  });
}
