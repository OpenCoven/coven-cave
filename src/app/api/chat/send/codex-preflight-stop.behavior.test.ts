// Actual Stop callback/preflight block, controlled probe only; no chat/config/CLI.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createContext,runInContext} from "node:vm";
import {test} from "node:test";
import ts from "typescript";
import {transformSync} from "esbuild";
const source=readFileSync(new URL("./route.ts",import.meta.url),"utf8");
const ast=ts.createSourceFile("route.ts",source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
let kill:ts.VariableStatement|undefined,preflight:ts.IfStatement|undefined;
function visit(node:ts.Node){if(ts.isVariableStatement(node)&&node.declarationList.declarations.some(d=>ts.isIdentifier(d.name)&&d.name.text==="killCurrentChild")){assert.equal(kill,undefined);kill=node;}if(ts.isIfStatement(node)&&node.expression.getText(ast)==="codexLaunchPlan && localRuntimePlan"){assert.equal(preflight,undefined);preflight=node;}ts.forEachChild(node,visit);}visit(ast);assert.ok(kill);assert.ok(preflight);
const code=transformSync(`let currentChild=null,currentHermesAbort=null,currentCodexProbeAbort=null;${kill.getText(ast)};exports.stop=()=>{runHandle.stopRequested=true;killCurrentChild();};exports.run=async()=>{${preflight.getText(ast)}};`,{loader:"ts",format:"cjs"}).code;
const turn=()=>new Promise<void>(resolve=>setImmediate(resolve));
function harness(stopped=false){
 const request=new AbortController();const handle={stopRequested:stopped};const events:unknown[]=[];let captured:AbortSignal|undefined,release!:()=>void;
 const module={exports:{} as {run?:()=>Promise<void>;stop?:()=>void}};
 runInContext(code,createContext({module,exports:module.exports,AbortController,req:{signal:request.signal},runHandle:handle,codexLaunchPlan:{command:"fixture",fixedArgs:[]},localRuntimePlan:{env:{}},codexFallbackAdapterAvailability:null,launchFailure:null,result:{is_error:false},binding:{harness:"codex"},turnSpawnStartMs:0,push:(value:unknown)=>events.push(value),pushProgress:()=>{},
  probeCodexRuntimeAvailability:(options:{signal?:AbortSignal})=>{captured=options.signal;return new Promise(resolve=>{release=()=>resolve({state:"ready",runner:"codex",resolvedPath:"fixture"});const cancel=()=>resolve({state:"probe_failed",code:"runtime_probe_failed",message:"fixture cancelled"});if(options.signal?.aborted)cancel();else options.signal?.addEventListener("abort",cancel,{once:true});});},
 }));
 return{run:module.exports.run!,stop:module.exports.stop!,request,signal:()=>captured,release:()=>release(),events};
}
for(const stopped of [true,false])test(`chat Codex preflight honors explicit Stop ${stopped?"before inspection":"during inspection"}`,async()=>{
 const h=harness(stopped);const pending=h.run();
 try{await turn();if(!stopped)h.stop();await turn();assert.ok(h.signal());assert.equal(h.signal()!.aborted,true);assert.equal(h.events.length,0,"deliberate Stop must not emit a launch-failure diagnostic");}
 finally{h.release();await pending;}
});
test("chat Codex preflight preserves a detached turn on transport abort",async()=>{
 const h=harness();let settled=false;const pending=h.run().then(()=>{settled=true;});
 try{await turn();assert.ok(h.signal());assert.notEqual(h.signal(),h.request.signal);h.request.abort();await turn();assert.equal(h.signal()!.aborted,false);assert.equal(settled,false);assert.equal(h.events.length,0);}
 finally{h.release();await pending;}
});
