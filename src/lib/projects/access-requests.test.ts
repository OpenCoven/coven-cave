// @ts-nocheck
import { test } from "node:test";
import assert from "node:assert/strict";

import { AccessOpRefusal, runAccessOp } from "./access-requests.ts";

function recorder(response) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method, body: JSON.parse(init.body) });
    return response;
  };
  return { calls, fetchImpl };
}

const ok = () => new Response(JSON.stringify({ ok: true }), { status: 200 });

test("a grant upserts the familiar's own level with POST", async () => {
  const { calls, fetchImpl } = recorder(ok());
  await runAccessOp("nova", { projectId: "repo-cave", op: "grant", access: "write" }, fetchImpl);
  assert.deepEqual(calls, [
    {
      url: "/api/project-grants",
      method: "POST",
      body: { targetFamiliarId: "nova", projectId: "repo-cave", access: "write" },
    },
  ]);
});

test("a revoke removes the grant with DELETE and sends no level", async () => {
  const { calls, fetchImpl } = recorder(ok());
  await runAccessOp("nova", { projectId: "repo-cave", op: "revoke" }, fetchImpl);
  assert.deepEqual(calls, [
    { url: "/api/project-grants", method: "DELETE", body: { targetFamiliarId: "nova", projectId: "repo-cave" } },
  ]);
});

test("a private-state refusal surfaces the server's own sentence", async () => {
  const refused = new Response(
    JSON.stringify({ ok: false, code: "cave_private_state_write", error: "This folder holds Cave’s private state." }),
    { status: 409, headers: { "content-type": "application/json" } },
  );
  const { fetchImpl } = recorder(refused);
  await assert.rejects(
    runAccessOp("nova", { projectId: "ws-nova", op: "grant", access: "write" }, fetchImpl),
    (error) => error instanceof AccessOpRefusal && error.message.length > 0,
  );
});

test("any other failure is a plain error that carries the status", async () => {
  const { fetchImpl } = recorder(new Response("nope", { status: 500 }));
  await assert.rejects(
    runAccessOp("nova", { projectId: "repo-cave", op: "revoke" }, fetchImpl),
    (error) => !(error instanceof AccessOpRefusal) && error.message === "500",
  );
});
