# MCP doctor — debugging the cave's MCP catalog

The cave lists MCP servers in two places, both in the familiar's **Connectors**
tab: what its runtime has connected (`GET /api/mcp/servers`, read from the
runtime's own settings) and the **Directory** fed by the marketplace registry at `marketplace/exports/mcp/mcp.json`. The
registry alone says nothing about whether an entry would actually work on this
machine — the MCP doctor closes that gap.

## What it checks

`GET /api/mcp/health` runs `src/lib/mcp-doctor.ts` over every registry entry
and returns one honest verdict per server:

| status         | meaning                                                                                                        |
| -------------- | -------------------------------------------------------------------------------------------------------------- |
| `ready`        | remote (`http`/`sse`) endpoint answered a real JSON-RPC `initialize` probe, or the stdio launcher (`npx`, `uvx`, `docker`, …) is installed and nothing else is required |
| `needs-config` | the entry references `${PLACEHOLDER}` values (env keys, connection strings, roots) the user must supply first — nothing can be probed until then |
| `unavailable`  | the endpoint did not respond, or the stdio launcher is not installed on the machine running the cave server     |

Each result carries a `detail` line and `requires`: the *names* of unmet
placeholders. Values are never read, echoed, or stored, and the doctor never
spawns a server process — stdio verification is launcher + configuration
readiness, by design (spawning ~40 `npx`/`uvx` processes from a route would
not be acceptable).

## Where it surfaces

The route is for debugging the whole catalog from a terminal. In Cave, one
server is checked at the moment it is connected, or with **Check again** on its
row: `src/lib/server/mcp-check.ts` starts it (or calls it), asks for its tools
and stops it. That happens only for a server a person has chosen, and only from
Cave's own window (`src/lib/server/mcp-access.ts`).

Connecting saves a server in the runtime's own settings, for every familiar on
that runtime. Cave changes Claude Code, Codex and Copilot settings through their
own commands (`src/lib/server/mcp-runtimes.ts`); for the others it copies the
setup and names the file it belongs in. Keys are sent privately, never on a
command line. Copilot has no private way to take one, so a server that needs a
key is copied there too.

## Debugging from a terminal

```bash
curl -s http://127.0.0.1:3000/api/mcp/health | jq '.servers[] | select(.status != "ready")'
```

Typical fixes:

- `needs-config` — export the named `${PLACEHOLDER}` values in the environment
  of the runtime that launches the server (the familiar's harness config, not
  the cave), e.g. `GITHUB_PAT`, `COVEN_MCP_FILESYSTEM_ROOT`.
- `unavailable` (stdio) — install the launcher (`npm i -g`/`uv`/`docker`/…)
  on the machine running the cave server.
- `unavailable` (remote) — endpoint outage or network/proxy issue; the probe
  timeout is 5s per endpoint.

The doctor's probe is `checkMcpEndpoint` in `src/lib/endpoint-validators.ts`,
shared with the marketplace's per-plugin **validate endpoint** action.
