// Simulacao ponta a ponta do ciclo de compra (sem dinheiro real, sem rede).
// Usa os modulos reais: checkout, webhook, verificacao server-side, entrega, marca d'agua,
// biblioteca, liberacao progressiva e estorno. Roda com: node --import tsx lifecycle.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import { createCheckout, receiveWebhook } from "./src/checkout";
import { fulfillOrder } from "./src/fulfillment";
import { listCustomerPurchases, downloadPurchasedFile } from "./src/customer-purchases";
import { refundOrder } from "./src/admin-orders";

const ROOT = process.argv[2] || ".";
const OUT = process.argv[3] || "./out";
mkdirSync(OUT, { recursive: true });

const PRODUCT = "11111111-1111-4111-8111-111111111111";
const CUSTOMER_EMAIL = "comprador.simulado@example.com";
const BUYER = "Ana Paula Ferreira";
const ADMIN = "cronogramaatp@gmail.com";
const SLUG = "combo-simulado-8";

const sqlite = new DatabaseSync(":memory:");
for (const f of readdirSync("migrations").filter(x => x.endsWith(".sql")).sort())
  sqlite.exec(readFileSync("migrations/" + f, "utf8"));

// Catalogo real (8 arquivos) + produto publicado.
sqlite.prepare("INSERT INTO products(id,slug,title,category,contest,discipline,description,price_cents,status) VALUES(?,?,?,?,?,?,?,?,?)")
  .run(PRODUCT, SLUG, "Combo 8 Simulados â€” GCM Teste", "Combos", "GCM Teste", "Conhecimentos gerais", "Oito simulados comentados.", 3700, "draft");
for (let i = 0; i < 8; i++)
  sqlite.prepare("INSERT INTO product_files(id,product_id,title,original_key,position,size_bytes,page_count) VALUES(?,?,?,?,?,?,?)")
    .run("f" + i, PRODUCT, `Simulado 0${i + 1}`, `originals/f${i}.pdf`, i, 1000, 10);
sqlite.prepare("UPDATE products SET status='published' WHERE id=?").run(PRODUCT);
sqlite.prepare("INSERT INTO store_settings(key,value) VALUES('sales_alert_to',?)").run(ADMIN);

function prepare(sql) {
  let args = [];
  const self = {
    bind(...next) { args = next; return self; },
    async run() { const r = sqlite.prepare(sql).run(...args); return { meta: { changes: r.changes } }; },
    async first() { return sqlite.prepare(sql).get(...args); },
    async all() { return { results: sqlite.prepare(sql).all(...args) }; },
  };
  return self;
}
const DB = {
  prepare,
  async batch(statements) {
    sqlite.exec("BEGIN");
    try { const out = []; for (const s of statements) out.push(await s.run()); sqlite.exec("COMMIT"); return out; }
    catch (e) { sqlite.exec("ROLLBACK"); throw e; }
  },
};

// Um PDF real gera a marca d'agua; os 8 arquivos compartilham a mesma origem na simulacao.
const sourcePdf = readFileSync(ROOT + "/reports/watermark/origem.pdf");
const fontBytes = readFileSync("public/fonts/NotoSans-Regular.ttf");
const stored = new Map();
const PDFS = {
  async get(key) {
    if (key.startsWith("personalized-bundles/")) {
      const buf = stored.get(key);
      return buf ? { size: buf.length, async arrayBuffer() { return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength); } } : null;
    }
    return { size: sourcePdf.length, async arrayBuffer() { return sourcePdf.buffer.slice(sourcePdf.byteOffset, sourcePdf.byteOffset + sourcePdf.byteLength); } };
  },
  async put(key, data) { stored.set(key, Buffer.from(data)); return {}; },
  async head(key) { return key.startsWith("originals/") ? { size: sourcePdf.length } : null; },
};
const ASSETS = {
  async fetch() {
    return new Response(fontBytes, { status: 200, headers: { "content-type": "font/ttf" } });
  },
};

const env = {
  ENVIRONMENT: "production",
  CHECKOUT_ENABLED: "true",
  INFINITEPAY_API_KEY: "simulacao-sem-valor-real",
  INFINITEPAY_HANDLE: "leandrojsouza",
  BUYER_HASH_KEY: "b".repeat(64),
  PIN_PEPPER: "p".repeat(64),
  RESEND_API_KEY: "simulacao-sem-valor-real",
  RESEND_FROM_EMAIL: "ATP Concursos <nao-responda@atpcursos.cronogramaatp.com.br>",
  PUBLIC_BASE_URL: "https://atpcursos.example",
  PUBLIC_CUSTOMER_BASE_URL: "https://atpconcursos.pages.dev/pdfs",
  DB, PDFS, ASSETS,
};

// Provedor simulado: link de checkout, payment_check e Resend. Contabiliza chamadas.
let provider = { links: 0, paymentCheck: 0, emails: 0, lastEmail: null, amountPaid: 3700 };
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const target = String(url);
  if (target.endsWith("/links")) {
    provider.links++;
    return Response.json({ url: "https://checkout.infinitepay.io/link/simulado" });
  }
  if (target.endsWith("/payment_check")) {
    provider.paymentCheck++;
    return Response.json({ success: true, paid: true, amount: provider.amountPaid });
  }
  if (target.includes("api.resend.com/emails")) {
    provider.emails++;
    provider.lastEmail = JSON.parse(String(init.body));
    return Response.json({ id: "email-simulado-" + provider.emails });
  }
  throw new Error("chamada de rede inesperada na simulacao: " + target);
};

const pending = [];
const ctx = { waitUntil(promise) { pending.push(promise); } };
const drain = async () => { while (pending.length) await pending.shift(); };

// Acompanha o relogio da liberacao: o pagamento e movido 8 dias para tras depois da
// confirmacao, para observar todo o cronograma sem esperar sete dias reais.
const report = { steps: [], checks: {} };
const step = (name, detail) => report.steps.push({ name, ...detail });

try {
  // 1. Checkout
  const checkoutResponse = await createCheckout(new Request("https://atpcursos.example/api/checkout", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: BUYER, email: CUSTOMER_EMAIL, productIds: [PRODUCT] }),
  }), env);
  const checkout = await checkoutResponse.json();
  step("checkout_criado", { http: checkoutResponse.status, checkoutUrl: checkout.checkoutUrl, totalCents: checkout.pricing.totalCents });
  const orderId = checkout.orderId;
  report.checks.checkout_http_200 = checkoutResponse.status === 200;
  report.checks.checkout_url_confiavel = checkout.checkoutUrl === "https://checkout.infinitepay.io/link/simulado";
  report.checks.produto_unico_3700 = checkout.pricing.totalCents === 3700;

  // 2. Webhook do provedor (duas entregas iguais: idempotencia)
  const webhookBody = JSON.stringify({ order_nsu: orderId, transaction_nsu: "tx-simulado-0001", invoice_slug: "slug-simulado-1" });
  for (let i = 0; i < 2; i++) {
    const r = await receiveWebhook(new Request("https://atpcursos.example/api/webhooks/infinitepay", {
      method: "POST", headers: { "content-type": "application/json" }, body: webhookBody,
    }), env, ctx);
    await drain();
    step("webhook_" + (i + 1), { http: r.status });
  }
  const orderAfterWebhook = sqlite.prepare("SELECT status,total_cents,transaction_nsu,paid_at FROM orders WHERE id=?").get(orderId);
  const events = sqlite.prepare("SELECT status FROM payment_events WHERE order_id=?").all(orderId);
  step("pedido_pos_webhook", { status: orderAfterWebhook.status, eventos: events.length });
  report.checks.pagamento_confirmado_no_servidor = orderAfterWebhook.status === "paid" || orderAfterWebhook.status === "delivered";
  report.checks.webhook_idempotente_um_evento = events.length === 1;
  report.checks.payment_check_chamado = provider.paymentCheck >= 1;

  // 3. Primeira entrega: apenas o arquivo liberado imediatamente
  await fulfillOrder(env, orderId);
  await drain();
  const firstPass = sqlite.prepare("SELECT COUNT(*) n FROM bundle_deliveries WHERE order_id=? AND status IN ('ready','sent')").get(orderId);
  const firstEmail = provider.lastEmail;
  step("entrega_inicial", { arquivosPreparados: firstPass.n, emailEnviado: provider.emails > 0 });
  report.checks.primeiro_pdf_liberado_imediatamente = firstPass.n >= 1;
  report.checks.email_com_link_enviado = provider.emails >= 1;
  const titulosNoEmail = firstEmail ? (firstEmail.text.match(/Simulado 0\d/g) || []) : [];
  report.emailTitlesAtFirstNotice = titulosNoEmail;
  report.checks.email_nao_envia_bloqueado = titulosNoEmail.length === 1;

  // 4. Avanca o relogio: pagamento passa a ter 8 dias completos
  sqlite.prepare("UPDATE orders SET paid_at=datetime('now','-8 days') WHERE id=?").run(orderId);
  for (let i = 0; i < 6; i++) { await fulfillOrder(env, orderId); await drain(); }
  const deliveries = sqlite.prepare("SELECT COUNT(*) n FROM bundle_deliveries WHERE order_id=? AND status IN ('ready','sent')").get(orderId);
  const orderFinal = sqlite.prepare("SELECT status FROM orders WHERE id=?").get(orderId);
  const schedule = sqlite.prepare("SELECT COUNT(*) n, MIN(release_at) first_release, MAX(release_at) last_release FROM bundle_release_schedule WHERE order_id=?").get(orderId);
  const daysSpan = Math.round((schedule.last_release - schedule.first_release) / 86400);
  step("liberacao_completa", { arquivos: deliveries.n, statusPedido: orderFinal.status, diasEntrePrimeiroEUltimo: daysSpan });
  report.checks.todos_os_8_arquivos_preparados = deliveries.n === 8;
  report.checks.pedido_marcado_entregue = orderFinal.status === "delivered";
  report.checks.cronograma_cobre_7_dias = daysSpan === 7;
  report.checks.primeiro_liberado_no_pagamento = schedule.first_release <= Math.floor(Date.now() / 1000) - 6 * 86400;

  // 5. Marca d'agua aplicada de fato nos PDFs entregues
  const sampleKey = sqlite.prepare("SELECT personalized_key FROM bundle_deliveries WHERE order_id=? LIMIT 1").get(orderId).personalized_key;
  const markedBytes = stored.get(sampleKey);
  const markedDoc = await PDFDocument.load(markedBytes);
  const sourceDoc = await PDFDocument.load(sourcePdf);
  step("marca_dagua", { paginasOrigem: sourceDoc.getPageCount(), paginasEntregues: markedDoc.getPageCount(), bytesAcrescidos: markedBytes.length - sourcePdf.length });
  report.checks.marca_dagua_preserva_paginas = markedDoc.getPageCount() === sourceDoc.getPageCount();
  report.checks.marca_dagua_acrescenta_conteudo = markedBytes.length > sourcePdf.length;

  // 6. Biblioteca do comprador
  const customer = sqlite.prepare("SELECT id FROM customers WHERE email=? LIMIT 1").get(CUSTOMER_EMAIL);
  if (!customer) {
    sqlite.prepare("INSERT INTO customers(id,full_name,email,email_hash) VALUES(?,?,?,?)")
      .run("77777777-7777-4777-8777-777777777777", BUYER, CUSTOMER_EMAIL, "hash-simulado");
  }
  const customerId = sqlite.prepare("SELECT id FROM customers WHERE email=? LIMIT 1").get(CUSTOMER_EMAIL).id;
  const purchases = await listCustomerPurchases(env, customerId, CUSTOMER_EMAIL);
  const files = purchases.flatMap(p => p.files);
  step("biblioteca", { pedidos: purchases.length, arquivos: files.length, baixaveis: files.filter(f => f.downloadable).length });
  report.checks.biblioteca_lista_8_arquivos = files.length === 8;
  report.checks.biblioteca_8_baixaveis_apos_7_dias = files.filter(f => f.downloadable).length === 8;
  const downloadFile = files.find(f => f.downloadable);
  const downloadResponse = await downloadPurchasedFile(env, customerId, CUSTOMER_EMAIL, "bundle", downloadFile.id);
  step("download_autorizado", { http: downloadResponse.status });
  report.checks.download_autorizado_para_dono = downloadResponse.status === 200;

  // 7. Estorno revoga acesso
  const refundResponse = await refundOrder(new Request("https://atpcursos.example/api/admin/orders/" + orderId + "/refund", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ note: "estorno simulado" }),
  }), env, ADMIN, orderId);
  const refundPayload = await refundResponse.json();
  const afterRefund = await downloadPurchasedFile(env, customerId, CUSTOMER_EMAIL, "bundle", downloadFile.id);
  const tokens = sqlite.prepare("SELECT COUNT(*) n FROM bundle_download_tokens WHERE revoked_at IS NOT NULL").get();
  step("estorno", { http: refundResponse.status, resposta: refundPayload, downloadDepois: afterRefund.status, tokensRevogados: tokens.n });
  report.checks.estorno_confirmado = refundResponse.status === 200;
  report.checks.estorno_revoga_download = afterRefund.status === 403;
  report.checks.estorno_revoga_tokens = tokens.n > 0;
  report.checks.auditoria_do_estorno = sqlite.prepare("SELECT COUNT(*) n FROM audit_logs WHERE action='refund_order'").get().n === 1;
} finally {
  globalThis.fetch = realFetch;
}

report.providerCalls = provider;
report.passed = Object.values(report.checks).every(Boolean);
report.failedChecks = Object.entries(report.checks).filter(([, v]) => !v).map(([k]) => k);
writeFileSync(OUT + "/lifecycle-report.json", JSON.stringify(report, null, 2), "utf8");
console.log(JSON.stringify({ passed: report.passed, failedChecks: report.failedChecks, providerCalls: { links: provider.links, paymentCheck: provider.paymentCheck, emails: provider.emails }, checks: Object.keys(report.checks).length, steps: report.steps.map(s => s.name) }, null, 2));
sqlite.close();

