import { Env, json,plain,html,readJSON,adminIdentity,originOK,applySecurityHeaders } from "./infra";
import { PORTAL_STORE_BASE,STORE_PREFIX,publicStoreRoute,prefixTemplate } from "./domain/public-store";
import { seoRobots, seoSitemap } from "./seo";
import { storefront,productPage,myMaterials,adminPage,adminImport } from "./ui";
import { salesPage, rotateOffer } from "./sales-pages";
import { clientJS } from "./client";
import { quote,createCheckout,receiveWebhook,reconcile } from "./checkout";
import { getDownload } from "./fulfillment";
import { getBundleDownload } from "./bundle-fulfillment";
import { listPublishedProducts,getPublishedProduct } from "./catalog";
import { pageOffset } from "./domain/pagination";
import { appendProductPDF,productFiles,removeProductPDF } from "./product-files";
import { overview,adminProducts,publishProduct,presence } from "./admin";
import { listOrders,refundOrder,adminCoupons,setCouponActive } from "./admin-orders";
import { adminCustomersPage, confirmPage, customerMaterialsPage } from "./admin-customers-ui";
import { adminOrdersPage } from "./admin-orders-ui";
import { listCustomers,createCustomer,grantCourtesy,getCourtesies,resendCourtesy,revokeCourtesy,changeEmailRequest,passwordResetRequest,selfServicePINReset } from "./customer-admin";
import { applyAction,courtesyDownload,courtesySessionDownload,login,logout,myAccount,purchaseFileDownload } from "./customer-public";
import { pinState,pinRequest,pinEnroll,pinLogin,pinLogout,hasAdminPin } from "./admin-pin";
import { adminPinPage } from "./admin-pin-ui";

async function route(req:Request,env:Env,ctx:ExecutionContext):Promise<Response>{
 const url=new URL(req.url),p=url.pathname,method=req.method;
 if(method==="GET" && p==="/robots.txt")return seoRobots(env);
 if(method==="GET" && p==="/sitemap.xml")return seoSitemap(env);
 if(method==="GET" && (p.startsWith("/brand/") || p.startsWith("/fonts/") || ["/manifest.webmanifest","/sw.js","/robots.txt","/favicon.ico"].includes(p)))return env.ASSETS.fetch(req);
 if(p==="/app.js"&&method==="GET")return new Response(clientJS,{headers:{"content-type":"application/javascript; charset=utf-8","cache-control":"public, max-age=300","x-content-type-options":"nosniff"}});
 if(p==="/health")return json({service:"atpcursos",stage:env.ENVIRONMENT||"staging",ready:!!env.DB&&!!env.PDFS});
 if(p==="/ofertas"&&method==="GET")return rotateOffer(req);
 const offer=new RegExp("^/oferta-0([1-4])$").exec(p);
 if(method==="GET"&&offer)return html(salesPage(Number(offer[1])),req);
 if((p==="/"||p==="/loja")&&method==="GET")return html(storefront(),req);
 if(p==="/meus-materiais"&&method==="GET")return html(customerMaterialsPage(),req);
 if(p==="/confirmar"&&method==="GET")return html(confirmPage(),req);
 if(p.startsWith("/produto/")&&method==="GET"){
  const slug=decodeURIComponent(p.slice(9));
  if(!env.DB)return json({error:"Produto indisponível"},503);
  const product=await env.DB.prepare("SELECT slug,title,description,category,contest,discipline FROM products WHERE slug=? AND status='published'").bind(slug).first();
  if(!product)return new Response("Produto não encontrado",{status:404,headers:{"content-type":"text/plain; charset=utf-8","x-robots-tag":"noindex"}});
  return html(productPage(product as { slug:string; title:string; description:string|null; category:string|null; contest:string|null; discipline:string|null }),req);
 }
 if(!env.DB||!env.PDFS)return json({error:"Banco e R2 ainda não configurados"},503);
 let adminEmail:string|null=null;
 if(p==="/adm"||p.startsWith("/adm/")||p.startsWith("/api/admin/")){
  if(!env.ACCESS_TEAM_DOMAIN||!env.ACCESS_AUD||!env.ADMIN_ALLOWED_EMAILS)
   return plain("Cloudflare Access ainda não configurado para o painel",503);
  adminEmail=await adminIdentity(req,env);
  if(!adminEmail)return plain("Acesso negado",403);
  // Cloudflare Access identifies the admin. The PIN is a separate, server-verified gate.
  if(p.startsWith("/api/admin/pin/")){
   if(method!=="GET"&&!originOK(req))return json({error:"Origem não permitida"},403);
   if(p==="/api/admin/pin/status"&&method==="GET")return pinState(env,adminEmail);
   if(p==="/api/admin/pin/request"&&method==="POST")return pinRequest(env,adminEmail);
   if(p==="/api/admin/pin/enroll"&&method==="POST")return pinEnroll(req,env,adminEmail);
   if(p==="/api/admin/pin/login"&&method==="POST")return pinLogin(req,env,adminEmail);
   if(p==="/api/admin/pin/logout"&&method==="POST")return pinLogout(req,env,adminEmail);
   return json({error:"Rota não encontrada"},404);
  }
  if(!(await hasAdminPin(req,env,adminEmail))){
   if(method==="GET"&&(p==="/adm"||p.startsWith("/adm/")))return html(adminPinPage(),req);
   return json({error:"Confirmação do PIN administrativo necessária"},401);
  }
 }
 if((p==="/adm"||p==="/adm/")&&method==="GET")return html(adminPage(),req);
 if(p==="/adm/produtos"&&method==="GET")return html(adminImport(),req);
 if(p==="/adm/alunos"&&method==="GET")return html(adminCustomersPage(),req);
 if(p==="/adm/pedidos"&&method==="GET")return html(adminOrdersPage(),req);
 if(["POST","PUT","PATCH","DELETE"].includes(method)&&p!=="/api/webhooks/infinitepay"&&!originOK(req))
  return json({error:"Origem não permitida"},403);
 if(p==="/api/products"&&method==="GET")return listPublishedProducts(env,pageOffset(url.searchParams.get("offset")),url.searchParams.get("q")||"",url.searchParams.get("category")||"");
 if(p.startsWith("/api/products/")&&method==="GET"){
  const slug=decodeURIComponent(p.slice("/api/products/".length));
  return getPublishedProduct(env,slug,pageOffset(url.searchParams.get("file_offset")));
 } if(p==="/api/recommendations"&&method==="GET"){
  const id=url.searchParams.get("product")||"";
  const product=await env.DB.prepare("SELECT contest,discipline FROM products WHERE id=? AND status='published'")
   .bind(id).first<{contest:string;discipline:string}>();
  if(!product)return json({products:[]});
  const r=await env.DB.prepare("SELECT id,slug,title,price_cents FROM products WHERE status='published' AND id<>? AND (contest=? OR discipline=?) ORDER BY updated_at DESC LIMIT 4")
   .bind(id,product.contest,product.discipline).all();
  return json({products:r.results});
 }
 if(p==="/api/quote"&&method==="POST"){
  const d=await readJSON(req),email=typeof d.email==="string"?d.email.trim().toLowerCase():"";
  const ids=Array.isArray(d.productIds)&&d.productIds.every(x=>typeof x==="string")?d.productIds as string[]:[];
  const data=await quote(env,email,ids,d.coupon);return json(data.pricing);
 }
 if(p==="/api/checkout"&&method==="POST"){
  if(env.ENVIRONMENT!=="production")return json({error:"Checkout real bloqueado no ambiente de homologação"},503);
  return createCheckout(req,env);
 }
 if(p==="/api/webhooks/infinitepay"&&method==="POST")return receiveWebhook(req,env,ctx);
 if(p==="/api/presence"&&method==="POST")return presence(req,env);
 if(p.startsWith("/api/bundle-download/")&&method==="GET")return getBundleDownload(env,p.slice("/api/bundle-download/".length));
 if(p.startsWith("/api/download/")&&method==="GET")return getDownload(env,p.slice("/api/download/".length));
 if(p==="/api/admin/overview"&&method==="GET")return overview(env);
 if(p==="/api/admin/products"&&(method==="GET"||method==="POST"))return adminProducts(req,env);
 const up=p.match(/^\/api\/admin\/products\/([a-f0-9-]{36})\/upload$/i);
 if(up&&method==="PUT")return appendProductPDF(req,env,up[1]);
 const pf=p.match(/^\/api\/admin\/products\/([a-f0-9-]{36})\/files$/i);
 if(pf&&method==="GET")return productFiles(env,pf[1],pageOffset(url.searchParams.get("offset")));
 const df=p.match(/^\/api\/admin\/products\/([a-f0-9-]{36})\/files\/([a-f0-9-]{36})$/i);
 if(df&&method==="DELETE")return removeProductPDF(env,df[1],df[2]);
 const pub=p.match(/^\/api\/admin\/products\/([a-f0-9-]{36})\/publish$/i);
 if(pub&&method==="POST")return publishProduct(env,pub[1],adminEmail||"");

 // Orders, refunds and coupons: operator actions, always behind Access + PIN.
 if(p==="/api/admin/orders"&&method==="GET")return listOrders(env,pageOffset(url.searchParams.get("offset")));
 const refund=p.match(/^\/api\/admin\/orders\/([a-f0-9-]{36})\/refund$/i);
 if(refund&&method==="POST")return refundOrder(req,env,adminEmail!,refund[1]);
 if(p==="/api/admin/coupons"&&(method==="GET"||method==="POST"))return adminCoupons(req,env,adminEmail!);
 const couponState=p.match(/^\/api\/admin\/coupons\/([a-f0-9-]{36})\/(activate|deactivate)$/i);
 if(couponState&&method==="POST")return setCouponActive(env,adminEmail!,couponState[1],couponState[2].toLowerCase()==="activate");

 // Courtesy, optional student accounts and administrative identity changes.
 if(p==="/api/admin/customers"&&method==="GET")return listCustomers(env,url.searchParams.get("q")||"");
 if(p==="/api/admin/customers"&&method==="POST")return createCustomer(req,env,adminEmail!);
 const customerGrant=p.match(/^\/api\/admin\/customers\/([a-f0-9-]{36})\/courtesies$/i);
 if(customerGrant&&method==="POST")return grantCourtesy(req,env,adminEmail!,customerGrant[1]);
 if(customerGrant&&method==="GET")return getCourtesies(env,customerGrant[1]);
 const emailChange=p.match(/^\/api\/admin\/customers\/([a-f0-9-]{36})\/email-change$/i);
 if(emailChange&&method==="POST")return changeEmailRequest(req,env,adminEmail!,emailChange[1]);
 const resetPass=p.match(/^\/api\/admin\/customers\/([a-f0-9-]{36})\/reset-password$/i);
 if(resetPass&&method==="POST")return passwordResetRequest(env,adminEmail!,resetPass[1]);
 const resendGrant=p.match(/^\/api\/admin\/courtesies\/([a-f0-9-]{36})\/resend$/i);
 if(resendGrant&&method==="POST")return resendCourtesy(env,adminEmail!,resendGrant[1]);
 const revokeGrant=p.match(/^\/api\/admin\/courtesies\/([a-f0-9-]{36})\/revoke$/i);
 if(revokeGrant&&method==="POST")return revokeCourtesy(env,adminEmail!,revokeGrant[1]);
 if(p==="/api/customer/request-reset"&&method==="POST")return selfServicePINReset(req,env);
 if(p==="/api/customer/login"&&method==="POST")return login(req,env);
 if(p==="/api/customer/logout"&&method==="POST")return logout(req,env);
 if(p==="/api/customer/me"&&method==="GET")return myAccount(req,env);
 const purchasedFile=p.match(/^\/api\/customer\/purchases\/(bundle|legacy)\/([a-f0-9-]{36})\/download$/i);
 if(purchasedFile&&method==="GET")return purchaseFileDownload(req,env,purchasedFile[1],purchasedFile[2]);
 const accountAction=p.match(/^\/api\/customer\/action\/(password_reset|email_change)$/);
 if(accountAction&&method==="POST")return applyAction(req,env,accountAction[1]);
 const owned=p.match(/^\/api\/customer\/courtesies\/([a-f0-9-]{36})\/download$/i);
 if(owned&&method==="GET")return courtesySessionDownload(req,env,owned[1]);
 if(p.startsWith("/api/courtesy/")&&method==="GET")return courtesyDownload(env,p.slice("/api/courtesy/".length));
 
 return json({error:"Rota não encontrada"},404);
}
/** Adapter for the public portal. Admin routes and private data are never mounted. */
async function publicMount(req:Request,env:Env,ctx:ExecutionContext){
 const url=new URL(req.url);
 if(url.pathname===STORE_PREFIX||url.pathname===STORE_PREFIX+"/"){
  if(req.method!=="GET")return plain("Método não permitido",405);
  return new Response(null,{status:302,headers:{location:STORE_PREFIX+"/loja","cache-control":"no-store"}});
 }
 const path=url.pathname.slice(STORE_PREFIX.length);
 if(!publicStoreRoute(path,req.method))return plain("Rota não encontrada",404);
 if(path==="/api/checkout"&&env.PUBLIC_CUSTOMER_BASE_URL!==PORTAL_STORE_BASE)
  return json({error:"Integração com o portal ainda em configuração"},503);
 url.pathname=path;
 const r=await route(new Request(url,req),env,ctx);
 const h=new Headers(r.headers);
 h.set("cache-control","private, no-store");
 h.set("referrer-policy","no-referrer");
 const cookie=h.get("set-cookie");
 if(cookie)h.set("set-cookie",cookie.replace(/; Path=\//i,"; Path="+STORE_PREFIX+"/"));
 const location=h.get("location");
 if(location){
  if(!/^\/oferta-0[1-4]$/.test(location))return plain("Redirecionamento indisponível",502);
  h.set("location",STORE_PREFIX+location);
 }
 const type=h.get("content-type")||"";
 if(type.includes("text/html")){
  h.delete("content-length");h.delete("etag");
  const original=await r.text();
  const transformed=prefixTemplate(original)
   .replaceAll(url.origin+"/brand/",PORTAL_STORE_BASE+"/brand/")
   .replaceAll(url.origin+path,PORTAL_STORE_BASE+path)
   .replaceAll("https://atpcursos.cronogramaatp.com.br/produto/",PORTAL_STORE_BASE+"/produto/");
  return new Response(transformed,{status:r.status,headers:h});
 }
 if(path==="/app.js"){
  h.delete("content-length");h.delete("etag");
  // The portal owns the root service worker. Do not register the store worker here.
  return new Response(prefixTemplate(await r.text()).replace('if("serviceWorker" in navigator','if(false&&"serviceWorker" in navigator'),{status:r.status,headers:h});
 }
 if(path==="/manifest.webmanifest"&&r.ok){
  const m=await r.json() as {scope:string;start_url:string;icons:{src:string}[]};
  m.scope=STORE_PREFIX+"/";m.start_url=STORE_PREFIX+"/loja";
  m.icons=m.icons.map(icon=>({...icon,src:STORE_PREFIX+icon.src}));
  h.delete("content-length");h.delete("etag");
  return new Response(JSON.stringify(m),{status:r.status,headers:h});
 }
 return new Response(r.body,{status:r.status,headers:h});
}
export default {
 async fetch(req:Request,env:Env,ctx:ExecutionContext){
  let response:Response;
  try{const path=new URL(req.url).pathname;
   response=path===STORE_PREFIX||path.startsWith(STORE_PREFIX+"/")?await publicMount(req,env,ctx):await route(req,env,ctx);
  }
  catch(err){
   const m=err instanceof Error?err.message:"unknown";
   // Diagnóstico operacional sem PII: só o código do erro, nunca o payload do comprador.
   try{console.error("STORE_ERROR",String(m).slice(0,120))}catch{/* logging é best-effort */}
   if(["invalid order","product invalid","cart size invalid","invalid completedOrders"].includes(m))
    response=json({error:"Dados do pedido inválidos"},422);
   else if(m==="too large")response=json({error:"Requisição excede limite"},413);
   else if(m==="bad json"||err instanceof SyntaxError)response=json({error:"Dados do pedido inválidos"},400);
   else if(m==="hash secret unavailable")response=json({error:"Configuração de pagamentos pendente"},503);
   else if(m==="coupon unavailable")response=json({error:"Cupom indisponível ou expirado"},409);
   else if(m==="coupon minimum")response=json({error:"O cupom exige um valor mínimo de compra"},422);
   else response=json({error:"Falha temporária"},500);
  }
  // Cabeçalhos de segurança também nas respostas de erro: nenhuma rota fica sem eles.
  return applySecurityHeaders(response,response.headers.get("content-type")||"");
 },
 async scheduled(_event:ScheduledEvent,env:Env,_ctx:ExecutionContext){
  if(!env.DB)return;
  await reconcile(env);
  await env.DB.prepare("DELETE FROM presence WHERE last_seen_unix<?").bind(Math.floor(Date.now()/1000)-86400).run();
 }
};