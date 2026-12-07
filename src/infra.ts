import { createRemoteJWKSet, jwtVerify } from "jose";
import { validPublicBase } from "./domain/public-store";
export interface Env {
 DB: D1Database; PDFS: R2Bucket; ASSETS: Fetcher; ENVIRONMENT?: string;
 INFINITEPAY_HANDLE?: string; INFINITEPAY_API_KEY?: string; RESEND_API_KEY?: string; RESEND_FROM_EMAIL?: string;
 PUBLIC_BASE_URL?: string; PUBLIC_CUSTOMER_BASE_URL?: string; BUYER_HASH_KEY?: string; PIN_PEPPER?: string; CHECKOUT_ENABLED?: string;
 ACCESS_TEAM_DOMAIN?: string; ACCESS_AUD?: string; ADMIN_ALLOWED_EMAILS?: string;
}
export function deliveryConfigReady(env:Env):boolean {
 if(!env.BUYER_HASH_KEY||env.BUYER_HASH_KEY.length<32||!env.PIN_PEPPER||env.PIN_PEPPER.length<32||
    !env.RESEND_API_KEY?.trim()||!env.RESEND_FROM_EMAIL?.trim()||!env.PUBLIC_BASE_URL||!env.DB||!env.PDFS)return false;
 return validPublicBase(env.PUBLIC_BASE_URL)&&validPublicBase(env.PUBLIC_CUSTOMER_BASE_URL||env.PUBLIC_BASE_URL);
}
export const uuid=()=>crypto.randomUUID();
export const now=()=>Math.floor(Date.now()/1000);
export const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"private, no-store","x-content-type-options":"nosniff"}});
export const plain=(s:string,status=200)=>new Response(s,{status,headers:{"content-type":"text/plain; charset=utf-8","cache-control":"no-store"}});
/** Páginas que nunca devem ser indexadas, em qualquer origem. */
const PRIVATE_PAGE_SUFFIXES=["/meus-materiais","/confirmar","/adm","/adm/produtos","/adm/alunos"];
/**
 * Cabecalhos de seguranca aplicados a toda resposta da loja. O portal ja aplica politica
 * equivalente nas rotas /pdfs; aqui a origem tecnica da loja tambem passa a responder.
 */
export function applySecurityHeaders(response:Response,contentType:string):Response{
 const h=new Headers(response.headers);
 if(!h.has("x-content-type-options"))h.set("x-content-type-options","nosniff");
 if(!h.has("x-frame-options"))h.set("x-frame-options","DENY");
 if(!h.has("referrer-policy"))h.set("referrer-policy","no-referrer");
 if(!h.has("permissions-policy"))h.set("permissions-policy","camera=(), microphone=(), geolocation=()");
 if(!h.has("strict-transport-security"))h.set("strict-transport-security","max-age=31536000; includeSubDomains");
 if(!h.has("cross-origin-opener-policy"))h.set("cross-origin-opener-policy","same-origin");
 if(!h.has("x-permitted-cross-domain-policies"))h.set("x-permitted-cross-domain-policies","none");
 if(contentType.includes("text/html")&&!h.has("content-security-policy"))
  h.set("content-security-policy","default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'");
 return new Response(response.body,{status:response.status,statusText:response.statusText,headers:h});
}
export const html=(s:string,req?:Request)=>{
 const url=req?new URL(req.url):null;
 const body=s.replaceAll("__ORIGIN__",url?.origin||"").replaceAll("__PAGE_URL__",url?url.origin+url.pathname:"");
 const isPrivate=!!url&&PRIVATE_PAGE_SUFFIXES.some(suffix=>url.pathname===suffix||url.pathname.endsWith(suffix));
 const foreign=!!url&&url.hostname!=="atpcursos.cronogramaatp.com.br";
 const headers:Record<string,string>={"content-type":"text/html; charset=utf-8","cache-control":"no-store","referrer-policy":"no-referrer","x-content-type-options":"nosniff","x-frame-options":"DENY"};
 if(foreign||isPrivate)headers["x-robots-tag"]="noindex, nofollow";
 return new Response(body,{headers});
};
/**
 * Caminho publico da loja quando montada no portal: o medidor de host e o prefixo /pdfs,
 * nao o hostname tecnico. A decisao de indexacao segue as mesmas regras de html().
 */
export function publicPathname(raw:string):string{
 try{return new URL(raw).pathname}catch{return ""}
}
export const moneyOK=(n:unknown):n is number=>Number.isSafeInteger(n)&&Number(n)>=100&&Number(n)<=20_000_000;
export const emailOK=(e:string)=>e.length>=5&&e.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
export function originOK(req:Request){const origin=req.headers.get("origin");return !origin||origin===new URL(req.url).origin;}
export async function readJSON(req:Request,max=8192):Promise<Record<string,unknown>>{
 if(Number(req.headers.get("content-length")||0)>max)throw Error("too large");
 const s=await req.text();if(s.length>max)throw Error("too large");
 const v:unknown=JSON.parse(s);if(!v||typeof v!=="object"||Array.isArray(v))throw Error("bad json");
 return v as Record<string,unknown>;
}
export async function sha256(s:string){
 const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s));
 return Array.from(new Uint8Array(b)).map(x=>x.toString(16).padStart(2,"0")).join("");
}
export async function emailHash(email:string,secret:string){
 const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const b=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(email.trim().toLowerCase()));
 return Array.from(new Uint8Array(b)).map(x=>x.toString(16).padStart(2,"0")).join("");
}
export async function adminIdentity(req:Request,env:Env):Promise<string|null>{
 if(!env.ACCESS_TEAM_DOMAIN||!env.ACCESS_AUD||!env.ADMIN_ALLOWED_EMAILS)return null;
 const base=env.ACCESS_TEAM_DOMAIN.replace(/\/$/,"");
 if(!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(base))return null;
 const token=req.headers.get("Cf-Access-Jwt-Assertion");if(!token)return null;
 try{
  const jwks=createRemoteJWKSet(new URL(base+"/cdn-cgi/access/certs"));
  const {payload}=await jwtVerify(token,jwks,{issuer:base,audience:env.ACCESS_AUD,algorithms:["RS256"]});
  const email=typeof payload.email==="string"?payload.email.toLowerCase():"";
  const allow=env.ADMIN_ALLOWED_EMAILS.split(",").map(x=>x.trim().toLowerCase());
  return email&&allow.includes(email)?email:null;
 }catch{return null;}
}
