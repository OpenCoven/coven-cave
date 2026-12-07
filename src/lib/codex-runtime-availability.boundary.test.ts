// Full actual module with controlled spawn/environment/filesystem verdicts only.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {EventEmitter} from "node:events";
import {PassThrough} from "node:stream";
import {createContext,runInContext} from "node:vm";
import {test} from "node:test";
import {transformSync} from "esbuild";
import {BoundedProcessOutput} from "./process-execution.ts";
const code=transformSync(readFileSync(new URL("./codex-runtime-availability.ts",import.meta.url),"utf8"),{loader:"ts",format:"cjs"}).code;
type Result={exitCode:number|null;stdout:string;stderr:string;timedOut?:boolean;outputExceeded?:boolean;cancelled?:boolean};
const turn=()=>new Promise<void>(resolve=>setImmediate(resolve));
function harness(){
 const child=Object.assign(new EventEmitter(),{stdout:new PassThrough(),stderr:new PassThrough(),kill:()=>{kills++;return true;}});
 let kills=0,stops=0,now=0,evaluations=0;let timer!:()=>void,release!:(value:boolean)=>void,reject!:(error:Error)=>void;
 const cleanup=new Promise<boolean>((yes,no)=>{release=yes;reject=no;});const launches:unknown[][]=[];
 const launch={command:"/fixture space/工具",fixedArgs:["fixed"]};const env={NODE_ENV:"test",PATH:"/fixture"};
 const module={exports:{} as {runCovenAdapterList?:(launch:unknown,env:unknown,options?:{signal?:AbortSignal})=>Promise<Result>;probeCodexRuntimeAvailability?:(probe:unknown)=>Promise<{state:string}>}};
 const modules:Record<string,unknown>={"node:child_process":{spawn:(...args:unknown[])=>{launches.push(args);return child;}},"./coven-bin.ts":{covenWrapperSpawnEnv:(value:unknown)=>value},"./runtime-availability.ts":{evaluateRuntimeAvailability:()=>{evaluations++;return {state:"ready",runner:"coven",resolvedPath:launch.command};},missingRunnerMessage:()=>"fixture missing"},"./process-execution.ts":{BoundedProcessOutput,terminateProcessTree:()=>{stops++;return cleanup;}}};
 runInContext(code,createContext({module,exports:module.exports,Buffer,process:{platform:"darwin"},performance:{now:()=>now},require:(name:string)=>{assert.ok(name in modules,name);return modules[name];},setTimeout:(callback:()=>void)=>{timer=callback;return callback;},clearTimeout:()=>{}}));
 return{child,launches,env,launch,run:(signal?:AbortSignal)=>module.exports.runCovenAdapterList!(launch,env,{signal}),probe:(signal:AbortSignal,adapterList?:(...args:unknown[])=>Promise<Result>)=>module.exports.probeCodexRuntimeAvailability!({launch,env,signal,...(adapterList?{adapterList}:{})}),evaluations:()=>evaluations,classify:(result:Result)=>module.exports.probeCodexRuntimeAvailability!({launch,env,adapterList:async()=>result}),release,reject,stops:()=>stops,kills:()=>kills,fire:()=>timer(),setNow:(value:number)=>{now=value;}};
}
test("Codex adapter probe preserves structured Unicode output",async()=>{const h=harness();const pending=h.run();const raw=Buffer.from('[{"id":"codex","available":true,"path":"/fixture space/工具"}]');const split=raw.indexOf(Buffer.from("工具"))+1;h.child.stdout.write(raw.subarray(0,split));h.child.stdout.write(raw.subarray(split));h.child.emit("close",0);const result=await pending;assert.equal(result.stdout,raw.toString());assert.equal((await h.classify(result)).state,"ready");});
test("Codex adapter probe owns a process group and direct array arguments",async()=>{const h=harness();const pending=h.run();h.child.emit("close",0);await pending;const[command,args,options]=h.launches[0] as[string,string[],{detached?:boolean;shell?:boolean;env:unknown}];assert.equal(command,h.launch.command);assert.equal(JSON.stringify(args),JSON.stringify(["fixed","adapter","list","--json"]));assert.equal(options.env,h.env);assert.equal(options.detached,true);assert.equal(options.shell,false);});
test("Codex adapter overflow refuses a valid JSON prefix and awaits cleanup",async()=>{
 const h=harness();let settled=false;const pending=h.run().then(result=>{settled=true;return result;});
 try{const prefix='[{"id":"codex","available":true}]';h.child.stdout.write(prefix+" ".repeat(65536-Buffer.byteLength(prefix)));h.child.stderr.write("工具");h.child.emit("close",0);await turn();assert.equal(h.stops(),1);assert.equal(settled,false);h.release(false);const result=await pending;assert.equal(result.outputExceeded,true);assert.equal((await h.classify(result)).state,"probe_failed");}
 finally{h.release(false);h.child.emit("close",1);await pending;}
});
test("Codex adapter timeout uses shared cleanup and consumes rejection",async()=>{
 const h=harness();const pending=h.run();h.fire();if(h.stops())h.reject(new Error("fixture cleanup refusal"));else h.release(false);
 try{await turn();assert.equal(h.stops(),1);assert.equal(h.kills(),0);assert.equal((await pending).timedOut,true);}
 finally{h.release(false);h.child.emit("error",new Error("fixture release"));await pending;}
});
test("Codex adapter late close cannot beat its timeout callback",async()=>{const h=harness();const pending=h.run();h.setNow(2500);h.child.emit("close",0);h.release(false);assert.equal((await pending).timedOut,true);assert.equal(h.stops(),1);});

for(const preaborted of [true,false])test(`Codex adapter cancellation ${preaborted?"before spawn":"while running"} refuses success`,async()=>{
 const h=harness();const controller=new AbortController();if(preaborted)controller.abort();let settled=false;const pending=h.run(controller.signal).then(result=>{settled=true;return result;});
 try{if(!preaborted)controller.abort();await turn();assert.equal(h.launches.length,preaborted?0:1);assert.equal(h.stops(),preaborted?0:1);if(!preaborted){h.child.emit("close",0);await turn();assert.equal(settled,false);}h.release(false);assert.equal((await pending).cancelled,true);}
 finally{h.release(false);h.child.emit("close",1);await pending;}
});
test("Codex availability pre-abort refuses filesystem and adapter admission",async()=>{
 const h=harness();const controller=new AbortController();controller.abort();let calls=0;const result=await h.probe(controller.signal,async()=>{calls++;return {exitCode:0,stdout:'[{"id":"codex","available":true}]',stderr:""};});assert.equal(result.state,"probe_failed");assert.equal(h.evaluations(),0);assert.equal(calls,0);
});
test("Codex availability forwards cancellation and refuses late ready from custom inspection",async()=>{
 const h=harness();const controller=new AbortController();let release!:(result:Result)=>void;const deferred=new Promise<Result>(resolve=>{release=resolve;});let received:unknown;
 const pending=h.probe(controller.signal,async(...args)=>{received=(args[2] as {signal?:AbortSignal}|undefined)?.signal;return deferred;});await turn();controller.abort();release({exitCode:0,stdout:'[{"id":"codex","available":true}]',stderr:""});assert.equal((await pending).state,"probe_failed");assert.equal(received,controller.signal);
});
