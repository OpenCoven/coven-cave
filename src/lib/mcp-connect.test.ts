import assert from "node:assert/strict";
import { test } from "node:test";
import {
  codexEntry,
  hasPrivateValues,
  mcpRuntimeFor,
  missingValues,
  parseServerInput,
  serverSetupText,
  serverSpecProblem,
  splitCommandLine,
  withValues,
} from "./mcp-connect.ts";

const spec = (text: string) => {
  const parsed = parseServerInput(text);
  assert.ok(parsed.spec, parsed.error);
  return parsed.spec;
};

test("a command is split like a shell would, without expanding anything", () => {
  assert.deepEqual(splitCommandLine(`npx -y "my server" --root '/a b' c\\ d`), ["npx", "-y", "my server", "--root", "/a b", "c d"]);
  assert.deepEqual(splitCommandLine(`C:\\tools\\server.exe --name ""`), ["C:\\tools\\server.exe", "--name", ""]);
  assert.deepEqual(splitCommandLine("run $(whoami) `id` ; echo"), ["run", "$(whoami)", "`id`", ";", "echo"]);
  assert.deepEqual(splitCommandLine("docker run \\\n  -i image"), ["docker", "run", "-i", "image"]);
  assert.equal(splitCommandLine(`npx "open`), null);
});

test("a link, a command, setup code and a vendor's add line all work", () => {
  assert.deepEqual(spec("https://mcp.linear.app/mcp"), { name: "linear", url: "https://mcp.linear.app/mcp", transport: "http" });
  assert.equal(spec("https://docs.mcp.cloudflare.com/sse").transport, "sse");
  assert.deepEqual(spec("uvx --from elevenlabs-mcp==0.12.2 elevenlabs-mcp"), {
    name: "elevenlabs", command: "uvx", args: ["--from", "elevenlabs-mcp==0.12.2", "elevenlabs-mcp"],
  });
  const json = { command: "npx", args: ["-y", "tavily-mcp"], env: { TAVILY_API_KEY: "${TAVILY_API_KEY}" } };
  const wanted = { name: "tavily", ...json };
  assert.deepEqual(spec(JSON.stringify({ mcpServers: { tavily: json } })), wanted);
  assert.deepEqual(spec("```json\n" + JSON.stringify({ tavily: json }) + "\n```"), wanted);
  assert.deepEqual(spec(`"tavily": ${JSON.stringify(json)},`), wanted, "a fragment copied out of a larger file");
  assert.deepEqual(spec(JSON.stringify(json)), wanted);
  assert.deepEqual(spec("claude mcp add --transport http sentry https://mcp.sentry.dev/mcp"), {
    name: "sentry", url: "https://mcp.sentry.dev/mcp", transport: "http",
  });
  assert.deepEqual(spec('claude mcp add docs https://example.org/mcp --header "Authorization: Bearer ${TOKEN}"').headers, {
    Authorization: "Bearer ${TOKEN}",
  });
  assert.deepEqual(spec("claude mcp add my-server -e API_KEY=a=b -- node server.js --port 1"), {
    name: "my-server", command: "node", args: ["server.js", "--port", "1"], env: { API_KEY: "a=b" },
  });
  assert.deepEqual(spec("codex mcp add docs --url https://example.org/mcp"), { name: "docs", url: "https://example.org/mcp", transport: "http" });
  assert.deepEqual(spec(`claude mcp add-json docs '{"type":"http","url":"https://example.org/mcp"}'`), {
    name: "docs", url: "https://example.org/mcp", transport: "http",
  });
  assert.deepEqual(spec("$ API_KEY=x npx thing-mcp"), { name: "thing", command: "npx", args: ["thing-mcp"], env: { API_KEY: "x" } });
});

test("names are short and readable", () => {
  const names = {
    "npx -y @modelcontextprotocol/server-filesystem@2.4.2 /work": "filesystem",
    "npx @playwright/mcp@0.0.86": "playwright",
    "uvx mcp-server-git": "git",
    "https://learn.microsoft.com/api/mcp": "microsoft",
    "https://mcp.vercel.com": "vercel",
    "node /srv/tools/notes.js": "notes",
    "docker run -i --rm hashicorp/terraform-mcp-server:1.4.1": "terraform",
  };
  for (const [input, name] of Object.entries(names)) assert.equal(spec(input).name, name, input);
});

test("what can't be read says why", () => {
  assert.match(parseServerInput("").error!, /Paste a link/);
  assert.match(parseServerInput('{"mcpServers": {').error!, /isn't complete/);
  assert.match(parseServerInput('{"theme":"dark"}').error!, /no server/);
  assert.match(parseServerInput(JSON.stringify({ mcpServers: { a: { command: "a" }, b: { command: "b" } } })).error!, /2 servers/);
  assert.match(parseServerInput(`npx "x`).error!, /never closed/);
  assert.match(parseServerInput("claude mcp add --client-id abc docs https://example.org").error!, /--client-id/);
});

test("missing keys are asked for by name, and values stay plain text", () => {
  const server = spec(JSON.stringify({
    x: { command: "npx", args: ["x", "--dsn", "${DSN}"], env: { A_KEY: "${A_KEY}", B_KEY: "", C_KEY: "<your key>", D: "kept" } },
  }));
  assert.deepEqual(missingValues(server).sort(), ["A_KEY", "B_KEY", "C_KEY", "DSN"]);
  assert.match(serverSpecProblem(server)!, /^Add /);
  const filled = withValues(server, { A_KEY: "a$1", B_KEY: "b", C_KEY: " c ", DSN: "pg://h; echo hi" });
  assert.deepEqual(filled.env, { A_KEY: "a$1", B_KEY: "b", C_KEY: "c", D: "kept" });
  assert.deepEqual(filled.args, ["x", "--dsn", "pg://h; echo hi"]);
  assert.equal(serverSpecProblem(filled), null);
  assert.equal(hasPrivateValues(filled), true);
});

test("a name, link or value that could change something else is refused", () => {
  for (const name of ["", "a.b", "../x", "-s", "a b", 'x"]']) assert.ok(serverSpecProblem({ name, command: "npx" }), name);
  assert.ok(serverSpecProblem({ name: "a", url: "file:///etc/hosts" }));
  assert.ok(serverSpecProblem({ name: "a", url: "https://me:pw@example.org" }));
  assert.ok(serverSpecProblem({ name: "a", command: "npx", env: { "A-B": "x" } }));
  assert.ok(serverSpecProblem({ name: "a", command: "npx", env: { A: "x\ny" } }));
  assert.ok(serverSpecProblem({ name: "a", command: "npx", url: "https://example.org" }));
  assert.equal(serverSpecProblem({ name: "a", command: "npx" }), null);
});

test("each runtime gets its own format", () => {
  const server = { name: "docs", command: "node", args: ["app.js"], env: { KEY: 'a"b' } };
  assert.equal(
    serverSetupText("codex", server).text,
    '[mcp_servers."docs"]\ncommand = "node"\nargs = ["app.js"]\nenv = { "KEY" = "a\\"b" }',
  );
  assert.deepEqual(JSON.parse(serverSetupText("claude", server).text), {
    mcpServers: { docs: { type: "stdio", command: "node", args: ["app.js"], env: { KEY: 'a"b' } } },
  });
  assert.deepEqual(codexEntry({ name: "d", url: "https://example.org", headers: { A: "b" } }), {
    url: "https://example.org", http_headers: { A: "b" },
  });
  assert.deepEqual(["claude", "codex-ollama", "copilot", "hermes", null].map(mcpRuntimeFor), ["claude", "codex", "copilot", null, null]);
});
