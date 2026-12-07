// Actual loader/parser AST; only the dynamic module acquisition is replaced.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {EventEmitter} from "node:events";
import {PassThrough} from "node:stream";
import {createContext,runInContext} from "node:vm";
import {test} from "node:test";
import ts from "typescript";
import {transformSync} from "esbuild";
import {BoundedProcessOutput} from "./process-execution.ts";
const source=readFileSync(new URL("./openclaw-bridge.ts",import.meta.url),"utf8");
const ast=ts.createSourceFile("openclaw-bridge.ts",source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
const find=(name:string)=>ast.statements.find((node):node is ts.FunctionDeclaration=>ts.isFunctionDeclaration(node)&&node.name?.text===name);
const load=find("loadOpenClawAgents"),parse=find("parseOpenClawAgentList");assert.ok(load);assert.ok(parse);
let imports=0;
const transformed=ts.transform(load,[(context)=>{const visit:ts.Visitor=node=>{if(ts.isCallExpression(node)&&node.expression.kind===ts.SyntaxKind.ImportKeyword){assert.equal(node.arguments[0]?.getText(ast),'"./openclaw-bin.ts"');imports++;return ts.factory.createCallExpression(ts.factory.createIdentifier("loadOpenClawModule"),undefined,[]);}return ts.visitEachChild(node,visit,context);};return node=>ts.visitNode(node,visit) as ts.FunctionDeclaration;}]);
assert.equal(imports,1);
const isolated=ts.createPrinter().printNode(ts.EmitHint.Unspecified,transformed.transformed[0],ast)+"\n"+parse.getText(ast)+"\nexport {loadOpenClawAgents};";transformed.dispose();
const code=transformSync(isolated,{loader:"ts",format:"cjs"}).code;
const turn=()=>new Promise<void>(resolve=>setImmediate(resolve));
function harness(platform="darwin",unresolved=false,spawnFailure=false){
 const child=Object.assign(new EventEmitter(),{stdout:new PassThrough(),kill:()=>{kills++;return true;}});let kills=0,stops=0,now=0;let timer!:()=>void,release!:(value:boolean)=>void,reject!:(error:Error)=>void;const cleanup=new Promise<boolean>((yes,no)=>{release=yes;reject=no;});const launches:unknown[][]=[];
 const launch={command:"/fixture node",fixedArgs:["/fixture space/工具.js"],unresolvedWindowsShim:unresolved};const env={NODE_ENV:"test",PATH:"/fixture"};const module={exports:{} as {loadOpenClawAgents?:()=>Promise<Array<{id:string;workspace?:string}>>}};
 runInContext(code,createContext({module,exports:module.exports,process:{platform},Buffer,performance:{now:()=>now},BoundedProcessOutput,terminateProcessTree:()=>{stops++;return cleanup;},spawn:(...args:unknown[])=>{launches.push(args);if(spawnFailure)throw new Error("fixture spawn failure");return child;},loadOpenClawModule:async()=>({openClawBin:()=>"fixture.cmd",openClawNeedsShell:()=>platform==="win32",openClawSpawnArgs:(args:string[])=>args,openClawSpawnEnv:()=>env,openClawLaunchCommand:()=>launch}),setTimeout:(callback:()=>void)=>{timer=callback;return callback;},clearTimeout:()=>{}}));
 return{child,launches,launch,env,run:()=>module.exports.loadOpenClawAgents!(),release,reject,stops:()=>stops,kills:()=>kills,fire:()=>timer(),setNow:(value:number)=>{now=value;}};
}
test("OpenClaw registry preserves split Unicode paths",async()=>{const h=harness();const pending=h.run();await turn();const raw=Buffer.from('[{"id":"main","workspace":"/fixture space/工具"}]'),split=raw.indexOf(Buffer.from("工具"))+1;h.child.stdout.write(raw.subarray(0,split));h.child.stdout.write(raw.subarray(split));h.child.emit("close",0);assert.equal((await pending)[0]?.workspace,"/fixture space/工具");});
for(const platform of ["darwin","win32"])test(`OpenClaw registry uses the existing direct launch plan on ${platform}`,async()=>{const h=harness(platform);const pending=h.run();await turn();h.child.emit("close",1);await pending;const[command,args,options]=h.launches[0] as[string,string[],{shell?:boolean;detached?:boolean;env:unknown}];assert.equal(command,h.launch.command);assert.equal(JSON.stringify(args),JSON.stringify([...h.launch.fixedArgs,"agents","list","--json"]));assert.equal(options.env,h.env);assert.equal(options.shell,false);assert.equal(options.detached,platform!=="win32");});
test("OpenClaw registry refuses unresolved Windows shim before spawn",async()=>{const h=harness("win32",true);const pending=h.run();await turn();if(h.launches.length)h.child.emit("close",1);assert.equal((await pending).length,0);assert.equal(h.launches.length,0);});
test("OpenClaw registry raw output overflow awaits cleanup and refuses valid prefix",async()=>{const h=harness();let settled=false;const pending=h.run().then(value=>{settled=true;return value;});try{await turn();const prefix='[{"id":"main"}]';h.child.stdout.write(prefix+" ".repeat(1024*1024-prefix.length)+"工具");h.child.emit("close",0);await turn();assert.equal(h.stops(),1);assert.equal(settled,false);h.release(false);assert.equal((await pending).length,0);}finally{h.release(false);h.child.emit("close",1);await pending;}});
test("OpenClaw registry timeout consumes shared cleanup rejection",async()=>{const h=harness();const pending=h.run();await turn();h.fire();if(h.stops())h.reject(new Error("fixture refusal"));else h.release(false);try{await turn();assert.equal(h.stops(),1);assert.equal(h.kills(),0);assert.equal((await pending).length,0);}finally{h.release(false);h.child.emit("error",new Error("fixture release"));await pending;}});
test("OpenClaw registry refuses late close before timer dispatch",async()=>{const h=harness();const pending=h.run();await turn();h.setNow(15000);h.child.stdout.write('[{"id":"main"}]');h.child.emit("close",0);h.release(false);assert.equal((await pending).length,0);assert.equal(h.stops(),1);});
test("OpenClaw registry accepts the exact raw byte budget",async()=>{const h=harness();const pending=h.run();await turn();const json='[{"id":"main"}]';h.child.stdout.write(json+" ".repeat(1024*1024-json.length));h.child.emit("close",0);assert.equal((await pending)[0]?.id,"main");assert.equal(h.stops(),0);});
test("OpenClaw registry contains synchronous launch failure",async()=>{const h=harness("darwin",false,true);assert.equal((await h.run()).length,0);assert.equal(h.stops(),0);});
