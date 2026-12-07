import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { createCheckout, MAX_PENDING_CHECKOUTS } from "../src/checkout";

const PRODUCT = "11111111-1111-4111-8111-111111111111";

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  for (const f of readdirSync("migrations").filter(x => x.endsWith(".sql")).sort())
    sqlite.exec(readFileSync("migrations/" + f, "utf8"));
  sqlite.prepare("INSERT INTO products(id,slug,title,category,price_cents,status) VALUES(?,?,?,?,?,?)")
    .run(PRODUCT, "combo", "Combo", "Combos", 3700, "draft");
  sqlite.prepare("INSERT INTO product_files(id,product_id,title,original_key,position,size_bytes,page_count) VALUES(?,?,?,?,?,?,?)")
    .run("f1", PRODUCT, "Simulado 01", "originals/f1.pdf", 0, 1000, 10);
  sqlite.prepare("UPDATE products SET status='published' WHERE id=?").run(PRODUCT);

  function prepare(sql: string) {
    let args: any[] = [];
    const self: any = {
      bind(...next: any[]) { args = next; return self; },
      async run() { const r = sqlite.prepare(sql).run(...args); return { meta: { changes: r.changes } }; },
      async first() { return sqlite.prepare(sql).get(...args); },
      async all() { return { results: sqlite.prepare(sql).all(...args) }; },
    };
    return self;
  }
  const env: any = {
    ENVIRONMENT: "production",
    CHECKOUT_ENABLED: "true",
    INFINITEPAY_API_KEY: "chave-simulada-local",
    INFINITEPAY_HANDLE: "loja",
    BUYER_HASH_KEY: "h".repeat(64),
    PIN_PEPPER: "p".repeat(64),
    RESEND_API_KEY: "r",
    RESEND_FROM_EMAIL: "no-reply@example.test",
    PUBLIC_BASE_URL: "https://atpconcursos.example",
    PUBLIC_CUSTOMER_BASE_URL: "https://atpconcursos.pages.dev/pdfs",
    DB: {
      prepare,
      async batch(statements: any[]) {
        sqlite.exec("BEGIN");
        try { const out = []; for (const s of statements) out.push(await s.run()); sqlite.exec("COMMIT"); return out; }
        catch (e) { sqlite.exec("ROLLBACK"); throw e; }
      },
    },
    PDFS: {},
  };
  const checkout = (email: string) => new Request("https://atpconcursos.example/api/checkout", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Comprador Teste", email, productIds: [PRODUCT] }),
  });
  const count = (where = "1=1") => Number((sqlite.prepare(`SELECT COUNT(*) n FROM orders WHERE ${where}`).get() as any).n);
  return { sqlite, env, checkout, count };
}

async function withProvider(fn: () => Promise<void>) {
  const original = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ url: "https://checkout.infinitepay.io/link/x" });
  try { await fn(); } finally { globalThis.fetch = original; }
}

test("checkout limita a criação de links pendentes por comprador", async () => {
  const { sqlite, env, checkout, count } = setup();
  try {
    await withProvider(async () => {
      for (let i = 0; i < MAX_PENDING_CHECKOUTS; i++) {
        const response = await createCheckout(checkout("comprador@example.com"), env);
        assert.equal(response.status, 200, `tentativa ${i + 1} deveria criar o checkout`);
      }
      const blocked = await createCheckout(checkout("comprador@example.com"), env);
      assert.equal(blocked.status, 429);
      assert.match((await blocked.json() as any).error, /Muitas tentativas/);
      assert.equal(count(), MAX_PENDING_CHECKOUTS, "nenhum pedido extra pode ser criado");
    });
  } finally { sqlite.close(); }
});

test("comprador diferente não é afetado pelo limite de outro", async () => {
  const { sqlite, env, checkout } = setup();
  try {
    await withProvider(async () => {
      for (let i = 0; i < MAX_PENDING_CHECKOUTS; i++) await createCheckout(checkout("ocupado@example.com"), env);
      assert.equal((await createCheckout(checkout("ocupado@example.com"), env)).status, 429);
      assert.equal((await createCheckout(checkout("novo@example.com"), env)).status, 200);
    });
  } finally { sqlite.close(); }
});

test("pedido pago libera o limite e a janela expira naturalmente", async () => {
  const { sqlite, env, checkout, count } = setup();
  try {
    await withProvider(async () => {
      for (let i = 0; i < MAX_PENDING_CHECKOUTS; i++) await createCheckout(checkout("comprador@example.com"), env);
      assert.equal((await createCheckout(checkout("comprador@example.com"), env)).status, 429);
      // Compra concluída não conta como abuso.
      sqlite.prepare("UPDATE orders SET status='paid' WHERE rowid=(SELECT MIN(rowid) FROM orders)").run();
      assert.equal((await createCheckout(checkout("comprador@example.com"), env)).status, 200);
      // Pedidos antigos saem da janela de 15 minutos.
      sqlite.prepare("UPDATE orders SET status='pending',created_at=datetime('now','-30 minutes')").run();
      assert.equal((await createCheckout(checkout("comprador@example.com"), env)).status, 200);
      assert.equal(count(), MAX_PENDING_CHECKOUTS + 2);
    });
  } finally { sqlite.close(); }
});

test("checkout desligado continua respondendo 503 antes de qualquer limite", async () => {
  const { sqlite, env, checkout } = setup();
  try {
    env.CHECKOUT_ENABLED = "false";
    const response = await createCheckout(checkout("comprador@example.com"), env);
    assert.equal(response.status, 503);
  } finally { sqlite.close(); }
});
