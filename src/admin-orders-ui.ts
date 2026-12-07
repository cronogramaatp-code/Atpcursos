import { layout, adminSide } from "./ui";

/**
 * Painel de pedidos e cupons. Operações reais ficam nas rotas /api/admin/*,
 * sempre atrás de Cloudflare Access + PIN. Nada é calculado no navegador.
 */
export function adminOrdersPage() {
  return layout(`<div class="admin">${adminSide}<section>
<span class="eyebrow">Financeiro</span><h1>Pedidos e cupons</h1>
<p class="muted">Registre o estorno confirmado no painel da InfinitePay e gerencie cupons promocionais. O estorno revoga o acesso imediatamente porque todo download exige pedido pago ou entregue.</p>

<div class="section-heading"><div><h2>Pedidos</h2><p>Somente pedidos pagos ou entregues podem ser estornados.</p></div></div>
<div class="card"><label>Motivo do estorno (opcional, aplicado à próxima ação)<input id="refundNote" maxlength="200" placeholder="Ex.: reembolso solicitado pelo comprador"></label></div>
<div class="card" style="overflow:auto;margin-top:16px"><table class="table"><thead><tr><th>Data</th><th>Comprador</th><th>Status</th><th>Valor</th><th>Cupom</th><th>Arquivos</th><th>Ação</th></tr></thead><tbody id="orders"><tr><td colspan="7" class="muted">Carregando pedidos...</td></tr></tbody></table>
<button class="btn light" id="moreOrders" type="button" hidden>Carregar mais pedidos</button></div>
<p id="ordersMsg" role="status"></p>

<div class="section-heading"><div><h2>Cupons</h2><p>O limite de usos é garantido por gatilho no banco, não apenas pela aplicação.</p></div></div>
<div class="card"><h3>Novo cupom</h3><form id="coupon">
<div class="formgrid">
<label>Código<input name="code" required maxlength="32" placeholder="LANCAMENTO"></label>
<label>Tipo<select name="kind"><option value="percent">Percentual</option><option value="fixed">Valor fixo (centavos)</option></select></label>
<label>Valor<input name="value" type="number" min="1" required></label>
<label>Mínimo de compra (centavos)<input name="minCents" type="number" min="0" value="0"></label>
<label>Limite de usos (vazio = ilimitado)<input name="maxUses" type="number" min="1"></label>
<label>Expira em (AAAA-MM-DD ou AAAA-MM-DD HH:MM:SS)<input name="expiresAt" maxlength="19"></label>
</div><button class="btn" type="submit">Criar cupom</button><p id="couponMsg" role="status"></p></form></div>
<div id="coupons" class="card" aria-live="polite">Carregando cupons...</div>
</section></div>
<script>
(()=>{"use strict";
const $=s=>document.querySelector(s);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const brl=c=>(Number(c||0)/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const labels={pending:'Aguardando pagamento',checkout_failed:'Pagamento não concluído',paid:'Pago',delivered:'Entregue',refunded:'Estornado'};
const data=v=>{if(!v)return '';const d=new Date(String(v).replace(' ','T')+(String(v).length<=19?'Z':''));return isNaN(d)?esc(v):d.toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})};
async function req(url,method,data){
 const r=await fetch(url,{method:method||'GET',headers:data?{'content-type':'application/json'}:{},body:data?JSON.stringify(data):undefined});
 const j=await r.json().catch(()=>({}));
 if(!r.ok)throw Error(j.error||'Falha na operação');
 return j;
}
function say(sel,msg){const el=$(sel);if(el)el.textContent=msg}
let offset=0;
async function loadOrders(more){
 if(!more){offset=0}
 say('#ordersMsg','');
 try{
  const j=await req('/api/admin/orders?offset='+offset);
  const body=$('#orders');
  if(!more)body.replaceChildren();
  if(!j.orders.length&&!more){const tr=document.createElement('tr');const td=document.createElement('td');td.colSpan=7;td.className='muted';td.textContent='Nenhum pedido neste ambiente.';tr.append(td);body.append(tr)}
  for(const o of j.orders){
   const tr=document.createElement('tr');
   const cells=[data(o.created_at),o.buyer_name+' ('+o.buyer_email+')',labels[o.status]||o.status,brl(o.total_cents),o.coupon_code?o.coupon_code+' '+brl(o.coupon_discount_cents):'—',String(o.file_count)];
   for(const c of cells){const td=document.createElement('td');td.textContent=c;tr.append(td)}
   const action=document.createElement('td');
   if(o.status==='paid'||o.status==='delivered'){
    const b=document.createElement('button');b.className='btn light';b.type='button';b.textContent='Registrar estorno';
    b.addEventListener('click',async()=>{
     if(!confirm('Confirmar estorno do pedido '+o.id.slice(0,8)+'? O acesso será revogado.'))return;
     b.disabled=true;
     try{await req('/api/admin/orders/'+o.id+'/refund','POST',{note:($('#refundNote')&&$('#refundNote').value||'').slice(0,200)});say('#ordersMsg','Estorno registrado e acesso revogado.');await loadOrders(false)}
     catch(e){say('#ordersMsg',e.message);b.disabled=false}
    });
    action.append(b);
   } else if(o.status==='refunded'){action.textContent='Acesso revogado'}
   else{action.textContent='—'}
   tr.append(action);
   body.append(tr);
  }
  offset=j.nextOffset===null||j.nextOffset===undefined?null:j.nextOffset;
  $('#moreOrders').hidden=offset===null;
 }catch(e){say('#ordersMsg',e.message)}
}
$('#moreOrders').addEventListener('click',()=>loadOrders(true));
async function loadCoupons(){
 try{
  const j=await req('/api/admin/coupons?offset=0');
  const host=$('#coupons');host.replaceChildren();
  if(!j.coupons.length){host.textContent='Nenhum cupom cadastrado.';return}
  const table=document.createElement('table');table.className='table';
  const head=document.createElement('thead');const hr=document.createElement('tr');
  for(const t of ['Código','Tipo','Valor','Usos','Expira','Situação','Ação']){const th=document.createElement('th');th.textContent=t;hr.append(th)}
  head.append(hr);table.append(head);
  const body=document.createElement('tbody');
  for(const c of j.coupons){
   const tr=document.createElement('tr');
   const tipo=c.kind==='percent'?'Percentual':'Valor fixo';
   const valor=c.kind==='percent'?c.value+'%':brl(c.value);
   const usos=String(c.uses)+(c.max_uses?' / '+c.max_uses:' / ilimitado');
   for(const v of [c.code,tipo,valor,usos,data(c.expires_at)||'não expira',c.active?'Ativo':'Inativo']){const td=document.createElement('td');td.textContent=v;tr.append(td)}
   const action=document.createElement('td');
   const b=document.createElement('button');b.className='btn light';b.type='button';b.textContent=c.active?'Desativar':'Ativar';
   b.addEventListener('click',async()=>{
    b.disabled=true;
    try{await req('/api/admin/coupons/'+c.id+'/'+(c.active?'deactivate':'activate'),'POST');await loadCoupons()}
    catch(e){b.disabled=false;say('#couponMsg',e.message)}
   });
   action.append(b);tr.append(action);body.append(tr);
  }
  table.append(body);host.append(table);
 }catch(e){const host=$('#coupons');if(host)host.textContent=e.message}
}
$('#coupon').addEventListener('submit',async ev=>{
 ev.preventDefault();
 const f=new FormData(ev.target);
 const payload={code:f.get('code'),kind:f.get('kind'),value:Number(f.get('value')),
  minCents:Number(f.get('minCents')||0),
  maxUses:f.get('maxUses')?Number(f.get('maxUses')):null,
  expiresAt:String(f.get('expiresAt')||'').trim()||null};
 say('#couponMsg','Criando cupom...');
 try{await req('/api/admin/coupons','POST',payload);ev.target.reset();say('#couponMsg','Cupom criado.');await loadCoupons()}
 catch(e){say('#couponMsg',e.message)}
});
loadOrders(false);loadCoupons();
})();
</script>`, "Pedidos e cupons", true);
}
