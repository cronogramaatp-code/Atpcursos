/** Public storefront mount. Admin and private assets stay at the store origin. */
export const PORTAL_ORIGIN = "https://atpconcursos.pages.dev";
export const STORE_PREFIX = "/pdfs";
export const PORTAL_STORE_BASE = PORTAL_ORIGIN + STORE_PREFIX;
export function validPublicBase(value: string): boolean {
 try {
  const u = new URL(value);
  return u.protocol === "https:" && !u.username && !u.password && !u.port && !u.search && !u.hash &&
   (u.pathname === "/" || (u.origin === PORTAL_ORIGIN && u.pathname === STORE_PREFIX));
 } catch { return false; }
}
export function customerBase(env: {PUBLIC_BASE_URL?:string;PUBLIC_CUSTOMER_BASE_URL?:string}):string {
 const raw = env.PUBLIC_CUSTOMER_BASE_URL || env.PUBLIC_BASE_URL || "";
 if (!validPublicBase(raw)) throw Error("INVALID_CUSTOMER_BASE");
 return raw.replace(/\/$/,"");
}
export function publicStoreRoute(path:string,method:string):boolean {
 if (/%|\\|\/\//.test(path)) return false;
 if(method==="GET") return [
  /^\/(?:loja|meus-materiais|confirmar|ofertas|oferta-0[1-4]|app\.js|manifest\.webmanifest)$/,
  /^\/produto\/[a-z0-9-]+$/, /^\/brand\/(?:covers\/[a-z0-9-]+\.svg|[a-zA-Z0-9_.-]+)$/, /^\/api\/(?:products|recommendations|customer\/me)$/,
  /^\/api\/products\/[a-z0-9-]+$/, /^\/api\/(?:bundle-download|download)\/[a-f0-9-]{72}$/i,
  /^\/api\/courtesy\/[a-f0-9]{64}$/i,
  /^\/api\/customer\/purchases\/(?:bundle|legacy)\/[a-f0-9-]{36}\/download$/i,
  /^\/api\/customer\/courtesies\/[a-f0-9-]{36}\/download$/i
 ].some(r=>r.test(path));
 if(method==="POST")return /^\/api\/(?:quote|checkout|presence|webhooks\/infinitepay|customer\/(?:login|logout|request-reset|action\/(?:password_reset|email_change)))$/.test(path);
 return false;
}
/** Store templates contain static root-relative paths. Prefix only those known paths. */
export function prefixTemplate(value:string):string {
 return value.replace(/(["'])(\/(?:api\/|brand\/|produto\/|loja\b|ofertas\b|oferta-0|meus-materiais\b|confirmar\b|app\.js\b|manifest\.webmanifest\b))/g,
  (_m,quote,path)=>quote+STORE_PREFIX+path);
}
