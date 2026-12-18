import { NextResponse } from "next/server";

import { resolveSecret } from "@/lib/vault";
import { readJsonBody } from "@/lib/server/api-security";
import { requestGeminiImage, requestOpenAIImage } from "@/lib/server/image-provider-request";
import { bindingFor, loadConfig } from "@/lib/cave-config";
import {
  resolveImageGeneration,
  type FamiliarImageGenSettings,
} from "@/lib/image-generation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** DALL·E 3's documented prompt ceiling — the strictest of the providers. */
const MAX_PROMPT_CHARS = 4000;

/**
 * POST /api/images/generate — generate one image for the `/image` chat command.
 *
 * Body: { prompt: string; familiarId?: string; model?: string; size?: string;
 *         quality?: string }
 * Provider/model/size/quality resolve through the familiar's Brain-tab image
 * settings (imageProvider/imageModel/imageSize/imageQuality on its
 * cave-config binding), with request fields as one-shot overrides and the
 * connected chat model steering the provider when nothing is pinned
 * (see src/lib/image-generation.ts). Returns
 * { ok: true, dataUrl, mime, provider, model, size, quality? } — the client
 * renders it inline and persists it as a turn attachment.
 */
export async function POST(req: Request) {
  const parsed = await readJsonBody<{
    prompt?: string;
    familiarId?: string;
    model?: string;
    size?: string;
    quality?: string;
  }>(req, 32 * 1024);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt) {
    return NextResponse.json(
      { ok: false, error: "missing_prompt", hint: "Describe the image to generate." },
      { status: 400 },
    );
  }
  if (prompt.length > MAX_PROMPT_CHARS) {
    return NextResponse.json(
      { ok: false, error: "prompt_too_long", hint: `Keep the prompt under ${MAX_PROMPT_CHARS} characters.` },
      { status: 400 },
    );
  }

  const familiarId = typeof body.familiarId === "string" ? body.familiarId.trim() : "";
  let settings: FamiliarImageGenSettings | null = null;
  let connectedModel = "";
  try {
    const config = await loadConfig();
    if (familiarId && Object.hasOwn(config.familiars ?? {}, familiarId)) {
      const binding = bindingFor(config, familiarId);
      settings = {
        imageProvider: binding.imageProvider,
        imageModel: binding.imageModel,
        imageSize: binding.imageSize,
        imageQuality: binding.imageQuality,
      };
      connectedModel = binding.model || config.defaults.model;
    } else {
      connectedModel = config.defaults.model;
    }
  } catch {
    /* config unreadable — provider resolution falls back to available keys */
  }

  const resolved = resolveImageGeneration(settings, connectedModel, resolveSecret, {
    model: typeof body.model === "string" ? body.model : undefined,
    size: typeof body.size === "string" ? body.size : undefined,
    quality: typeof body.quality === "string" ? body.quality : undefined,
  });

  if (!resolved.ok) {
    if (resolved.reason === "disabled") {
      return NextResponse.json(
        {
          ok: false,
          error: "image_generation_disabled",
          hint: "Image generation is turned off for this familiar — enable it in Familiar Studio → Brain.",
        },
        { status: 400 },
      );
    }
    return NextResponse.json(
      {
        ok: false,
        error: "vault_key_unresolved",
        missingKey: resolved.missingKey,
        hint: `Set ${resolved.missingKey} in Vault settings to generate images.`,
      },
      { status: 400 },
    );
  }

  const { apiKey, provider, model, size, quality } = resolved;
  // GPT Image returns base64 natively. DALL·E needs the response format in the request.
  const isGptImage = model.toLowerCase().startsWith("gpt-image");
  const result = provider === "openai"
    ? await requestOpenAIImage(apiKey, {
        model, prompt, n: 1,
        ...(size ? { size } : {}),
        ...(quality ? { quality } : {}),
        ...(isGptImage ? { output_format: "webp" } : { response_format: "b64_json" }),
      })
    : await requestGeminiImage(apiKey, model, prompt, /^\d+:\d+$/.test(size) ? size : "1:1", true);
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error, providerMessage: result.providerMessage },
      { status: 502 },
    );
  }

  const { b64, declaredMime } = result.image;
  const mime = declaredMime ?? (provider === "openai" && isGptImage ? "image/webp" : "image/png");
  return NextResponse.json({
    ok: true,
    dataUrl: `data:${mime};base64,${b64}`,
    mime,
    provider: resolved.provider,
    model: resolved.model,
    size: resolved.size,
    ...(resolved.quality ? { quality: resolved.quality } : {}),
  });
}
