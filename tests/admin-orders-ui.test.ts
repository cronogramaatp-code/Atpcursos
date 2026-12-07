import test from "node:test";
import assert from "node:assert/strict";
import app from "../src/index";
import { adminOrdersPage } from "../src/admin-orders-ui";

const ctx = { waitUntil() {} } as any;
// Stubs mínimos: a rota administrativa só alcança o gate do Access quando D1/R2 existem.
const env: any = { ENVIRONMENT: "production", DB: { prepare() { throw new Error("unused"); } }, PDFS: {} };
const get = (url: string) => app.fetch(new Request(url), env, ctx);

test("painel de pedidos existe e expoe os pontos de montagem corretos", () => {
  const page = adminOrdersPage();
  for (const mount of ['id="orders"', 'id="coupons"', 'id="coupon"', 'id="refundNote"', 'id="moreOrders"', 'id="ordersMsg"', 'id="couponMsg"'])
    assert.ok(page.includes(mount), "faltou " + mount);
  // As acoes precisam apontar para as rotas administrativas reais.
  assert.ok(page.includes("/api/admin/orders"));
  assert.ok(page.includes("/refund"));
  assert.ok(page.includes("/api/admin/coupons"));
  assert.ok(page.includes("deactivate"));
  assert.ok(page.includes("activate"));
});

test("painel de pedidos e somente leitura no HTML: sem chaves ou calculo de preco", () => {
  const page = adminOrdersPage();
  assert.equal(page.includes("INFINITEPAY"), false);
  assert.equal(page.includes("RESEND"), false);
  assert.equal(/priceCents|totalCents/.test(page), false, "o painel nao calcula preco no navegador");
  // Toda interpolacao de dados de comprador passa por escape.
  assert.ok(page.includes("const esc=v=>String(v??'')"));
});

test("navegacao administrativa inclui a nova secao em todas as telas", async () => {
  const orders = await get("https://atpcursos.cronogramaatp.com.br/adm/pedidos");
  // Sem Cloudflare Access configurado a rota nao entrega conteudo administrativo.
  assert.equal(orders.status, 503);
  const page = adminOrdersPage();
  for (const link of ['href="/adm"', 'href="/adm/produtos"', 'href="/adm/pedidos"', 'href="/adm/alunos"'])
    assert.ok(page.includes(link), "menu sem " + link);
});

test("rota /adm/pedidos esta atras do Cloudflare Access", async () => {
  const response = await get("https://atpcursos.cronogramaatp.com.br/adm/pedidos");
  assert.equal(response.status, 503);
  const text = await response.text();
  assert.match(text, /Access ainda não configurado/);
  assert.equal(text.includes("Pedidos e cupons"), false, "nao pode vazar a tela sem autenticacao");
});

test("rota administrativa de pedidos nao e montada no namespace publico do portal", async () => {
  const response = await get("https://atpcursos.cronogramaatp.com.br/pdfs/adm/pedidos");
  assert.equal(response.status, 404);
});
