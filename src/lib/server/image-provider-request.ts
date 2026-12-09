import type { ImageGenProvider } from "../image-generation.ts";
import { upstreamFetch } from "./upstream-fetch.ts";

const OPENAI_IMAGES_URL = "https://api.openai.com/v1/images/generations";
const GEMINI_IMAGES_URL_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
// Rendering is slow. The deadline catches a stalled provider connection.
const GENERATION_TIMEOUT_MS = 60_000;

type ProviderImage = { b64?: string; declaredMime?: string };
type ProviderResult =
  | { ok: true; image: ProviderImage & { b64: string } }
  | {
      ok: false;
      error: "provider_unreachable" | "provider_generation_failed" | "provider_empty_image";
      providerMessage?: string;
    };

async function requestImage<Payload>(
  provider: ImageGenProvider,
  url: string,
  authorization: Record<string, string>,
  body: Record<string, unknown>,
  readImage: (payload: Payload) => ProviderImage,
): Promise<ProviderResult> {
  let response: Response;
  try {
    response = await upstreamFetch(provider, url, {
      method: "POST",
      headers: { ...authorization, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }, { timeoutMs: GENERATION_TIMEOUT_MS });
  } catch (error) {
    const providerMessage = error instanceof Error ? error.message : String(error);
    return { ok: false, error: "provider_unreachable", providerMessage };
  }

  if (!response.ok) {
    let providerMessage = `${response.status} ${response.statusText}`;
    try {
      const payload = (await response.json()) as { error?: { message?: string } };
      if (payload.error?.message) providerMessage = payload.error.message;
    } catch {
      // Keep the HTTP status line for an unreadable or non-JSON response.
    }
    return { ok: false, error: "provider_generation_failed", providerMessage };
  }

  let image: ProviderImage;
  try {
    image = readImage((await response.json()) as Payload);
  } catch {
    return { ok: false, error: "provider_empty_image" };
  }
  if (!image.b64) return { ok: false, error: "provider_empty_image" };
  return { ok: true, image: { ...image, b64: image.b64 } };
}

export function requestOpenAIImage(apiKey: string, body: Record<string, unknown>): Promise<ProviderResult> {
  return requestImage("openai", OPENAI_IMAGES_URL, { Authorization: `Bearer ${apiKey}` }, body,
    (payload: { data?: Array<{ b64_json?: string }> }) => ({ b64: payload.data?.[0]?.b64_json }));
}

export function requestGeminiImage(
  apiKey: string,
  model: string,
  prompt: string,
  aspectRatio: string,
  readDeclaredMime = false,
): Promise<ProviderResult> {
  return requestImage("gemini", `${GEMINI_IMAGES_URL_BASE}/${model}:predict`, { "x-goog-api-key": apiKey }, {
    instances: [{ prompt }],
    parameters: { sampleCount: 1, aspectRatio },
  }, (payload: { predictions?: Array<{ bytesBase64Encoded?: string; mimeType?: string }> }) => {
    const prediction = payload.predictions?.[0];
    return {
      b64: prediction?.bytesBase64Encoded,
      declaredMime: readDeclaredMime ? prediction?.mimeType || undefined : undefined,
    };
  });
}
