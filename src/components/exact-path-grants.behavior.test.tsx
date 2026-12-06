import { createElement } from "react";
// @ts-expect-error -- no declarations for the repo's renderer test dependency.
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { ExactPathGrants } from "./exact-path-grants";
import { LiveRegionProvider } from "./ui/live-region";
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT:boolean }).IS_REACT_ACT_ENVIRONMENT=true;
let renderer:ReactTestRenderer|undefined;
afterEach(async()=>{if(renderer)await act(async()=>renderer!.unmount());vi.unstubAllGlobals();});
test("review then direct grant and revoke carry the selected conversation and revision",async()=>{
 const requests:Array<{url:string;body?:Record<string,unknown>}>=[];
 vi.stubGlobal("fetch",async(url:string,init?:RequestInit)=>{
   const body=init?.body ? JSON.parse(String(init.body)) : undefined;requests.push({url,body});
   return Response.json({ok:true,grant:{familiarId:"charm",sessionId:"thread-a",revision:body ? "updated" : null,paths:body?.enabled ? [{path:"/fixture/.xurl",access:"write"}] : []}});
 });
 await act(async()=>{renderer=create(createElement(LiveRegionProvider,null,createElement(ExactPathGrants,{familiarId:"charm"})));});
 const root=renderer!.root;
 await act(async()=>root.findByType("input").props.onChange({target:{value:"thread-a"}}));
 const button=(text:string)=>root.findAllByType("button").find((node:{children:unknown[]})=>node.children.includes(text))!;
 expect(button("Grant file access")).toBeUndefined();
 await act(async()=>button("Review access").props.onClick());
 expect(requests[0].url).toContain("sessionId=thread-a");
 await act(async()=>button("Grant file access").props.onClick());
 expect(requests[1].body).toEqual({targetFamiliarId:"charm",sessionId:"thread-a",enabled:true,expectedRevision:null});
 await act(async()=>button("Revoke file access").props.onClick());
 expect(requests[2].body).toEqual({targetFamiliarId:"charm",sessionId:"thread-a",enabled:false,expectedRevision:"updated"});
 await act(async()=>root.findByType("input").props.onChange({target:{value:"different-thread"}}));
 expect(button("Grant file access")).toBeUndefined();
});
