import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { readSettings } from "../src/config.ts";
import { createPlayground } from "../src/server.ts";
import { COMPLETE } from "./fixtures.ts";
const TOKEN = "ab".repeat(32);
let seen: {url:string;authorization:string|undefined;signature:string|undefined;body:string}[] = [];
let status = 200;
const backend = createServer(async (request,response) => {
  const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(chunk as Buffer);
  seen.push({url:request.url!,authorization:request.headers.authorization,signature:request.headers["x-signature"] as string|undefined,body:Buffer.concat(chunks).toString()});
  response.writeHead(status,{"Content-Type":"application/json"}); response.end(JSON.stringify(status === 200 ? {received:true,available:true} : {error:{message:"unavailable"}}));
});
let page: ReturnType<typeof createPlayground>; let base = "";
before(async () => {
  await new Promise<void>(resolve=>backend.listen(0,"127.0.0.1",resolve));
  page = createPlayground(readSettings({...COMPLETE,AULE_PLATFORM_URL:`http://127.0.0.1:${(backend.address() as AddressInfo).port}`,AULE_ADMIN_TOKEN:"operator-token-never-forwarded"}));
  await new Promise<void>(resolve=>page.listen(0,"127.0.0.1",resolve));
  base=`http://127.0.0.1:${(page.address() as AddressInfo).port}/playground`;
});
after(()=>{page.close();backend.close();});
beforeEach(()=>{seen=[];status=200;});
const post=(path:string,headers:Record<string,string>={},body:unknown={})=>fetch(base+path,{method:"POST",headers:{"Content-Type":"application/json",...headers},body:JSON.stringify(body)});
test("billing needs a guardian session and a same-origin JSON write",async()=>{
  assert.equal((await fetch(base+"/api/billing")).status,401);
  const cookie={Cookie:`aule_guardian=${TOKEN}`};
  assert.equal((await post("/api/billing/subscribe",cookie,{accept_recurring:true})).status,403);
  assert.equal((await post("/api/billing/subscribe",{...cookie,Origin:"https://attacker.example"},{accept_recurring:true})).status,403);
  assert.equal(seen.length,0);
  const paid=await post("/api/billing/subscribe",{...cookie,Origin:new URL(base).origin},{accept_recurring:true});
  assert.equal(paid.status,200); assert.equal(seen[0]!.authorization,`Bearer ${TOKEN}`); assert.equal(seen[0]!.url,"/v1/me/billing/subscribe"); assert.equal(paid.headers.get("cache-control"),"no-store");
});
test("a refund asks for the same session and origin as a cancellation, inside the family app too",async()=>{
  const cookie={Cookie:`aule_guardian=${TOKEN}`};
  const Origin=new URL(base).origin;
  assert.equal((await post("/api/billing/refund",{Origin})).status,401);
  assert.equal((await post("/api/billing/refund",cookie)).status,403);
  assert.equal((await post("/api/billing/refund",{...cookie,Origin:"https://attacker.example"})).status,403);
  assert.equal((await fetch(base+"/api/billing/refund",{headers:cookie})).status,405);
  assert.equal(seen.length,0);
  for(const Cookie of [cookie.Cookie,`${cookie.Cookie}; aule_app=ios`]) assert.equal((await post("/api/billing/refund",{Cookie,Origin})).status,200);
  assert.deepEqual(seen.map(({url,authorization})=>[url,authorization]),Array(2).fill(["/v1/me/billing/refund",`Bearer ${TOKEN}`]));
});
test("the public callback forwards only the signed resource and never a browser or operator token",async()=>{
  const response=await post("/api/payments/webhook?data.id=123&type=payment",{"x-signature":"ts=1,v1=test","x-request-id":"event-1",Cookie:`aule_guardian=${TOKEN}`,Authorization:"Bearer unwanted"},{type:"payment",data:{id:"123"}});
  assert.equal(response.status,200);assert.equal(seen[0]!.authorization,undefined);assert.equal(seen[0]!.signature,"ts=1,v1=test");assert.equal(seen[0]!.url,"/v1/payments/webhook?data.id=123");
});
test("unsigned callbacks reach nothing and failed persistence requests a provider retry",async()=>{
  assert.equal((await post("/api/payments/webhook?data.id=123")).status,401);assert.equal(seen.length,0);
  status=503;
  assert.equal((await post("/api/payments/webhook?data.id=123",{"x-signature":"ts=1,v1=test","x-request-id":"event-1"},{type:"payment",data:{id:"123"}})).status,503);
});
test("behind the edge a billing write takes the page's public origin, not the server's own address",async()=>{
  // The edge fetches the server's own address, so Host is never the public one.
  const edged=createPlayground(readSettings({...COMPLETE,AULE_PLATFORM_URL:`http://127.0.0.1:${(backend.address() as AddressInfo).port}`,AULE_ADMIN_TOKEN:"operator-token-never-forwarded",PLAYGROUND_PUBLIC_URL:"https://playground.example.org"}));
  await new Promise<void>(resolve=>edged.listen(0,"127.0.0.1",resolve));
  const own=`http://127.0.0.1:${(edged.address() as AddressInfo).port}`;
  const write=(origin:string)=>fetch(`${own}/playground/api/billing/subscribe`,{method:"POST",headers:{"Content-Type":"application/json",Cookie:`aule_guardian=${TOKEN}`,Origin:origin},body:JSON.stringify({accept_recurring:true})});
  try{
    for(const origin of [own,"https://attacker.example","null"]) assert.equal((await write(origin)).status,403,origin);
    assert.equal(seen.length,0);
    assert.equal((await write("https://playground.example.org")).status,200);
    assert.equal(seen[0]!.url,"/v1/me/billing/subscribe");
  }finally{edged.close();}
});
test("a page the family app opened makes no web checkout, and still reads and cancels",async()=>{
  // The stores do not let an app lead people to pay another way (src/from-app.ts).
  const inApp={Cookie:`aule_guardian=${TOKEN}; aule_app=android`,Origin:new URL(base).origin};
  for(const action of ["subscribe","month"]){
    const refused=await post(`/api/billing/${action}`,inApp,{accept_recurring:true,accept_month:true});
    assert.equal(refused.status,403,action);assert.deepEqual(await refused.json(),{error:"in_app"});
  }
  assert.equal(seen.length,0);
  assert.equal((await fetch(base+"/api/billing",{headers:{Cookie:inApp.Cookie}})).status,200);
  assert.equal((await post("/api/billing/cancel",inApp)).status,200);
  assert.deepEqual(seen.map(({url})=>url),["/v1/me/billing","/v1/me/billing/cancel"]);
});
