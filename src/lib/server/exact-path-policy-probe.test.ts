import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { verifyExactPathPolicy } from "./exact-path-policy-probe.ts";

test("native attestation requires both proof receipts, scrubs secrets and cleans only its fixtures", async () => {
  const root = await mkdtemp(path.join(tmpdir(),"cave-policy-probe-"));
  const seen: string[][] = [];
  const input = {command:"fixture-codex",fixedArgs:[],cwd:root,env:{NODE_ENV:"test" as const,PATH:process.env.PATH,HOME:root,CODEX_HOME:path.join(root,"codex"),OPENAI_API_KEY:"synthetic-secret"},filesystem:{[root]:"deny" as const},readOnly:false};
  await verifyExactPathPolicy(input,{probeRoot:root,execute:async (_command,args,settings) => {
    assert.equal(settings.env.OPENAI_API_KEY,undefined);
    assert.equal(settings.env.CODEX_HOME,input.env.CODEX_HOME);
    assert.equal(settings.env.HOME,root);
    seen.push([...args]);
    assert.ok(args.includes("sandbox"));
    assert.ok(!args.join(" ").includes("synthetic-secret"));
    return {stdout:"exact-path-policy-ok"};
  }});
  assert.equal(seen.length,2);
  assert.equal(JSON.parse(seen[1].at(-1)!).mode,"revoked");
  assert.deepEqual(await readdir(root),[]);
  await assert.rejects(verifyExactPathPolicy(input,{probeRoot:root,execute:async () => ({stdout:"not-a-receipt"})}), /could not be verified/);
  assert.deepEqual(await readdir(root),[]);
  const abort = new AbortController();abort.abort();
  await assert.rejects(verifyExactPathPolicy({...input,signal:abort.signal},{probeRoot:root,execute:async () => {throw new Error("must not execute");}}));
});
