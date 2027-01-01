import { test } from "node:test";
import assert from "node:assert/strict";

import { AccessOpRefusal, StaleAccessError, runAccessOp } from "./access-requests.ts";

function recorder(response: Response) {
  const calls: { url: string; method: string | undefined; body: Record<string, unknown> }[] = [];
  const fetchImpl: typeof fetch = async (url, init) => {
    calls.push({ url: String(url), method: init?.method, body: JSON.parse(String(init?.body)) });
    return response;
  };
  return { calls, fetchImpl };
}

const ok = () => new Response(JSON.stringify({ ok: true }), { status: 200 });

test("a grant upserts the familiar's own level with POST", async () => {
  const { calls, fetchImpl } = recorder(ok());
  await runAccessOp("nova", { projectId: "repo-cave", op: "grant", access: "write" }, "read", fetchImpl);
  assert.deepEqual(calls, [
    {
      url: "/api/project-grants",
      method: "POST",
      body: { expectedAccess: "read", targetFamiliarId: "nova", projectId: "repo-cave", access: "write" },
    },
  ]);
});

test("a revoke removes the grant with DELETE and sends no level", async () => {
  const { calls, fetchImpl } = recorder(ok());
  await runAccessOp("nova", { projectId: "repo-cave", op: "revoke" }, "write", fetchImpl);
  assert.deepEqual(calls, [
    {
      url: "/api/project-grants",
      method: "DELETE",
      body: { expectedAccess: "write", targetFamiliarId: "nova", projectId: "repo-cave" },
    },
  ]);
});

test("a familiar with no grant yet sends expectedAccess: null", async () => {
  const { calls, fetchImpl } = recorder(ok());
  await runAccessOp("nova", { projectId: "repo-new", op: "grant", access: "read" }, null, fetchImpl);
  assert.equal(calls[0].body.expectedAccess, null);
  assert.ok(Object.hasOwn(calls[0].body, "expectedAccess"), "null is sent, not left out: leaving it out skips the check");
});

test("a private-state refusal surfaces the server's own sentence", async () => {
  const refused = new Response(
    JSON.stringify({ ok: false, code: "cave_private_state_write", error: "This folder holds Cave’s private state." }),
    { status: 409, headers: { "content-type": "application/json" } },
  );
  const { fetchImpl } = recorder(refused);
  await assert.rejects(
    runAccessOp("nova", { projectId: "ws-nova", op: "grant", access: "write" }, null, fetchImpl),
    (error) => error instanceof AccessOpRefusal && error.message === "This folder holds Cave’s private state.",
  );
});

test("a grant changed since it was read is a stale refusal, not a private-state one", async () => {
  const stale = new Response(
    JSON.stringify({ ok: false, code: "grant_changed", error: "This familiar's access to the project changed after it was shown.", current: "write" }),
    { status: 409, headers: { "content-type": "application/json" } },
  );
  const { fetchImpl } = recorder(stale);
  await assert.rejects(
    runAccessOp("nova", { projectId: "repo-cave", op: "grant", access: "read" }, null, fetchImpl),
    (error) => error instanceof StaleAccessError && !(error instanceof AccessOpRefusal),
  );
});

test("any other failure is a plain error that carries the status", async () => {
  const { fetchImpl } = recorder(new Response("nope", { status: 500 }));
  await assert.rejects(
    runAccessOp("nova", { projectId: "repo-cave", op: "revoke" }, "read", fetchImpl),
    (error) => error instanceof Error && !(error instanceof AccessOpRefusal) && !(error instanceof StaleAccessError) && error.message === "500",
  );
});
