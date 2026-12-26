// `agy models` parsing against the 1.5.27 capture (#6851).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { cleanAgyEfforts, parseAgyModels } from "./agy-models.ts";
import { modelControlCapabilities } from "./model-control-capabilities.ts";

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "agy");
const stdout = readFileSync(path.join(fixtures, "1.5.27-models.stdout.txt"), "utf8");

test("the 1.5.27 list folds into families with their own efforts", () => {
  const families = parseAgyModels(stdout);
  assert.deepEqual(families.map((family) => [family.id, family.label, family.efforts.join(",")]), [
    ["gemini-4-neon", "Gemini 4 Neon", "low,medium,high,xhigh"],
    ["gemini-4-carbon", "Gemini 4 Carbon", "low,medium,high"],
    ["gemini-4-hydrogen", "Gemini 4 Hydrogen", "low,medium,high,xhigh"],
    ["gemini-pro-orchestrator-neon", "Orchestrator (Neon)", ""],
    ["gemini-pro-orchestrator", "Orchestrator (Carbon)", ""],
    ["gemini-pro-orchestrator-argon", "Orchestrator (Argon)", ""],
    ["claude-opus-5-5", "Claude Opus 5.5", "low,medium,high"],
    ["claude-sonnet-5-5", "Claude Sonnet 5.5", "low,medium,high"],
  ]);
});

test("unsafe, blank and progress lines are skipped", () => {
  const families = parseAgyModels([
    "Fetching available models...",
    "",
    "../../etc/passwd\tEvil",
    "gemini-9-test-max\tGemini 9 Test (Max)\u001b[31m",
    "gemini-9-test-none\tGemini 9 Test (None)",
    "gemini-9-test-max\tduplicate",
    "  spaced-model  ",
  ].join("\r\n"));
  assert.deepEqual(families, [
    { id: "gemini-9-test", label: "Gemini 9 Test", efforts: ["none", "max"] },
    { id: "spaced-model", label: "spaced-model", efforts: [] },
  ]);
});

test("a signed-out or empty listing yields no families", () => {
  assert.deepEqual(parseAgyModels(""), []);
  assert.deepEqual(
    parseAgyModels(readFileSync(path.join(fixtures, "1.5.27-models-signed-out.stderr.txt"), "utf8")),
    [],
  );
});

test("efforts from an untrusted source keep only known levels, in order", () => {
  assert.deepEqual(cleanAgyEfforts(["max", "turbo", "low", 3]), ["low", "max"]);
  assert.equal(cleanAgyEfforts("low"), undefined);
});

test("the effort control offers only the selected family's efforts", () => {
  const models = parseAgyModels(stdout);
  const values = (model: string | null) =>
    modelControlCapabilities("agy", model, { models })
      .flatMap((capability) => capability.values.map((value) => value.value));
  assert.deepEqual(values("gemini-4-neon"), ["low", "medium", "high", "xhigh"]);
  assert.deepEqual(values("gemini-4-carbon"), ["low", "medium", "high"]);
  // A legacy suffixed id resolves to its family.
  assert.deepEqual(values("gemini-4-carbon-low"), ["low", "medium", "high"]);
  assert.deepEqual(values("google/claude-opus-5-5"), ["low", "medium", "high"]);
  // No effort for an orchestrator, the runtime default or an unlisted id.
  assert.deepEqual(values("gemini-pro-orchestrator"), []);
  assert.deepEqual(values(null), []);
  assert.deepEqual(values("gemini-5-unknown"), []);
  // Without the live list there is nothing to offer.
  assert.deepEqual(modelControlCapabilities("agy", "gemini-4-neon"), []);
  const [capability] = modelControlCapabilities("agy", "gemini-4-neon", { models });
  assert.equal(capability?.delivery, "runtime-cli");
  assert.equal(capability?.parameter, "--effort");
  assert.equal(capability?.values.at(-1)?.label, "Extra high");
});
