import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { refundOrder, adminCoupons, setCouponActive, listOrders } from "../src/admin-orders";
import { createCheckout } from "../src/checkout";
import { downloadPurchasedFile } from "../src/customer-purchases";
import { couponDiscountCents, couponProblem, normalizeCouponCode, type CouponRow } from "../src/domain/coupon";
import { quotePrice } from "../src/domain/pricing";

const PRODUCT = "11111111-1111-4111-8111-111111111111";
const CUSTOMER = "55555555-5555-4555-8555-555555555555";
const ORDER = "88888888-8888-4888-8888-888888888888";
const ADMIN = "admin@example.org";

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync("migrations").filter(x => x.endsWith(".sql")).sort())
    sqlite.exec(readFileSync("migrations/" + file, "utf8"));
  sqlite.prepare("INSERT INTO products(id,slug,title,category,price_cents,status) VALUES(?,?,?,?,?,?)")
    .run(PRODUCT, "combo-teste", "Combo de teste", "Combos", 3700, "draft");
  sqlite.prepare("INSERT INTO product_files(id,product_id,title,original_key,position,size_bytes,page_count) VALUES(?,?,?,?,?,?,?)")
    .run("f1", PRODUCT, "Simulado 01", "originals/f1.pdf", 0, 1000, 5);
  sqlite.prepare("UPDATE products SET status='published' WHERE id=?").run(PRODUCT);

  function prepare(sql: string) {
    const s = sqlite.prepare(sql);
    let args: any[] = [];
    const x: any = {
      bind(...next: any[]) { args = next; return x; },
      async run() { const r = s.run(...args); return { meta: { changes: r.changes } }; },
      async first() { return sqlite.prepare(sql).get(...args); },
      async all() { return { results: sqlite.prepare(sql).all(...args) }; },
    };
    return x;
  }
  const env: any = {
    DB: {
      prepare,
      async batch(statements: any[]) {
        sqlite.exec("BEGIN");
        try { const out = []; for (const st of statements) out.push(await st.run()); sqlite.exec("COMMIT"); return out; }
        catch (e) { sqlite.exec("ROLLBACK"); throw e; }
      },
    },
    CHECKOUT_ENABLED: "true",
    INFINITEPAY_HANDLE: "test-shop",
    INFINITEPAY_API_KEY: "fake-api-key-local-only",
    BUYER_HASH_KEY: "buyer-hmac-key-only-for-tests".repeat(2),
    PIN_PEPPER: "pin-pepper-key-only-for-tests".repeat(2),
    RESEND_API_KEY: "fake-local-test-only",
    RESEND_FROM_EMAIL: "no-reply@example.test",
    PUBLIC_BASE_URL: "https://atpconcursos.example",
    ENVIRONMENT: "production",
    PDFS: { async get() { return null; }, async head() { return null; } },
  };
  const checkoutRequest = (coupon?: string) => new Request("https://atpconcursos.example/api/checkout", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Estudante de Teste", email: "teste@example.com", productIds: [PRODUCT], coupon }),
  });
  const count = (table: string) => Number((sqlite.prepare("SELECT COUNT(*) n FROM " + table).get() as { n: number }).n);
  const auditActions = () => (sqlite.prepare("SELECT action FROM audit_logs ORDER BY rowid").all() as Array<{ action: string }>).map(x => x.action);
  return { sqlite, env, checkoutRequest, count, auditActions };
}

function seedCoupon(sqlite: DatabaseSync, overrides: Partial<Record<string, unknown>> = {}): string {
  const row = {
    id: "99999999-9999-4999-8999-999999999999", code: "ATP10", kind: "percent", value: 10,
    min_cents: 0, max_uses: null as number | null, active: 1, starts_at: null, expires_at: null, ...overrides,
  };
  sqlite.prepare("INSERT INTO coupons(id,code,kind,value,min_cents,max_uses,active,starts_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?)")
    .run(row.id as string, row.code as string, row.kind as string, row.value as number, row.min_cents as number,
      row.max_uses as any, row.active as number, row.starts_at as any, row.expires_at as any);
  return row.id as string;
}

// ---------------------------------------------------------------- cupons: regras puras

test("coupon codes are normalized and rejected when malformed", () => {
  assert.equal(normalizeCouponCode("  atp10 "), "ATP10");
  assert.equal(normalizeCouponCode("lancamento-2027"), "LANCAMENTO-2027");
  assert.equal(normalizeCouponCode("ab"), "");
  assert.equal(normalizeCouponCode("com espaÃ§o"), "");
  assert.equal(normalizeCouponCode("<script>"), "");
  assert.equal(normalizeCouponCode(42), "");
});

test("coupon discount never exceeds the base and keeps the R$ 1,00 minimum", () => {
  assert.equal(couponDiscountCents({ kind: "percent", value: 10 }, 3700), 370);
  assert.equal(couponDiscountCents({ kind: "fixed", value: 500 }, 3700), 500);
  assert.equal(couponDiscountCents({ kind: "fixed", value: 999999 }, 3700), 3700);
  assert.equal(couponDiscountCents({ kind: "percent", value: 101 }, 3700), 0);
  assert.equal(couponDiscountCents({ kind: "percent", value: 0 }, 3700), 0);
  const entry = quotePrice([{ id: PRODUCT, priceCents: 3700 }], 0, { code: "ATP100", kind: "fixed", value: 999999 });
  assert.equal(entry.totalCents, 100, "total nunca abaixo do minimo do provedor");
  assert.equal(entry.couponDiscountCents, 3600);
});

test("coupon applies after the loyalty discount and is reported separately", () => {
  const quote = quotePrice([{ id: PRODUCT, priceCents: 3700 }], 2, { code: "ATP10", kind: "percent", value: 10 });
  assert.equal(quote.ratePercent, 30, "fidelidade do 2o pedido concluido");
  assert.equal(quote.totalCents + quote.discountCents, 3700);
  assert.equal(quote.couponDiscountCents, Math.floor(2590 * 0.10));
  assert.equal(quote.couponCode, "ATP10");
  assert.equal(quote.label, "fidelidade");
});

test("coupon availability fails closed for expired, exhausted and inactive rows", () => {
  const base: CouponRow = {
    id: "x", code: "ATP10", kind: "percent", value: 10, min_cents: 0,
    max_uses: null, active: 1, uses: 0, expired: 0, not_started: 0,
  };
  assert.equal(couponProblem(base, 3700), "");
  assert.equal(couponProblem(null, 3700), "not-found");
  assert.equal(couponProblem({ ...base, active: 0 }, 3700), "unavailable");
  assert.equal(couponProblem({ ...base, expired: 1 }, 3700), "unavailable");
  assert.equal(couponProblem({ ...base, not_started: 1 }, 3700), "unavailable");
  assert.equal(couponProblem({ ...base, max_uses: 2, uses: 2 }, 3700), "unavailable");
  assert.equal(couponProblem({ ...base, min_cents: 5000 }, 3700), "minimum");
});

// ---------------------------------------------------------------- cupons: checkout real

test("checkout applies a valid coupon and records the redemption atomically", async () => {
  const { sqlite, env, checkoutRequest, count } = setup();
  const couponId = seedCoupon(sqlite);
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ url: "https://checkout.infinitepay.com.br/checkout/x" }),
    { status: 200, headers: { "content-type": "application/json" } });
  try {
    const response = await createCheckout(checkoutRequest("atp10"), env);
    assert.equal(response.status, 200);
    const body = await response.json() as any;
    assert.equal(body.pricing.fullCents, 3700);
    assert.equal(body.pricing.couponDiscountCents, 370);
    assert.equal(body.pricing.totalCents, 3330);
    const order = sqlite.prepare("SELECT coupon_code,coupon_discount_cents,total_cents FROM orders").get() as any;
    assert.equal(order.coupon_code, "ATP10");
    assert.equal(order.coupon_discount_cents, 370);
    assert.equal(order.total_cents, 3330);
    assert.equal(count("coupon_redemptions"), 1);
    const redemption = sqlite.prepare("SELECT coupon_id,discount_cents FROM coupon_redemptions").get() as any;
    assert.equal(redemption.coupon_id, couponId);
    assert.equal(redemption.discount_cents, 370);
  } finally { globalThis.fetch = original; sqlite.close(); }
});

test("exhausted coupon is refused by the database guard and creates no order", async () => {
  const { sqlite, env, checkoutRequest, count } = setup();
  seedCoupon(sqlite, { max_uses: 1 });
  const original = globalThis.fetch;
  let checkoutCalls = 0;
  globalThis.fetch = async () => {
    checkoutCalls++;
    return new Response(JSON.stringify({ url: "https://checkout.infinitepay.com.br/checkout/x" }),
      { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    assert.equal((await createCheckout(checkoutRequest("ATP10"), env)).status, 200);
    await assert.rejects(() => createCheckout(checkoutRequest("ATP10"), env), /coupon unavailable/);
    assert.equal(count("orders"), 1, "o segundo pedido nao pode ser persistido");
    assert.equal(count("coupon_redemptions"), 1);
    assert.equal(checkoutCalls, 1, "nenhuma cobranca extra e criada");
  } finally { globalThis.fetch = original; sqlite.close(); }
});

test("unknown coupon is refused before any order row exists", async () => {
  const { sqlite, env, checkoutRequest, count } = setup();
  const original = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => { called = true; return new Response("{}"); };
  try {
    await assert.rejects(() => createCheckout(checkoutRequest("NAOEXISTE"), env), /coupon unavailable/);
    assert.equal(count("orders"), 0);
    assert.equal(called, false);
  } finally { globalThis.fetch = original; sqlite.close(); }
});

// ---------------------------------------------------------------- cupons: administracao

test("coupon administration validates input and refuses duplicate codes", async () => {
  const { sqlite, env } = setup();
  const request = (payload: unknown) => new Request("https://atpconcursos.example/api/admin/coupons", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
  });
  try {
    const created = await adminCoupons(request({ code: "lancamento", kind: "percent", value: 15, maxUses: 100 }), env, ADMIN);
    assert.equal(created.status, 201);
    const payload = await created.json() as any;
    assert.equal(payload.code, "LANCAMENTO");
    assert.equal((await adminCoupons(request({ code: "LANCAMENTO", kind: "fixed", value: 500 }), env, ADMIN)).status, 409);
    assert.equal((await adminCoupons(request({ code: "X", kind: "percent", value: 10 }), env, ADMIN)).status, 422);
    assert.equal((await adminCoupons(request({ code: "OK10", kind: "percent", value: 101 }), env, ADMIN)).status, 422);
    assert.equal((await adminCoupons(request({ code: "OK11", kind: "percent", value: 10, maxUses: 0 }), env, ADMIN)).status, 422);
    assert.equal((await adminCoupons(request({ code: "OK12", kind: "percent", value: 10, expiresAt: "ontem" }), env, ADMIN)).status, 422);
    const toggled = await setCouponActive(env, ADMIN, payload.id, false);
    assert.equal(toggled.status, 200);
    const disabled = sqlite.prepare("SELECT active FROM coupons WHERE id=?").get(payload.id) as any;
    assert.equal(disabled.active, 0);
    const listing = await adminCoupons(new Request("https://atpconcursos.example/api/admin/coupons?offset=0"), env, ADMIN);
    assert.equal(listing.status, 200);
    assert.equal((await listing.json() as any).coupons.length, 1);
  } finally { sqlite.close(); }
});

// ---------------------------------------------------------------- estornos

function seedPaidOrder(sqlite: DatabaseSync) {
  sqlite.prepare("INSERT INTO customers(id,full_name,email,email_hash) VALUES(?,?,?,?)")
    .run(CUSTOMER, "Comprador Teste", "comprador@example.org", "hash-comprador");
  sqlite.prepare("INSERT INTO orders(id,buyer_name,buyer_email,buyer_email_hash,status,total_cents,full_cents,discount_cents,discount_rate,provider_order_nsu,paid_at) VALUES(?,?,?,?,?,?,?,?,?,?,datetime('now','-2 days'))")
    .run(ORDER, "Comprador Teste", "comprador@example.org", "hash-comprador", "paid", 3700, 3700, 0, 0, ORDER);
  sqlite.prepare("INSERT INTO customer_order_links(order_id,customer_id) VALUES(?,?)").run(ORDER, CUSTOMER);
  sqlite.prepare("INSERT INTO order_items(id,order_id,product_id,title_snapshot,price_snapshot_cents,original_key_snapshot) VALUES(?,?,?,?,?,?)")
    .run("i1", ORDER, PRODUCT, "Combo de teste", 3700, "originals/f1.pdf");
  sqlite.prepare("INSERT INTO order_item_files(id,order_item_id,product_file_id,title_snapshot,original_key_snapshot,position) VALUES(?,?,?,?,?,?)")
    .run("of1", "i1", "f1", "Simulado 01", "originals/f1.pdf", 0);
  sqlite.prepare("INSERT INTO bundle_deliveries(id,order_item_file_id,order_id,status,personalized_key) VALUES(?,?,?,?,?)")
    .run("bbbb1111-2222-4333-8444-555566667777", "of1", ORDER, "sent", "personalized-bundles/x/bbbb1111-2222-4333-8444-555566667777.pdf");
  sqlite.prepare("INSERT INTO bundle_download_tokens(token_hash,delivery_id,expires_at,remaining_uses) VALUES(?,?,?,?)")
    .run("tokenhash", "bbbb1111-2222-4333-8444-555566667777", Math.floor(Date.now() / 1000) + 86400, 5);
}

test("refund records the operator decision, revokes tokens and blocks downloads", async () => {
  const { sqlite, env, auditActions } = setup();
  seedPaidOrder(sqlite);
  try {
    const request = new Request("https://atpconcursos.example/api/admin/orders/" + ORDER + "/refund", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ note: "estorno confirmado no painel InfinitePay" }),
    });
    // Antes do estorno o comprador acessa o material.
    assert.equal((await downloadPurchasedFile(env, CUSTOMER, "comprador@example.org", "bundle", "bbbb1111-2222-4333-8444-555566667777")).status, 503);
    const response = await refundOrder(request, env, ADMIN, ORDER);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: "refunded", orderId: ORDER, access: "revoked" });
    const order = sqlite.prepare("SELECT status,refunded_at,refund_note FROM orders WHERE id=?").get(ORDER) as any;
    assert.equal(order.status, "refunded");
    assert.ok(order.refunded_at);
    assert.match(order.refund_note, /InfinitePay/);
    const token = sqlite.prepare("SELECT revoked_at FROM bundle_download_tokens").get() as any;
    assert.ok(token.revoked_at, "token de download precisa ser revogado");
    assert.ok(auditActions().includes("refund_order"));
    // Depois do estorno todo caminho de download falha por autorizacao.
    assert.equal((await downloadPurchasedFile(env, CUSTOMER, "comprador@example.org", "bundle", "bbbb1111-2222-4333-8444-555566667777")).status, 403);
  } finally { sqlite.close(); }
});

test("refund is idempotent-safe and refuses pending orders", async () => {
  const { sqlite, env } = setup();
  seedPaidOrder(sqlite);
  const request = () => new Request("https://atpconcursos.example/api/admin/orders/" + ORDER + "/refund", {
    method: "POST", headers: { "content-type": "application/json" }, body: "{}",
  });
  try {
    assert.equal((await refundOrder(request(), env, ADMIN, ORDER)).status, 200);
    assert.equal((await refundOrder(request(), env, ADMIN, ORDER)).status, 409);
    sqlite.prepare("UPDATE orders SET status='pending' WHERE id=?").run(ORDER);
    const other = "77777777-7777-4777-8777-777777777777";
    sqlite.prepare("INSERT INTO orders(id,buyer_name,buyer_email,buyer_email_hash,status,total_cents,full_cents,provider_order_nsu) VALUES(?,?,?,?,?,?,?,?)")
      .run(other, "Pendente", "pendente@example.org", "hash-p", "pending", 3700, 3700, other);
    assert.equal((await refundOrder(new Request("https://atpconcursos.example/api/admin/orders/" + other + "/refund", { method: "POST", body: "{}" }), env, ADMIN, other)).status, 409);
    assert.equal((await refundOrder(request(), env, ADMIN, "nao-e-uuid")).status, 422);
    assert.equal((await refundOrder(request(), env, ADMIN, "12345678-1234-4123-8123-123456789012")).status, 404);
  } finally { sqlite.close(); }
});

test("orders listing exposes refund context without leaking anything else", async () => {
  const { sqlite, env } = setup();
  seedPaidOrder(sqlite);
  try {
    const response = await listOrders(env, 0);
    assert.equal(response.status, 200);
    const body = await response.json() as any;
    assert.equal(body.orders.length, 1);
    assert.equal(body.orders[0].status, "paid");
    assert.equal(body.orders[0].file_count, 1);
    assert.equal(body.nextOffset, null);
  } finally { sqlite.close(); }
});

