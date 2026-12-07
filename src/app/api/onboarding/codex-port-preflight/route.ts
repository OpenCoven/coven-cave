import { NextResponse } from "next/server";
import {
  CODEX_OAUTH_PORT,
  preflightCodexOAuthPort,
} from "@/lib/server/codex-oauth-port";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Probe the Codex OAuth callback port and report its availability or holder.
 * Existing processes remain untouched: descriptor text cannot establish
 * ownership or staleness. Keep POST for the existing onboarding API contract.
 */
export async function POST(request?: Request) {
  const outcome = await preflightCodexOAuthPort({ signal: request?.signal });

  switch (outcome.kind) {
    case "port-free":
      return NextResponse.json({
        ok: true,
        outcome: "port-free",
        port: CODEX_OAUTH_PORT,
        message: `Port ${CODEX_OAUTH_PORT} is already free. You can run \`codex login\` now.`,
      });
    case "cleared-stale-codex":
      return NextResponse.json({
        ok: true,
        outcome: "cleared-stale-codex",
        port: CODEX_OAUTH_PORT,
        killedPid: outcome.killedPid,
        // Never expose arbitrary process arguments or filesystem paths.
        descriptor: "",
        message: `Cleared a stale codex process (pid ${outcome.killedPid}) that was holding port ${CODEX_OAUTH_PORT}. You can run \`codex login\` now.`,
      });
    case "held-by-other":
      return NextResponse.json(
        {
          ok: false,
          outcome: "held-by-other",
          port: CODEX_OAUTH_PORT,
          pid: outcome.pid,
          // Never expose arbitrary process arguments or filesystem paths.
          descriptor: "",
          message: `Port ${CODEX_OAUTH_PORT} is held by pid ${outcome.pid}; its ownership and staleness are unverified. The process was left running. Run \`lsof -i tcp:${CODEX_OAUTH_PORT}\` to investigate, then either stop that process or retry once it is gone.`,
        },
        { status: 409 },
      );
    case "held-unknown":
      return NextResponse.json(
        {
          ok: false,
          outcome: "held-unknown",
          port: CODEX_OAUTH_PORT,
          message: `Port ${CODEX_OAUTH_PORT} is held but we could not identify the process (lsof missing or ambiguous). Run \`lsof -i tcp:${CODEX_OAUTH_PORT}\` to investigate, then retry.`,
        },
        { status: 409 },
      );
  }
}
