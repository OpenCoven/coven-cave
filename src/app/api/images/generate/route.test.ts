// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const route = readFileSync(new URL("./route.ts", import.meta.url), "utf8");
const providerRequest = readFileSync(new URL("../../../../lib/server/image-provider-request.ts", import.meta.url), "utf8");

assert.match(route, /export async function POST\(req: Request\)/, "images route should expose POST");
assert.match(
  route,
  /resolveImageGeneration\(settings, connectedModel, resolveSecret/,
  "images route should resolve provider/model/size through the shared lib + vault",
);
assert.match(route, /bindingFor\(config, familiarId\)/, "images route should read the familiar's Brain-tab image settings");
assert.match(route, /config\.defaults\.model/, "images route should fall back to the workspace default model");
assert.match(route, /image_generation_disabled/, "an 'off' provider must return a structured error");
assert.match(route, /vault_key_unresolved/, "missing key must return a structured hint, not a bare 500");
assert.match(route, /missing_prompt/, "POST should validate the prompt");
assert.match(route, /prompt_too_long/, "POST should bound the prompt length");
assert.match(route, /status:\s*502/, "provider failures should surface as 502");
assert.match(route, /requestOpenAIImage\(apiKey,/, "images route should delegate OpenAI decoding");
assert.match(route, /requestGeminiImage\(apiKey, model, prompt,/, "images route should delegate Gemini decoding");
assert.match(providerRequest, /b64_json/, "shared OpenAI decoding should read the base64 payload");
assert.match(providerRequest, /bytesBase64Encoded/, "shared Gemini decoding should read the base64 payload");
assert.match(route, /output_format:\s*"webp"/, "gpt-image models should request compact webp output");
assert.match(providerRequest, /parameters:\s*\{ sampleCount: 1, aspectRatio \}/, "Gemini request should carry the aspect ratio");
assert.match(route, /dataUrl:\s*`data:\$\{mime\};base64,/, "success payload should carry a renderable data URL");
assert.doesNotMatch(route + providerRequest, /console\.(log|error|warn)/, "images route must not log (key safety)");

console.log("images generate route.test.ts: ok");
