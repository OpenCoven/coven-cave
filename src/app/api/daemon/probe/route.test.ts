import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { probeDaemonUrl } from "../../../../lib/server/daemon-probe.ts";

test("probe helper accepts a stubbed daemon caller for route-level outcomes", async () => {
  const result = await probeDaemonUrl("http://hub.tailnet:8787", {
    call: async () => ({
      ok: false,
      status: 503,
      data: null,
      error: "maintenance",
    }),
    now: () => 5,
  });
  assert.equal(result.reachable, false);
  assert.equal(result.reason, "hub unhealthy: maintenance");
});

test("probe rejects a bearer-protected remote HTTP hub before calling it", async () => {
  let calls = 0;
  const result = await probeDaemonUrl(
    "http://hub.example.test:8787/?coven_access_token=v1.signed",
    {
      call: async () => {
        calls += 1;
        return { ok: true, status: 200, data: { ok: true } };
      },
      now: () => 5,
    },
  );

  assert.equal(calls, 0);
  assert.equal(result.reachable, false);
  assert.match(result.reason ?? "", /HTTPS|secure transport/i);
});

const route = readFileSync(new URL("./route.ts", import.meta.url), "utf8");
assert.match(route, /export const runtime = "nodejs"/);
assert.match(route, /export const dynamic = "force-dynamic"/);
assert.match(
  route,
  /probeDaemonUrl\(url, \{ diagnostics \}\)/,
  "the route passes its correlation context into the health probe",
);
assert.match(route, /invalid hub URL/);
