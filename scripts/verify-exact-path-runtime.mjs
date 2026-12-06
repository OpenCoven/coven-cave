// Operator-run native qualification. Uses synthetic fixtures only, no model,
// authentication request, credential reads, or persistent permission changes.
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir, release, arch } from "node:os";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
const scratch = await mkdtemp(path.join(tmpdir(), "cave-exact-native-"));
process.env.COVEN_HOME = path.join(scratch, "coven-home");
process.env.COVEN_CAVE_HOME = path.join(process.env.COVEN_HOME, "cave");
const { buildExactPathCodexPolicy, checkCodexProfileConfig } = await import("../src/lib/server/exact-path-codex-policy.ts");
const { loadPathGrant, setPathGrant, assertPathGrantCurrent, xAccountPaths } = await import("../src/lib/runtime-path-grants.ts");
const { verifyExactPathPolicy } = await import("../src/lib/server/exact-path-policy-probe.ts");
const { codexLaunchCommand } = await import("../src/lib/codex-bin.ts");
const { discoverCachedCodexRuntime, codexProbeEnv } = await import("../src/lib/codex-compatibility.ts");
const workspace = path.join(scratch, "workspace");
await mkdir(workspace, {recursive:true});
await mkdir(process.env.COVEN_CAVE_HOME, {recursive:true});
const launch = codexLaunchCommand();
const report = await discoverCachedCodexRuntime({command:launch.command,fixedArgs:launch.fixedArgs},undefined,codexProbeEnv(process.env));
const sourceRoot=fileURLToPath(new URL("..",import.meta.url));
const sourceFiles=["src/lib/runtime-path-grants.ts","src/lib/server/exact-path-codex-policy.ts","src/lib/server/exact-path-policy-probe.ts","src/app/api/chat/send/codex-routing.ts","src/app/api/chat/send/route.ts","src/lib/chat-runtime-scope.ts","scripts/verify-exact-path-runtime.mjs"];
const sourceIdentity=Object.fromEntries(await Promise.all(sourceFiles.map(async name=>[name,createHash("sha256").update(await readFile(path.join(sourceRoot,name))).digest("hex")])));
const receipt = {observedAt:new Date().toISOString(),sourceRoot,sourceIdentity,executable:launch.command,fixedArgsHash:createHash("sha256").update(JSON.stringify(launch.fixedArgs ?? [])).digest("hex"),host:{platform:process.platform,release:release(),arch:arch()},scratch,version:report?.version,modelStarted:false,credentialsRead:false,rows:[]};
try {
  const accountHome=path.join(scratch,"synthetic-account-home");
  await mkdir(accountHome);
  const storeOptions={home:accountHome};
  const saved=await setPathGrant({familiarId:"charm",sessionId:"native-qualification",enabled:true,expectedRevision:null},storeOptions);
  await assertPathGrantCurrent(saved,storeOptions);
  if ((await loadPathGrant("charm","other-conversation",storeOptions)).paths.length) throw new Error("Unexpected cross-session authority.");
  const revoked=await setPathGrant({familiarId:"charm",sessionId:"native-qualification",enabled:false,expectedRevision:saved.revision},storeOptions);
  await assertPathGrantCurrent(revoked,storeOptions);
  let staleRejected=false;
  try { await assertPathGrantCurrent(saved,storeOptions); } catch { staleRejected=true; }
  if (!staleRejected || revoked.paths.length) throw new Error("Revocation did not persist.");
  receipt.rows.push({grantStoreCompareAndSetAndSessionIsolation:"passed",scope:"scratch only"});
  await checkCodexProfileConfig(workspace,process.env);
  for(const readOnly of [false,true]) {
    const policy = buildExactPathCodexPolicy({version:report?.version ?? null,configSupported:report?.capabilities.config === true,primaryRoot:workspace,roots:[],paths:xAccountPaths(accountHome),readOnly,protectedRoots:[process.env.COVEN_CAVE_HOME]});
    await verifyExactPathPolicy({command:launch.command,fixedArgs:launch.fixedArgs ?? [],cwd:workspace,env:process.env,filesystem:policy.filesystem,readOnly});
    receipt.rows.push({mode:readOnly ? "read-only" : "write",nativePolicyAndRevocation:"passed"});
  }
  receipt.status="verified";
} catch {
  receipt.status="blocked-or-failed";
  receipt.error="Native qualification refused. Inspect operator configuration and native sandbox availability without sharing sensitive diagnostics.";
  process.exitCode=1;
}
const file=path.join(scratch,"receipt.json");
await writeFile(file,JSON.stringify(receipt,null,2)+"\n");
JSON.parse(await readFile(file,"utf8"));
console.log(JSON.stringify({status:receipt.status,receipt:file}));
