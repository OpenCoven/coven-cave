import assert from "node:assert/strict";
import test from "node:test";
import { toolCommand, toolRequestFacts, toolResultPreview, toolResultView } from "./tool-result.ts";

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

test("a wrapper holding a kind Cave doesn't know is not unwrapped", () => {
  const output = JSON.stringify({ content: [{ type: "text", text: "Listen" }, { type: "audio", data: "aGk=", mimeType: "audio/wav" }] });
  assert.match(JSON.stringify(view(output).blocks), /mimeType/);
});

test("ordinary data that happens to have a content field isn't a wrapper", () => {
  const { blocks } = view(JSON.stringify({ content: "# Title\n\nBody", path: "/a.md" }));
  assert.equal(blocks[0]?.kind, "fields");
  assert.match(JSON.stringify(blocks), /# Title/);
});

test("command and file output stays monospaced; a short failure reads as a sentence", () => {
  assert.deepEqual(view(" M notes.md", "shell").blocks, [{ kind: "terminal", command: "", exitCode: null, output: " M notes.md", focusLine: undefined }]);
  assert.deepEqual(view("The user rejected permission.", "shell", "rejected").blocks, [{ kind: "message", text: "The user rejected permission." }]);
  assert.equal(view("line one\nline two", "shell", "error").blocks[0]?.kind, "terminal");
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
    url: "https://example.com/a", details: { team: "Core", estimate: 3 }, rows: [{ a: 1 }, { a: 2 }], command: "ls -la",
  }))!;
  const kinds = Object.fromEntries(facts.map((fact) => [fact.key, fact.value.kind]));
  assert.deepEqual(kinds, { title: "text", labels: "tags", notify: "flag", limit: "number", file_path: "path", url: "url", details: "fields", rows: "table", command: "command" });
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

// ── Part 2: tables, commands, failures, pictures and files ────────────────────
const lines = (count: number, at: number, text: string) => Array.from({ length: count }, (_, index) => (index === at ? text : `step ${index}`)).join("\n");

test("a list of records is a table, on its own or inside an object", () => {
  const issues = [{ url: "https://example.com/1", number: 1, title: "One", open: true, user: { login: "a" } }, { number: 2, title: "Two", url: "https://example.com/2" }];
  const [block] = view(JSON.stringify(issues)).blocks;
  assert.equal(block?.kind, "table");
  if (block?.kind !== "table") return;
  assert.deepEqual(block.table.columns.map((column) => column.label), ["Number", "Title", "Open", "URL"]);
  assert.equal(block.table.more, 1, "a nested field is counted, not dropped silently");
  assert.equal(block.table.rows.length, 2);
  assert.ok(block.table.rows[1]!.includes(null), "a missing value is an empty cell");
  const [fields] = view(JSON.stringify({ total_count: 2, items: issues })).blocks;
  assert.equal(fields?.kind === "fields" && fields.facts.find((fact) => fact.key === "items")?.value.kind, "table");
});

test("a wide table keeps the columns that identify a row", () => {
  const row = (n: number) => ({ a: n, b: n, c: n, d: n, e: n, f: n, g: n, title: `T${n}`, status: "open" });
  const [block] = view(JSON.stringify([row(1), row(2)])).blocks;
  assert.ok(block?.kind === "table");
  const keys = block.table.columns.map((column) => column.key);
  assert.equal(keys.length, 6);
  assert.ok(keys.includes("title") && keys.includes("status"));
  assert.equal(block.table.more, 3);
});

test("one record in a list reads as its fields, and mixed lists stay code", () => {
  assert.equal(view('[{"id":"a"}]').blocks[0]?.kind, "fields");
  assert.equal(view('[{"id":"a"},3]').blocks[0]?.kind, "code");
  assert.equal(view("[]").blocks[0]?.kind, "code");
});

test("a command's exit line becomes its exit code, however the runtime writes it", () => {
  for (const [output, status, code] of [
    ["built\n<shellId: 12 completed with exit code 0>", "ok", 0],
    ["built\n<shellId: guard-red-1 completed with exit code 1>", "ok", 1],
    ["built\n<exited with exit code 2>", "ok", 2],
    ["built\n[exited with code 0]", "ok", 0],
    ["Exit code 128\nbuilt", "error", 128],
  ] as const) {
    const [block] = view(output, "shell", status).blocks;
    assert.deepEqual(block?.kind === "terminal" && [block.exitCode, block.output], [code, "built"], output);
  }
  const printed = view("Exit code 3\nbuilt", "shell").blocks[0];
  assert.deepEqual(printed?.kind === "terminal" && [printed.exitCode, printed.output], [null, "Exit code 3\nbuilt"], "a command's own words aren't taken for the runtime's");
  const forged = view("<exited with exit code 0>\nx\n<exited with exit code 9>", "shell").blocks[0];
  assert.equal(forged?.kind === "terminal" && forged.exitCode, 9, "the runtime's line is the last one");
});

test("a terminal drops colour codes, keeps columns, and is empty when nothing was printed", () => {
  const colour = view("\u001b[32m  ok\u001b[0m\n  a   b", "shell").blocks[0];
  assert.equal(colour?.kind === "terminal" && colour.output, "  ok\n  a   b");
  const silent = view("<exited with exit code 0>", "shell").blocks[0];
  assert.equal(silent?.kind === "terminal" && silent.output, "");
});

test("a command that prints JSON shows the data under its terminal line", () => {
  const { blocks } = view('[{"id":1,"name":"a"},{"id":2,"name":"b"}]\n<exited with exit code 0>', "shell");
  assert.deepEqual(blocks.map((block) => block.kind), ["terminal", "table"]);
  assert.equal(blocks[0]?.kind === "terminal" && blocks[0].output, null);
});

test("a refused command isn't drawn as one that ran", () => {
  assert.equal(view("The user said no.", "shell", "rejected").blocks[0]?.kind, "message");
  assert.equal(view("Sandbox is off", "shell", "error").blocks[0]?.kind, "message");
});

test("a longer failed log leads with its error and opens there", () => {
  for (const reason of ["fatal: unable to access", "src/a.ts(3,1): error TS2322: Type", "error[E0308]: mismatched types", "ValueError: bad input", "Uncaught app.db.TimeoutException: late", "sh: pnpx: command not found", "AssertionError [ERR_ASSERTION]: no"]) {
    const { blocks } = view(`${lines(30, 20, reason)}\n<exited with exit code 1>`, "shell");
    assert.deepEqual(blocks.map((block) => block.kind), ["error", "terminal"], reason);
    assert.equal(blocks[0]?.kind === "error" && blocks[0].text, reason);
    assert.equal(blocks[1]?.kind === "terminal" && blocks[1].focusLine, 21);
  }
  assert.equal(view(lines(30, 20, "error: no"), "mcp", "error").blocks[0]?.kind, "error");
});

test("an error word in a command that worked is only output", () => {
  assert.deepEqual(view(`${lines(30, 20, "error: handled")}\n<exited with exit code 0>`, "shell").blocks.map((block) => block.kind), ["terminal"]);
  assert.deepEqual(view(`${lines(30, 20, "0 errors, 2 warnings")}\n<exited with exit code 1>`, "shell").blocks.map((block) => block.kind), ["terminal"]);
});

test("a closed row names the reason, or the exit code of a command called a success", () => {
  const preview = (output: string, status: "ok" | "error" = "ok") => toolResultPreview(output, { category: "shell", status });
  assert.equal(preview("a\nfatal: no host\n<exited with exit code 128>"), "fatal: no host");
  assert.equal(preview("<shellId: 4 completed with exit code 1>"), "Exit code 1");
  assert.equal(preview("fine\n<exited with exit code 0>"), "");
  assert.equal(preview("Exit code 1\nfirst\nerror: second", "error"), "error: second");
});

test("pictures are shown only from whole, safe image data", () => {
  const image = (extra: object) => view(JSON.stringify({ content: [{ type: "text", text: "Here" }, { type: "image", ...extra }] })).blocks;
  assert.deepEqual(image({ data: "aGk=", mimeType: "image/png" }).map((block) => block.kind), ["message", "images"]);
  assert.deepEqual(image({ source: { type: "base64", media_type: "image/webp", data: "aGk=" } }).map((block) => block.kind), ["message", "images"]);
  assert.deepEqual(image({ data: "aGk=", mimeType: "image/svg+xml" }).map((block) => block.kind), ["message", "note"]);
  assert.deepEqual(image({ data: "https://example.com/a.png", mimeType: "image/png" }).map((block) => block.kind), ["message", "note"]);
  assert.deepEqual(view(`{"type":"image","data":"${"A".repeat(2000)}\n[tool payload truncated]`, "read").blocks.map((block) => block.kind), ["note"]);
});

test("links and files a tool points at are listed, and only safe ones can open", () => {
  const link = (uri: string) => ({ type: "resource_link", uri, name: "Report" });
  const { blocks } = view(JSON.stringify({ content: [link("https://example.com/r"), link("file:///repo/a%20b.md"), link("javascript:alert(1)")] }));
  assert.deepEqual(blocks[0]?.kind === "files" && blocks[0].files.map(({ url, path }) => [url, path]), [["https://example.com/r", undefined], [undefined, "/repo/a b.md"], [undefined, undefined]]);
  assert.deepEqual(view("/repo/a.ts\n/repo/b.ts", "search").blocks.map((block) => block.kind), ["files"]);
  assert.deepEqual(view("/repo/a.ts:3: hit", "search").blocks.map((block) => block.kind), ["code"]);
});

test("a result the server cut short says so and drops the marker", () => {
  const result = view("a\n  b\n[tool payload truncated]", "read");
  assert.equal(result.cut, true);
  assert.equal(result.text, "a\n  b");
  assert.equal(view("a").cut, false);
});

test("a shell call's command comes from its arguments", () => {
  assert.equal(toolCommand('{"command":"ls -la"}'), "ls -la");
  assert.equal(toolCommand("ls"), "ls");
  assert.equal(toolCommand('{"shellId":"4"}'), "");
});

test("hostile output can't make the error search slow", () => {
  const started = performance.now();
  for (const text of ["a.".repeat(4_000), " ".repeat(8_000), "x:1".repeat(2_600), "Error".repeat(1_600), "<shellId: ".repeat(800)]) {
    view(`one\ntwo\nthree\n${text}\n<exited with exit code 1>`, "shell");
  }
  assert.ok(performance.now() - started < 1_000);
});

const TOO_LARGE = "[tool payload omitted: disclosure limit exceeded]";
const NOT_CHECKED = "[tool payload omitted: could not safely inspect]";

test("a result Cave held back is Cave's note, never the tool's own words (#6064)", () => {
  for (const [note, reason] of [[TOO_LARGE, "too-large"], [NOT_CHECKED, "not-checked"]] as const) {
    const result = view(note, "shell");
    assert.equal(result.heldBack, reason);
    assert.deepEqual([result.blocks, result.text, result.reshaped], [[], "", false]);
    assert.equal(toolResultPreview(note, { category: "shell", status: "ok" }), "Result not shown");
    assert.equal(toolCommand(note), "", "a request held back names no command");
  }
  assert.equal(view(`The log says ${TOO_LARGE}`).heldBack, null, "only the whole note counts");
});
