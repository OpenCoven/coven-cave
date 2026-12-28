import assert from "node:assert/strict";
import test from "node:test";
import { toolRequestFacts, toolResultPreview, toolResultView } from "./tool-result.ts";

const envelope = (text: string, extra: object = {}) => JSON.stringify({ content: [{ type: "text", text }], ...extra });
const view = (output: string, category: Parameters<typeof toolResultView>[1]["category"] = "mcp", status: Parameters<typeof toolResultView>[1]["status"] = "ok") =>
  toolResultView(output, { category, status });

test("a connected tool's one-sentence reply reads as that sentence", () => {
  const result = view(envelope("Completion summary received.", { _meta: "[withheld provider state]" }));
  assert.deepEqual(result.blocks, [{ kind: "message", text: "Completion summary received." }]);
  assert.equal(result.withheld, true);
  assert.equal(result.reshaped, true);
  assert.equal(result.text, "Completion summary received.");
});

test("a bare list of text items is unwrapped too, and several items keep their order", () => {
  const result = view(JSON.stringify([{ type: "text", text: "First." }, { type: "text", text: "Second." }]));
  assert.deepEqual(result.blocks, [{ kind: "message", text: "First.\n\nSecond." }]);
});

test("JSON inside a wrapper becomes fields", () => {
  const [block] = view(envelope(JSON.stringify({ id: "COR-114", url: "https://linear.app/x/COR-114", created: true }))).blocks;
  assert.equal(block?.kind, "fields");
  assert.deepEqual(block?.kind === "fields" && block.facts.map((fact) => [fact.label, fact.value.kind]), [["URL", "url"], ["ID", "text"], ["Created", "flag"]]);
});

test("wrapper fields that carry data are shown, never dropped", () => {
  const { blocks } = view(envelope("Found 2.", { structuredContent: { total: 2 }, isError: false }));
  assert.deepEqual(blocks.map((block) => block.kind), ["message", "fields"]);
  assert.match(JSON.stringify(blocks[1]), /Structured content/);
  assert.equal(view(envelope("Same", { structuredContent: null })).blocks.length, 1);
  assert.equal(view(envelope('{"total":2}', { structuredContent: { total: 2 } })).blocks.length, 1, "a structured copy of the same data isn't repeated");
});

test("a failure the row's status doesn't mention stays in view", () => {
  const failed = envelope("No such page.", { isError: true });
  assert.match(JSON.stringify(view(failed).blocks), /Is error/);
  assert.equal(toolResultView(failed, { category: "mcp", status: "error" }).blocks.length, 1);
});

test("a wrapper holding anything but text is not unwrapped", () => {
  const output = JSON.stringify({ content: [{ type: "text", text: "See image" }, { type: "image", data: "aGk=", mimeType: "image/png" }] });
  const { blocks } = view(output);
  assert.match(JSON.stringify(blocks), /mimeType/);
});

test("ordinary data that happens to have a content field isn't a wrapper", () => {
  const { blocks } = view(JSON.stringify({ content: "# Title\n\nBody", path: "/a.md" }));
  assert.equal(blocks[0]?.kind, "fields");
  assert.match(JSON.stringify(blocks), /# Title/);
});

test("command and file output stays monospaced; a short failure reads as a sentence", () => {
  assert.deepEqual(view(" M notes.md", "shell").blocks, [{ kind: "code", text: " M notes.md" }]);
  assert.deepEqual(view("The user rejected permission.", "shell", "rejected").blocks, [{ kind: "message", text: "The user rejected permission." }]);
  assert.equal(view("line one\nline two", "shell", "error").blocks[0]?.kind, "code");
});

test("text that depends on its spacing stays code", () => {
  for (const text of ["a\tb\nc\td", "root\n  child", "| a | b |\n| 1 | 2 |", "--- a/x\n+++ b/x", "x".repeat(2_000)]) {
    assert.equal(view(text).blocks[0]?.kind, "code", text.slice(0, 20));
  }
});

test("JSON with no better form is pretty-printed", () => {
  assert.deepEqual(view("[1,[2]]").blocks, [{ kind: "code", text: "[\n  1,\n  [\n    2\n  ]\n]", lang: "json" }]);
});

test("an empty wrapper has nothing to show, and says so by returning no blocks", () => {
  assert.deepEqual(view(JSON.stringify({ content: [] })).blocks, []);
  assert.deepEqual(view(envelope("  ")).blocks, []);
  assert.deepEqual(view("{}").blocks, [{ kind: "code", text: "{}", lang: "json" }]);
});

test("hidden provider data counts wherever it sits, and only the exact marker does", () => {
  assert.equal(view(JSON.stringify({ a: 1, inner: { signature: "[withheld provider state]" } })).withheld, true);
  const quoted = view(JSON.stringify({ note: "it printed [withheld provider state] twice" }));
  assert.equal(quoted.withheld, false);
  assert.match(JSON.stringify(quoted.blocks), /twice/);
});

test("request values take the form that suits them", () => {
  const { facts } = toolRequestFacts(JSON.stringify({
    title: "Track blocked connectivity", labels: ["network", "p1"], notify: false, limit: 3, file_path: "/repo/a.ts",
    url: "https://example.com/a", details: { team: "Core", estimate: 3 }, rows: [{ a: 1 }], command: "ls -la",
  }))!;
  const kinds = Object.fromEntries(facts.map((fact) => [fact.key, fact.value.kind]));
  assert.deepEqual(kinds, { title: "text", labels: "tags", notify: "flag", limit: "number", file_path: "path", url: "url", details: "fields", rows: "code", command: "command" });
});

test("only web addresses become links", () => {
  for (const value of ["javascript:alert(1)", "file:///etc/passwd", "https://", "see https://example.com", "www.example.com"]) {
    assert.equal(toolRequestFacts(JSON.stringify({ url: value }))!.facts[0]!.value.kind, "text", value);
  }
});

test("a request that isn't an object has no fields", () => {
  for (const input of [undefined, "", "ls -la", "[1]", '{"cut": "of']) assert.equal(toolRequestFacts(input), null);
});

test("a closed row previews a short reply or the reason a call failed", () => {
  const preview = (output: string | undefined, category: Parameters<typeof toolResultPreview>[1]["category"], status: Parameters<typeof toolResultPreview>[1]["status"]) => toolResultPreview(output, { category, status });
  assert.equal(preview(envelope("Completion summary received."), "mcp", "ok"), "Completion summary received.");
  assert.equal(preview("Exit code 128\nfatal: could not resolve host\nmore", "shell", "error"), "fatal: could not resolve host");
  assert.equal(preview("Exit code 1", "shell", "error"), "Exit code 1");
  assert.equal(preview("✓ a\n✓ b", "shell", "ok"), "");
  assert.equal(preview(JSON.stringify({ id: 1 }), "mcp", "ok"), "");
  assert.equal(preview("partial", "mcp", "running"), "");
  assert.equal(preview(undefined, "mcp", "ok"), "");
  assert.equal(preview("x".repeat(9_000), "mcp", "error"), "");
  assert.equal(preview(`${"word ".repeat(60)}`, "mcp", "ok").length, 140);
});
