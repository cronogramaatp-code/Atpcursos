import { customerBase } from "./domain/public-store";
import { Env, json, uuid, readJSON, moneyOK, emailOK, emailHash, sha256, now, deliveryConfigReady } from "./infra";
import { buildCheckoutRequest, buildPaymentCheckRequest } from "./domain/infinitepay-request";
import { quotePrice } from "./domain/pricing";
import { couponProblem, normalizeCouponCode, type CouponRow } from "./domain/coupon";
import { fulfillOrder } from "./fulfillment";
import { notifyConfirmedSale } from "./sale-alerts";
import { isTrustedCheckoutUrl,verifiedPaymentAmount } from "./domain/infinitepay";
type P={id:string;title:string;price_cents:number;original_key:string};
const isUUID=(v:string)=>/^[a-f0-9-]{36}$/i.test(v);
/** Freio de abuso: um comprador não deve gerar links de pagamento sem limite. */
export const CHECKOUT_WINDOW_MINUTES=15;
export const MAX_PENDING_CHECKOUTS=3;
export async function loadCoupon(env:Env,code:string){
 if(!code)return null;
 return await env.DB.prepare("SELECT c.id,c.code,c.kind,c.value,c.min_cents,c.max_uses,c.active,(SELECT COUNT(*) FROM coupon_redemptions r WHERE r.coupon_id=c.id) AS uses,CASE WHEN c.expires_at IS NOT NULL AND c.expires_at<=datetime('now') THEN 1 ELSE 0 END AS expired,CASE WHEN c.starts_at IS NOT NULL AND c.starts_at>datetime('now') THEN 1 ELSE 0 END AS not_started FROM coupons c WHERE c.code=?")
  .bind(code).first<CouponRow>();
}
export async function quote(env:Env,email:string,ids:string[],rawCoupon:unknown=""){
 if(!env.BUYER_HASH_KEY)throw Error("hash secret unavailable");
 if(!emailOK(email)||ids.length===0||ids.length>20||new Set(ids).size!==ids.length)throw Error("invalid order");
 const products:P[]=[];
 for(const id of ids) {
  if(!isUUID(id))throw Error("invalid order");
  const p=await env.DB.prepare("SELECT p.id,p.title,p.price_cents, (SELECT f.original_key FROM product_files f WHERE f.product_id=p.id AND f.original_key IS NOT NULL AND f.original_key<>'' ORDER BY f.position,f.created_at,f.id LIMIT 1) AS original_key FROM products p WHERE p.id=? AND p.status='published'")
   .bind(id).first<P>();
  if(!p||!moneyOK(p.price_cents)||!p.original_key)throw Error("invalid order");
  products.push(p);
 }
 const fullCents=products.reduce((sum,p)=>sum+p.price_cents,0);
 // Coupon is validated server-side against the catalogue price, never the client total.
 let coupon:CouponRow|null=null;
 const requested=typeof rawCoupon==="string"?rawCoupon.trim():"";
 if(requested){
  const code=normalizeCouponCode(requested);
  if(!code)throw Error("coupon unavailable");
  coupon=await loadCoupon(env,code);
  const problem=couponProblem(coupon,fullCents);
  if(problem==="minimum")throw Error("coupon minimum");
  if(problem)throw Error("coupon unavailable");
 }
 const hash=await emailHash(email,env.BUYER_HASH_KEY);
 const result=await env.DB.prepare("SELECT COUNT(*) AS n FROM orders WHERE buyer_email_hash=? AND status IN ('paid','delivered')")
  .bind(hash).first<{n:number}>();
 const pricing=quotePrice(products.map(p=>({id:p.id,priceCents:p.price_cents})),result?.n||0,
  coupon?{code:coupon.code,kind:coupon.kind,value:coupon.value}:null);
 return {products,hash,pricing,coupon};
}
export async function createCheckout(req:Request,env:Env){
 if(env.CHECKOUT_ENABLED!=="true"||!(env.INFINITEPAY_API_KEY?.trim()||env.INFINITEPAY_HANDLE?.trim())||!deliveryConfigReady(env))return json({error:"Pagamento ou entrega digital ainda em configuração"},503);
 const required=await env.DB.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name IN ('bundle_release_schedule','admin_pin_accounts','customer_order_links','payment_event_retries') AND type IN ('table','view')").first<{n:number}>();
 if(required?.n!==4)return json({error:"Atualização da biblioteca pendente; compra indisponível"},503);
 const d=await readJSON(req),name=typeof d.name==="string"?d.name.trim():"",
 email=typeof d.email==="string"?d.email.trim().toLowerCase():"",
 ids=Array.isArray(d.productIds)&&d.productIds.every(x=>typeof x==="string")?d.productIds as string[]:[];
 if(name.length<2||name.length>120||/[<>\x00-\x1f]/.test(name)||!emailOK(email))return json({error:"Nome ou e-mail inválidos"},422);
 const {products,hash,pricing,coupon}=await quote(env,email,ids,d.coupon),orderId=uuid();
 // Antes de criar qualquer cobrança: conter geração em massa de links por um mesmo
 // comprador. Pedidos pagos/entregues não contam, então a compra legítima não trava.
 const pending=await env.DB.prepare("SELECT COUNT(*) AS n FROM orders WHERE buyer_email_hash=? AND status='pending' AND created_at>datetime('now',?)")
  .bind(hash,"-"+CHECKOUT_WINDOW_MINUTES+" minutes").first<{n:number}>();
 if((pending?.n||0)>=MAX_PENDING_CHECKOUTS)
  return json({error:"Muitas tentativas de pagamento. Aguarde alguns minutos."},429);
 // Read and validate all bundle files before inserting any order rows.
 const fileSets: {itemId:string;product:P}[]=[];
 for(const p of products){
  const files=await env.DB.prepare("SELECT COUNT(*) AS n,COALESCE(SUM(CASE WHEN id='' OR original_key='' OR title='' THEN 1 ELSE 0 END),0) AS invalid FROM product_files WHERE product_id=?")
   .bind(p.id).first<{n:number;invalid:number}>();
  if(!files?.n||files.invalid)throw Error("product invalid");
  fileSets.push({itemId:uuid(),product:p});
 }
 // D1 batch executes these statements as one transaction: a failure rolls back
 // the order and its immutable product-file snapshots before payment creation.
 const statements:D1PreparedStatement[]=[
  env.DB.prepare("INSERT INTO orders(id,buyer_name,buyer_email,buyer_email_hash,status,total_cents,full_cents,discount_cents,discount_rate,provider_order_nsu,coupon_code,coupon_discount_cents) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
   .bind(orderId,name,email,hash,"pending",pricing.totalCents,pricing.fullCents,pricing.discountCents,pricing.ratePercent,orderId,pricing.couponCode,pricing.couponDiscountCents)
 ];
 for(const {itemId,product:p} of fileSets){
  statements.push(env.DB.prepare("INSERT INTO order_items(id,order_id,product_id,title_snapshot,price_snapshot_cents,original_key_snapshot) VALUES(?,?,?,?,?,?)")
   .bind(itemId,orderId,p.id,p.title,p.price_cents,p.original_key));
  // One SQL statement per product, not one per PDF. Published file sets are immutable.
  statements.push(env.DB.prepare("INSERT INTO order_item_files(id,order_item_id,product_file_id,title_snapshot,original_key_snapshot,position) SELECT lower(hex(randomblob(16))),?,id,title,original_key,ROW_NUMBER() OVER(ORDER BY position,created_at,id)-1 FROM product_files WHERE product_id=?")
   .bind(itemId,p.id));
 }
 if(coupon&&pricing.couponDiscountCents>0)
  statements.push(env.DB.prepare("INSERT INTO coupon_redemptions(coupon_id,order_id,discount_cents) VALUES(?,?,?)")
   .bind(coupon.id,orderId,pricing.couponDiscountCents));
 // O gatilho do banco recusa redencao de cupom esgotado/inativo: o lote inteiro volta atras,
 // inclusive o pedido, antes de existir qualquer cobranca.
 try{ await env.DB.batch(statements); }
 catch(err){ if(/coupon/i.test(err instanceof Error?err.message:""))throw Error("coupon unavailable"); throw err; }
 const origin=customerBase(env);
 const provider=buildCheckoutRequest({handle:env.INFINITEPAY_HANDLE,apiKey:env.INFINITEPAY_API_KEY},
  {id:orderId,totalCents:pricing.totalCents,name,email,origin},Date.now());
 const r=await fetch("https://api.checkout.infinitepay.io/links",{
  method:"POST",headers:provider.headers,body:JSON.stringify(provider.body)});
 const res=await r.json() as {url?:string;link?:string;checkout_url?:string};
 const checkoutUrl=res.url||res.link||res.checkout_url||"";
 const valid=isTrustedCheckoutUrl(checkoutUrl);
 if(!r.ok||!valid){
  await env.DB.prepare("UPDATE orders SET status='checkout_failed' WHERE id=? AND status='pending'").bind(orderId).run();
  return json({error:"Não foi possível abrir pagamento"},502);
 }
 return json({orderId,checkoutUrl,pricing});
}
export async function confirmPayment(env:Env,id:string,transaction:string,slug:string){
 if(!(env.INFINITEPAY_API_KEY?.trim()||env.INFINITEPAY_HANDLE?.trim())||!isUUID(id)||transaction.length<4||slug.length<2)return false;
 const order=await env.DB.prepare("SELECT total_cents,status FROM orders WHERE id=?").bind(id)
  .first<{total_cents:number;status:string}>();
 if(!order||order.status==="refunded")return false;
 if(["paid","delivered"].includes(order.status))return true;
 if(order.status!=="pending")return false;
 const provider=buildPaymentCheckRequest({handle:env.INFINITEPAY_HANDLE,apiKey:env.INFINITEPAY_API_KEY},id,transaction,slug);
 const r=await fetch("https://api.checkout.infinitepay.io/payment_check",{
  method:"POST",headers:provider.headers,body:JSON.stringify(provider.body)});
 if(!r.ok)return false;
 const j=await r.json() as {success?:boolean;paid?:boolean;amount?:number};
 if(!verifiedPaymentAmount(j,order.total_cents))return false;
 const update=await env.DB.prepare("UPDATE orders SET status='paid',transaction_nsu=?,paid_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending'")
  .bind(transaction,id).run();
 if((update.meta?.changes||0)!==1)return false;
 // Register verified buyers as students without requiring an account password.
 // Password creation is always an email-confirmed optional action.
 try{
  const buyer=await env.DB.prepare("SELECT buyer_name,buyer_email,buyer_email_hash FROM orders WHERE id=?")
   .bind(id).first<{buyer_name:string;buyer_email:string;buyer_email_hash:string}>();
  if(buyer)await env.DB.prepare("INSERT OR IGNORE INTO customers(id,full_name,email,email_hash) VALUES(?,?,?,?)")
   .bind(uuid(),buyer.buyer_name,buyer.buyer_email,buyer.buyer_email_hash).run();
 }catch{
  // A transient account-provisioning failure must not invalidate verified payment.
  // Reconciliation may backfill after recovery.
 }
 return true;
}
export async function receiveWebhook(req:Request,env:Env,ctx:ExecutionContext){
 const d=await readJSON(req,8192);
 const id=typeof d.order_nsu==="string"?d.order_nsu:"",
 transaction=typeof d.transaction_nsu==="string"?d.transaction_nsu:"",
 slug=typeof d.invoice_slug==="string"?d.invoice_slug:typeof d.slug==="string"?d.slug:"";
 if(!isUUID(id)||transaction.length<4||slug.length<2||slug.length>160)return json({error:"Evento inválido"},400);
 const exists=await env.DB.prepare("SELECT id FROM orders WHERE id=?").bind(id).first();
 if(!exists)return json({error:"Pedido desconhecido"},400);
 // Stable identifier for the provider event triple prevents unbounded duplicates.
 // Include the invoice slug so a different, legitimate event is never suppressed.
 const eventId=await sha256(id+"\u0000"+transaction+"\u0000"+slug);
 await env.DB.prepare("INSERT OR IGNORE INTO payment_events(id,order_id,transaction_nsu,status) VALUES(?,?,?,?)")
  .bind(eventId,id,transaction,"received:"+slug).run();
 // No automatic fulfillment until payment_check verifies the amount server-to-server.
 ctx.waitUntil((async()=>{
  try{if(await confirmPayment(env,id,transaction,slug)){
   await env.DB.prepare("UPDATE payment_events SET status='reconciled' WHERE id=? AND status LIKE 'received:%'").bind(eventId).run();
   await Promise.allSettled([fulfillOrder(env,id),notifyConfirmedSale(env,id)]);
  }}
  catch{/* Durable event is retained for scheduled reconciliation. */}
 })());
 return json({success:true,message:null});
}
export async function reconcile(env:Env){
 // Least-attempted first: ten persistently failing events cannot block all new ones.
 const events=await env.DB.prepare("SELECT e.id,e.order_id,e.transaction_nsu,e.status FROM payment_events e LEFT JOIN payment_event_retries a ON a.event_id=e.id WHERE e.status LIKE 'received:%' ORDER BY COALESCE(a.attempts,0) ASC,e.created_at ASC,e.id ASC LIMIT 10")
  .all<{id:string;order_id:string;transaction_nsu:string;status:string}>();
 for(const e of events.results){
  try{
   await env.DB.prepare("INSERT INTO payment_event_retries(event_id,attempts,last_attempt_unix) VALUES(?,1,?) ON CONFLICT(event_id) DO UPDATE SET attempts=payment_event_retries.attempts+1,last_attempt_unix=excluded.last_attempt_unix")
    .bind(e.id,now()).run();
   if(await confirmPayment(env,e.order_id,e.transaction_nsu,e.status.slice(9))){
    await env.DB.prepare("UPDATE payment_events SET status='reconciled' WHERE id=?").bind(e.id).run();
    await Promise.allSettled([fulfillOrder(env,e.order_id),notifyConfirmedSale(env,e.order_id)]);
   }
  }catch{}
 }
 const pending=await env.DB.prepare("SELECT id FROM orders WHERE status='paid' ORDER BY MAX(COALESCE((SELECT MAX(updated_at) FROM bundle_deliveries WHERE order_id=orders.id),''),COALESCE((SELECT updated_at FROM bundle_notifications WHERE order_id=orders.id),''),COALESCE((SELECT MAX(updated_at) FROM deliveries WHERE order_id=orders.id),''),COALESCE(paid_at,'')) ASC,id ASC LIMIT 10").all<{id:string}>();
 for(const o of pending.results)try{await Promise.allSettled([fulfillOrder(env,o.id),notifyConfirmedSale(env,o.id)])}catch{}
 // Reconcile missed alerts, including already delivered orders, without blocking payment settlement.
 try {
  const missed=await env.DB.prepare("SELECT o.id FROM orders o LEFT JOIN sale_alerts a ON a.order_id=o.id WHERE o.status IN ('paid','delivered') AND (a.order_id IS NULL OR a.status='error') ORDER BY o.paid_at DESC LIMIT 20").all<{id:string}>();
  for(const o of missed.results)try{await notifyConfirmedSale(env,o.id)}catch{}
 }catch{/* The notification migration may not have run; never block reconciliation. */}

}
