import { NextResponse } from "next/server";
import { loadConfig } from "@/lib/cave-config";
import { OmnigentClient, OmnigentError } from "./client";
import { isOmnigentFleetActive, resolveOmnigentBaseUrl } from "./token";

const readers = {
  agents: (client: OmnigentClient) => client.listAgents(),
  hosts: (client: OmnigentClient) => client.listHosts(),
  sessions: (client: OmnigentClient) => client.listSessions(40),
};

export async function readOmnigentFleet(kind: keyof typeof readers) {
  const config = await loadConfig();
  // Confirm the Vault key and explicit fleet opt-in before resolving the URL or credentials.
  if (!isOmnigentFleetActive(config.omnigent)) {
    return NextResponse.json(
      { ok: false, error: "Omnigent fleet is not enabled (Settings → Daemon)" },
      { status: 400 },
    );
  }
  const baseUrl = resolveOmnigentBaseUrl(config.omnigent.baseUrl);
  if (!baseUrl) {
    return NextResponse.json(
      { ok: false, error: "Omnigent server URL is not configured (OMNIGENT_SERVER_URL)" },
      { status: 400 },
    );
  }

  try {
    const client = await OmnigentClient.fromBaseUrl(baseUrl);
    const entries = await readers[kind](client);
    return NextResponse.json({ ok: true, [kind]: entries, baseUrl: client.baseUrl, authMode: client.authMode });
  } catch (err) {
    if (err instanceof OmnigentError) {
      return NextResponse.json(
        { ok: false, error: err.message, detail: err.body },
        { status: err.status >= 400 && err.status < 600 ? err.status : 502 },
      );
    }
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : `${kind} failed` },
      { status: 502 },
    );
  }
}
