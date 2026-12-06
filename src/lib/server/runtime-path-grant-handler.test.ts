import assert from "node:assert/strict";
import { test } from "node:test";
import { runtimePathGrantHandler } from "./runtime-path-grant-handler.ts";
import type { PathGrantSnapshot } from "../runtime-path-grants.ts";

test("only a direct trusted human can change an owned Charm conversation", async () => {
  const calls: string[] = [];
  const grant: PathGrantSnapshot = { familiarId:"charm",sessionId:"session-a",revision:null,paths:[] };
  const handler = runtimePathGrantHandler({
    trusted: async req => req.headers.get("x-test-human") === "yes" ? null : Response.json({ok:false},{status:403}),
    ownsConversation: async (session, familiar) => session === "session-a" && familiar === "charm",
    load: async () => grant,
    save: async () => { calls.push("persist"); return grant; },
    stop: () => calls.push("stop"),
  });
  const send = (data: unknown, human = true) => handler(new Request("http://localhost/api/runtime-path-grants", {method:"POST",headers:human ? {"x-test-human":"yes"} : {},body:JSON.stringify(data)}));
  assert.equal((await handler(new Request("http://localhost/api/runtime-path-grants", {method:"POST",headers:{"x-test-human":"yes"},body:"{"}))).status,400);
  const valid = {targetFamiliarId:"charm",sessionId:"session-a",enabled:true,expectedRevision:null};
  assert.equal((await send(valid,false)).status,403);
  assert.equal((await send({...valid,familiarId:"charm"})).status,403);
  assert.equal((await send({...valid,claimedHumanApproval:true})).status,403);
  assert.equal((await send({...valid,sessionId:"other-session"})).status,404);
  assert.equal((await send({...valid,targetFamiliarId:"cody"})).status,400);
  assert.equal((await send({...valid,expectedRevision:undefined})).status,400);
  assert.deepEqual(calls,[]);
  assert.equal((await send(valid)).status,200);
  assert.deepEqual(calls,["persist","stop"]);
  assert.equal((await send({...valid,enabled:false})).status,200);
  assert.deepEqual(calls,["persist","stop","persist","stop"]);
});

test("failed persistence never stops another run or reports a grant", async () => {
  let stopped=false;
  const handler=runtimePathGrantHandler({trusted:async()=>null,ownsConversation:async()=>true,load:async()=>{throw new Error("unused");},save:async()=>{throw new Error("synthetic secret must not escape");},stop:()=>{stopped=true;}});
  const response=await handler(new Request("http://localhost/api/runtime-path-grants",{method:"POST",body:JSON.stringify({targetFamiliarId:"charm",sessionId:"thread-a",enabled:false,expectedRevision:null})}));
  assert.equal(response.status,503);
  assert.ok(!(await response.text()).includes("synthetic secret"));
  assert.equal(stopped,false);
});
