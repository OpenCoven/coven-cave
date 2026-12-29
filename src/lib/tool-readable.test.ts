// @ts-nocheck
import assert from "node:assert/strict";

const { humaniseKey, orderedToolEntries, toolFieldLabel, toolValueKind, prettyToolOutput } = await import("./tool-readable.ts");

// ── humaniseKey: snake/kebab/camel → Title case with acronym fixups ──────────
{
  assert.equal(humaniseKey("file_path"), "File path");
  assert.equal(humaniseKey("newString"), "New string");
  assert.equal(humaniseKey("output-mode"), "Output mode");
  assert.equal(humaniseKey("url"), "URL");
  assert.equal(humaniseKey("api_url"), "API URL");
  assert.equal(humaniseKey("notebook_id"), "Notebook ID");
  assert.equal(humaniseKey(""), "");
}

// ── The most identifying keys lead; names and kinds suit the value ───────────
{
  assert.deepEqual(orderedToolEntries({ limit: 100, other: 1, file_path: "/a.ts" }).map(([key]) => key), ["file_path", "limit", "other"]);
  assert.deepEqual(["file_path", "old_string", "new_string", "url", "team_id"].map(toolFieldLabel), ["File", "Find", "Replace with", "URL", "Team ID"]);
  assert.equal(toolValueKind("file_path", "/a.ts"), "path");
  assert.equal(toolValueKind("old_string", "const a = 1"), "code");
  assert.equal(toolValueKind("command", "ls -la"), "command");
  assert.equal(toolValueKind("home", "https://example.com/x"), "url");
  assert.equal(toolValueKind("limit", 100), "number");
  assert.equal(toolValueKind("todos", [{ id: 1 }]), "json");
}

// ── prettyToolOutput: pretty-print JSON output, pass through the rest ────────
{
  assert.equal(prettyToolOutput('{"a":1,"b":2}'), '{\n  "a": 1,\n  "b": 2\n}');
  assert.equal(prettyToolOutput('[1,2]'), "[\n  1,\n  2\n]");
  // Non-JSON text passes through verbatim.
  assert.equal(prettyToolOutput("plain log line"), "plain log line");
  // Malformed JSON-ish text is left alone.
  assert.equal(prettyToolOutput("{not json"), "{not json");
  assert.equal(prettyToolOutput(""), "");
  assert.equal(prettyToolOutput(null), "");
}

console.log("tool-readable.test.ts passed");
