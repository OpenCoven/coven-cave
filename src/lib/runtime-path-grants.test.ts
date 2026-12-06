import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, symlink, readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createKeyedTransactionLock } from "./server/keyed-transaction-lock.ts";
import type { ProcessIntentLockOptions } from "./server/process-intent-lock.ts";
import { xAccountPaths, validateExactPaths, loadPathGrant, setPathGrant, assertPathGrantCurrent } from "./runtime-path-grants.ts";
import { buildExactPathCodexPolicy, assertProfileConfigCompatible } from "./server/exact-path-codex-policy.ts";

const root = await mkdtemp(path.join(tmpdir(), "cave-exact-grants-"));
const home = path.join(root, "home");
await mkdir(home);
const fixtureLock = createKeyedTransactionLock();
// The real process-identity lock requires host ps access; inject a serialized
// fixture transaction here. This suite does not qualify the native lock.
const options = { home, storeRoot: path.join(root, "authority"), withLock: <T>(_options: ProcessIntentLockOptions, operation: () => Promise<T>) => fixtureLock("fixture", operation) };

test("four exact names preserve read-only import and absent migrations", async () => {
  const paths = xAccountPaths(home);
  assert.deepEqual(paths.map(p => [path.basename(p.path), p.access]), [[".xurl","write"],[".xurl.migrating","write"],[".xurl.migrating.bak","write"],[".twurlrc","read"]]);
  await writeFile(path.join(home, ".twurlrc"), "synthetic");
  await validateExactPaths(paths, home);
  assert.equal(await readFile(path.join(home, ".twurlrc"), "utf8"), "synthetic");
});

test("grant/revoke compare-and-set and session/familiar isolation", async () => {
  const initial = await loadPathGrant("charm", "session-a", options);
  assert.equal(initial.revision, null);
  const enabled = await setPathGrant({ familiarId: "charm", sessionId: "session-a", enabled: true, expectedRevision: null }, options);
  assert.equal(enabled.paths.length, 4);
  assert.equal((await loadPathGrant("charm", "session-b", options)).paths.length, 0);
  assert.equal((await loadPathGrant("cody", "session-a", options)).paths.length, 0);
  await assert.rejects(setPathGrant({ familiarId:"charm",sessionId:"session-a",enabled:false,expectedRevision:null }, options), /changed/);
  const revoked = await setPathGrant({ familiarId:"charm",sessionId:"session-a",enabled:false,expectedRevision:enabled.revision }, options);
  assert.equal(revoked.paths.length, 0);
  assert.notEqual(revoked.revision, enabled.revision);
  await assert.rejects(assertPathGrantCurrent(enabled, options), /changed/);
  await assertPathGrantCurrent(revoked, options);
});

test("refuse siblings, home grants and symlink retargeting", async () => {
  const paths = xAccountPaths(home);
  await assert.rejects(validateExactPaths([{ path: home, access: "write" }], home));
  await assert.rejects(validateExactPaths([{ path: path.join(home,".xurl-other"), access: "write" }], home));
  const separate = path.join(root,"other-home"); await mkdir(separate);
  await symlink(separate,path.join(home,".xurl"));
  await assert.rejects(validateExactPaths(paths, home), /symlink/);
});

test("policy carries exact paths, denies siblings, keeps approvals and protected roots", () => {
  const policy = buildExactPathCodexPolicy({ version:"0.170.0", configSupported:true, primaryRoot:path.join(root,"workspace"), roots:[], paths:xAccountPaths(home), readOnly:false, protectedRoots:[options.storeRoot] });
  assert.equal(policy.filesystem[":root"], "deny");
  assert.equal(policy.filesystem[path.join(home,".twurlrc")], "read");
  assert.equal(policy.filesystem[path.join(home,".xurl.migrating")], "write");
  assert.equal(policy.filesystem[home], undefined);
  assert.equal(policy.filesystem[options.storeRoot], "deny");
  assert.ok(!policy.args.join(" ").includes("approval_policy"));
  assert.ok(!policy.args.join(" ").includes("danger-full-access"));
  const ro = buildExactPathCodexPolicy({version:"0.170.0",configSupported:true,primaryRoot:path.join(root,"workspace"),roots:[],paths:xAccountPaths(home),readOnly:true,protectedRoots:[]});
  assert.equal(ro.filesystem[path.join(home,".xurl")], "read");
  assert.ok(ro.args.join(" ").includes('extends=":read-only"'));
  assert.throws(() => buildExactPathCodexPolicy({version:"0.137.0",configSupported:true,primaryRoot:path.join(root,"workspace"),roots:[],paths:[],readOnly:false,protectedRoots:[]}), /unsupported/);
});

test("legacy settings and conflicting selected profiles refuse instead of being overwritten", () => {
  assert.throws(() => assertProfileConfigCompatible('sandbox_mode = "workspace-write"'), /legacy/);
  assert.throws(() => assertProfileConfigCompatible('[profiles.work]\nsandbox_mode = "read-only"'), /legacy/);
  assert.throws(() => assertProfileConfigCompatible('default_permissions = "managed"'), /existing/);
  assertProfileConfigCompatible('approval_policy = "on-request"');
});

test("the boundary and native-session fingerprint follow grant revisions", async () => {
  const { buildRuntimeScopePreamble, buildRuntimeAccessFingerprint } = await import("./chat-runtime-scope.ts");
  const boundary = buildRuntimeScopePreamble({kind:"local",root:path.join(root,"workspace"),exactPathGrants:xAccountPaths(home),deniedPathRoots:[options.storeRoot]});
  assert.match(boundary,/\.twurlrc \(read-only/);
  assert.match(boundary,/\.xurl\.migrating \(read \+ write; creation allowed/);
  assert.match(boundary,/Protected runtime state/);
  assert.match(buildRuntimeScopePreamble({kind:"local",root,deniedPathRoots:[options.storeRoot]}), /Protected runtime state/);
  const readonly = buildRuntimeScopePreamble({kind:"local",root,permissionMode:"read",exactPathGrants:xAccountPaths(home)});
  assert.ok(!readonly.includes("creation allowed"));
  const common = {primaryRoot:root,grantedProjectRoots:[]};
  assert.notEqual(buildRuntimeAccessFingerprint({...common,exactPathGrantRevision:"grant"}),buildRuntimeAccessFingerprint({...common,exactPathGrantRevision:"revoke"}));
});

test("fresh and resumed launch builders carry policy without legacy widening flags", async () => {
  const { buildCodexExecArgs } = await import("../app/api/chat/send/codex-routing.ts");
  const common = {prompt:"synthetic",capabilities:{jsonEvents:true,resume:true,config:true,resumeConfig:true,sandbox:true,addDir:true},model:null,readOnly:true,addDirs:[home],exactPathPolicyArgs:["-c",'default_permissions="fixture"']};
  for (const resumeSessionId of [null,"native-session-a"]) {
    const args = buildCodexExecArgs({...common,resumeSessionId});
    assert.ok(args.includes('default_permissions="fixture"'));
    assert.ok(!args.includes("--sandbox"));
    assert.ok(!args.includes("--add-dir"));
  }
  assert.throws(()=>buildCodexExecArgs({...common,resumeSessionId:"native-a",capabilities:{...common.capabilities,resumeConfig:false}}),/resume/);
});

test("existing read grants cannot turn workspace metadata or Cave authority into writes", () => {
  const base={version:"0.170.0",configSupported:true,primaryRoot:path.join(root,"workspace"),homeRoot:home,paths:xAccountPaths(home),readOnly:false,protectedRoots:[options.storeRoot]};
  const policy=buildExactPathCodexPolicy({...base,roots:[{path:root,access:"read"}]});
  assert.equal(policy.filesystem[options.storeRoot],"deny");
  assert.throws(()=>buildExactPathCodexPolicy({...base,roots:[{path:home,access:"write"}]}),/unbounded/);
  assert.throws(()=>buildExactPathCodexPolicy({...base,roots:[{path:root,access:"write"}]}),/protected/);
  assert.throws(()=>buildExactPathCodexPolicy({...base,roots:[{path:path.join(root,"workspace",".git","objects"),access:"write"}]}),/metadata/);
});


test("a retargeted home alias blocks launch but remains revocable", async () => {
  const homeA=path.join(root,"home-a"), homeB=path.join(root,"home-b"), alias=path.join(root,"home-alias");
  await mkdir(homeA);await mkdir(homeB);await symlink(homeA,alias);
  const opts={...options,home:alias};
  const saved=await setPathGrant({familiarId:"charm",sessionId:"alias-session",enabled:true,expectedRevision:null},opts);
  await unlink(alias);await symlink(homeB,alias);
  await assert.rejects(assertPathGrantCurrent(saved,opts),/home directory/);
  const revoked=await setPathGrant({familiarId:"charm",sessionId:"alias-session",enabled:false,expectedRevision:saved.revision},opts);
  assert.equal(revoked.paths.length,0);
});
