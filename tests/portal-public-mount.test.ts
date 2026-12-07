import test from "node:test";
import assert from "node:assert/strict";
import app from "../src/index";
import { buildCheckoutRequest } from "../src/domain/infinitepay-request";
import { PORTAL_STORE_BASE,publicStoreRoute,validPublicBase } from "../src/domain/public-store";
const env:any={ENVIRONMENT:"production",DB:{},PDFS:{},ASSETS:{async fetch(){return new Response(JSON.stringify({scope:"/",start_url:"/loja",icons:[{src:"/brand/icon.png"}]}),{headers:{"content-type":"application/manifest+json"}})}}};
const req=(path:string,method="GET",extra:RequestInit={})=>app.fetch(new Request("https://atpcursos.cronogramaatp.com.br"+path,{method,...extra}),env,{} as any);
test("public alias serves navigable store while legacy and admin remain separate",async()=>{
 const redirect=await req("/pdfs");assert.equal(redirect.status,302);assert.equal(redirect.headers.get("location"),"/pdfs/loja");
 const page=await req("/pdfs/loja");assert.equal(page.status,200);
 const html=await page.text();assert.match(html,/href="\/pdfs\/meus-materiais"/);assert.match(html,/src="\/pdfs\/app.js"/);
 const legacy=await (await req("/loja")).text();assert.match(legacy,/src="\/app.js"/);
 const student=await (await req("/pdfs/meus-materiais")).text();assert.match(student,/fetch\('\/pdfs\/api\/customer\/me'\)/);
 const js=await (await req("/pdfs/app.js")).text();assert.match(js,/path==="\/pdfs\/loja"/);assert.match(js,/\/pdfs\/api\/checkout/);assert.match(js,/if\(false&&"serviceWorker"/);assert.doesNotThrow(()=>new Function(js));
 const manifest=await (await req("/pdfs/manifest.webmanifest")).json() as any;assert.equal(manifest.scope,"/pdfs/");assert.equal(manifest.icons[0].src,"/pdfs/brand/icon.png");
 for(const path of ["/pdfs/adm","/pdfs/api/admin/products","/pdfs/fonts/NotoSans-Regular.ttf","/pdfs/api/checkout"])assert.equal((await req(path)).status,404);
 assert.equal((await req("/pdfs/api/checkout","POST")).status,503);
});
test("public base only permits official namespace; callbacks match buyer-facing portal",()=>{
 assert.equal(validPublicBase(PORTAL_STORE_BASE),true);assert.equal(validPublicBase("https://attacker.example/pdfs"),false);
 const r=buildCheckoutRequest({handle:"test"},{id:"order-1",name:"Teste",email:"test@example.test",totalCents:3700,origin:PORTAL_STORE_BASE},Date.now());
 assert.equal(r.body.redirect_url,PORTAL_STORE_BASE+"/meus-materiais");
 assert.equal((r.body as any).webhook_url,PORTAL_STORE_BASE+"/api/webhooks/infinitepay");
 assert.equal(publicStoreRoute("/api/admin/products","GET"),false);assert.equal(publicStoreRoute("/api%2fadmin/products","GET"),false);assert.equal(publicStoreRoute("/api/products","POST"),false);
});
