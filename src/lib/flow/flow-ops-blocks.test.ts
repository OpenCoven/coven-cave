import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { sliceFlowOpsBlocks } from "./flow-ops-blocks.ts";
import { parseFlowOpsPayload } from "./flow-ops.ts";

const parsedOf = (raw: string) => parseFlowOpsPayload(raw);

const BLOCK = [
  "```coven:flow-ops",
  JSON.stringify({ flow_id: "draft-1", ops: [{ op: "set_name", name: "Digest" }] }),
  "```",
].join("\n");

test("plain text passes through untouched", () => {
  assert.deepEqual(sliceFlowOpsBlocks("Hello there"), { pieces: [{ kind: "text", text: "Hello there" }], pending: false });
});

test("a complete block becomes a parsed piece between prose", () => {
  const { pieces, pending } = sliceFlowOpsBlocks(`I'll name it.\n\n${BLOCK}\n\nDone.`);
  assert.equal(pending, false);
  assert.deepEqual(pieces.map((piece) => piece.kind), ["text", "flow-ops", "text"]);
  const block = pieces[1];
  assert.ok(block.kind === "flow-ops");
  if (block.kind === "flow-ops") {
    const parsed = parsedOf(block.raw);
    assert.ok(parsed.ok && parsed.payload.ops[0].op === "set_name");
    assert.equal(block.ordinal, 0);
  }
  assert.equal(pieces[2].kind === "text" && pieces[2].text, "\nDone.");
});

test("two blocks get increasing ordinals", () => {
  const { pieces } = sliceFlowOpsBlocks(`${BLOCK}\nThen:\n${BLOCK}`);
  const ordinals = pieces.flatMap((piece) => (piece.kind === "flow-ops" ? [piece.ordinal] : []));
  assert.deepEqual(ordinals, [0, 1]);
});

test("an unclosed block at the tail is hidden while streaming", () => {
  const partial = "Adding a step now.\n```coven:flow-ops\n{\"flow_id\":\"draft-1\",\"ops\":[{\"op\":\"add";
  const { pieces, pending } = sliceFlowOpsBlocks(partial);
  assert.equal(pending, true);
  assert.deepEqual(pieces, [{ kind: "text", text: "Adding a step now.\n" }]);
});

test("a flow-ops fence inside another code fence stays literal", () => {
  const example = ["Here is the format:", "````md", BLOCK, "````"].join("\n");
  const { pieces, pending } = sliceFlowOpsBlocks(example);
  assert.equal(pending, false);
  assert.deepEqual(pieces, [{ kind: "text", text: example }]);
});

test("malformed JSON is surfaced with its error rather than dropped", () => {
  const { pieces } = sliceFlowOpsBlocks("```coven:flow-ops\n{oops}\n```");
  assert.equal(pieces.length, 1);
  const block = pieces[0];
  assert.ok(block.kind === "flow-ops");
  const parsed = block.kind === "flow-ops" ? parsedOf(block.raw) : null;
  assert.ok(parsed && !parsed.ok);
  if (parsed && !parsed.ok) assert.match(parsed.error, /valid JSON/);
});

test("longer closing fences and CRLF line endings close the block", () => {
  const crlf = "````coven:flow-ops\r\n{\"flow_id\":\"d\",\"ops\":[{\"op\":\"set_name\",\"name\":\"A\"}]}\r\n`````\r\nafter";
  const { pieces } = sliceFlowOpsBlocks(crlf);
  assert.deepEqual(pieces.map((piece) => piece.kind), ["flow-ops", "text"]);
  assert.ok(pieces[0].kind === "flow-ops" && parsedOf(pieces[0].raw).ok);
});

test("the chat-side splitter stays free of the node catalog", () => {
  const source = readFileSync(new URL("./flow-ops-blocks.ts", import.meta.url), "utf8");
  const imports = [...source.matchAll(/from "([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(imports, ["./flow-ops-fence.ts"]);
});
