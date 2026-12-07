// Actual private probe, controlled child events only; no CLI, Vault or discovery.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { createContext, runInContext } from "node:vm";
import { test } from "node:test";
import ts from "typescript";
import { transformSync } from "esbuild";
import { BoundedProcessOutput } from "../../../lib/process-execution.ts";
const source = readFileSync(new URL("./route.ts", import.meta.url), "utf8");
const ast = ts.createSourceFile("route.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const fn = ast.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === "runProbe");
assert.ok(fn);
const code = transformSync(`export ${fn.getText(ast)}`, {loader:"ts",format:"cjs"}).code;
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
function harness() {
  const child = Object.assign(new EventEmitter(), {stdout:new PassThrough(),stderr:new PassThrough()});
  let now=0, launches=0, stops=0;
  let timer!: () => void, release!: (value:boolean)=>void, reject!: (error:Error)=>void;
  const cleanup = new Promise<boolean>((resolve,no)=>{release=resolve;reject=no;});
  const module={exports:{} as {runProbe?:(command:string,args:string[],options:{env:NodeJS.ProcessEnv;timeoutMs:number;signal?:AbortSignal})=>Promise<{code:number;output:string}|null>}};
  runInContext(code,createContext({module,exports:module.exports,process:{platform:"darwin"},Buffer,performance:{now:()=>now},BoundedProcessOutput,
    spawn:()=>{launches++;return child;},terminateProcessTree:()=>{stops++;return cleanup;},
    setTimeout:(callback:()=>void)=>{timer=callback;return callback;},clearTimeout:()=>{},
  }));
  return {child,run:(timeoutMs=100,signal?:AbortSignal)=>module.exports.runProbe!("owned-fixture",[],{env:{NODE_ENV:"test"},timeoutMs,signal}), launches:()=>launches,stops:()=>stops,setNow:(value:number)=>{now=value;},fire:()=>timer(),release,reject};
}
test("harness probe preserves normal bounded output",async()=>{const h=harness();const pending=h.run();h.child.stdout.write("fixture-v1");h.child.emit("close",0);assert.equal((await pending)?.output,"fixture-v1");});
test("harness probe rejects invalid timer before spawn",async()=>{const h=harness();const pending=h.run(NaN);if(h.launches())h.child.emit("close",0);assert.equal(await pending,null);assert.equal(h.launches(),0);});
test("harness probe refuses late close before timer dispatch",async()=>{const h=harness();const pending=h.run();h.setNow(100);h.child.emit("close",0);h.release(false);assert.equal(await pending,null);assert.equal(h.stops(),1);});
test("harness probe output overflow initiates cleanup and cannot become close success",async()=>{
 const h=harness();let settled=false;const pending=h.run().then(value=>{settled=true;return value;});
 try{h.child.stdout.write(Buffer.alloc(40000));h.child.stderr.write(Buffer.alloc(30000));h.child.emit("close",0);await turn();assert.equal(h.stops(),1);assert.equal(settled,false);h.release(false);assert.equal(await pending,null);}
 finally{h.release(false);h.child.emit("close",1);await pending;}
});
test("harness probe timeout consumes cleanup rejection",async()=>{
 const h=harness();const pending=h.run();h.fire();h.reject(new Error("fixture cleanup refusal"));
 try{await turn();h.child.emit("close",0);assert.equal(await pending,null);}
 finally{h.release(false);h.child.emit("error",new Error("fixture release"));await pending;}
});

test("harness probe accepts exactly64KiB and rejects Unicode raw-byte overflow",async()=>{
 const accepted=harness();const ok=accepted.run();accepted.child.stdout.write(Buffer.alloc(65536,"v1\n"));accepted.child.emit("close",0);assert.equal(Buffer.byteLength((await ok)!.output),65536);
 const overflow=harness();const no=overflow.run();overflow.child.stdout.write(Buffer.from("工具".repeat(11000)));assert.equal(overflow.stops(),1);overflow.release(false);assert.equal(await no,null);
});
test("harness probe overflow cleanup is shared across both streams and late timer",async()=>{
 const h=harness();const pending=h.run();h.child.stdout.write(Buffer.alloc(65537));h.child.stderr.write(Buffer.alloc(65537));h.fire();h.child.emit("error",new Error("fixture late error"));h.child.emit("close",0);assert.equal(h.stops(),1);h.release(false);assert.equal(await pending,null);
});

for(const preaborted of [true,false]) test(`harness probe cancellation ${preaborted?"before spawn":"while running"} refuses output`,async()=>{
 const h=harness();const controller=new AbortController();if(preaborted)controller.abort();let settled=false;const pending=h.run(100,controller.signal).then(value=>{settled=true;return value;});
 try{if(!preaborted)controller.abort();await turn();assert.equal(h.launches(),preaborted?0:1);assert.equal(h.stops(),preaborted?0:1);if(!preaborted){h.child.emit("close",0);await turn();assert.equal(settled,false);}h.release(false);assert.equal(await pending,null);}
 finally{h.release(false);h.child.emit("close",1);await pending;}
});

const get = ast.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === "GET");
assert.ok(get);
const getCode = transformSync(get.getText(ast),{loader:"ts",format:"cjs"}).code;
for(const preaborted of [true,false]) test(`harness GET cancellation ${preaborted?"before warm-up":"during shared warm-up"} refuses later work`,async()=>{
 let release!:()=>void;const warm=new Promise<void>(resolve=>{release=resolve;});let warms=0;
 const controller=new AbortController();if(preaborted)controller.abort();
 const module={exports:{} as {GET?:(req:Request)=>Promise<Response>}};
 runInContext(getCode,createContext({module,exports:module.exports,NextResponse:{json:(body:unknown,init?:ResponseInit)=>Response.json(body,init)},
  warmHarnessSpawnPath:()=>{warms++;return warm;},adapterAvailability:()=>{throw new Error("cancelled GET admitted later discovery");},
 }));
 let settled=false;const pending=module.exports.GET!(new Request("http://localhost/api/harnesses",{signal:controller.signal})).then(value=>{settled=true;return value;});
 try{await turn();if(!preaborted){controller.abort();await turn();}assert.equal(settled,true,"cancelled caller must not wait for shared warm-up");assert.equal((await pending).status,499);assert.equal(warms,preaborted?0:1);}
 finally{release();await pending;}
});

const countRegistry = ast.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === "countOpenClawAgents");
assert.ok(countRegistry);
const registryGetCode = transformSync(countRegistry.getText(ast)+"\n"+get.getText(ast),{loader:"ts",format:"cjs"}).code;
test("harness GET releases cancelled OpenClaw registry wait",async()=>{
 const controller=new AbortController(),req=new Request("http://localhost/api/harnesses",{signal:controller.signal});let received:AbortSignal|undefined,release!:()=>void;
 const module={exports:{} as {GET?:(req:Request)=>Promise<Response>}};
 runInContext(registryGetCode,createContext({module,exports:module.exports,NextResponse:{json:(body:unknown,init?:ResponseInit)=>Response.json(body,init)},warmHarnessSpawnPath:async()=>{},adapterAvailability:async()=>({availability:{state:"ready"}}),listOpenClawAgents:(options?:{signal?:AbortSignal})=>{received=options?.signal;return new Promise<unknown[]>(resolve=>{release=()=>resolve([]);if(options?.signal?.aborted)resolve([]);else options?.signal?.addEventListener("abort",()=>resolve([]),{once:true});});}}));
 let settled=false;const pending=module.exports.GET!(req).then(value=>{settled=true;return value;});
 try{await turn();assert.equal(received,req.signal);controller.abort();await turn();assert.equal(settled,true);assert.equal((await pending).status,499);}
 finally{controller.abort();release();await pending;}
});
