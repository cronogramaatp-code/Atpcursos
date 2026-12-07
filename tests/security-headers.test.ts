import test from "node:test";
import assert from "node:assert/strict";
import app from "../src/index";
import { applySecurityHeaders } from "../src/infra";

const ctx = { waitUntil() {} } as any;
// Ambiente mínimo: as rotas públicas de HTML não dependem de banco; os stubs apenas
// permitem que uma rota desconhecida chegue ao 404 real da aplicação.
const env: any = {
  ENVIRONMENT: "production",
  DB: { prepare() { throw new Error("unused in header tests"); } },
  PDFS: {},
};
const get = (url: string) => app.fetch(new Request(url), env, ctx);

test("paginas HTML da loja respondem com politica de seguranca completa", async () => {
  const response = await get("https://atpcursos.cronogramaatp.com.br/loja");
  assert.equal(response.status, 200);
  const csp = response.headers.get("content-security-policy") || "";
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /form-action 'self'/);
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.match(response.headers.get("permissions-policy") || "", /camera=\(\)/);
  assert.match(response.headers.get("strict-transport-security") || "", /max-age=31536000/);
  assert.equal(response.headers.get("cross-origin-opener-policy"), "same-origin");
});

test("catalogo publico continua indexavel e paginas privadas viram noindex", async () => {
  const catalog = await get("https://atpcursos.cronogramaatp.com.br/loja");
  assert.equal(catalog.headers.get("x-robots-tag"), null, "catalogo nao deve ser bloqueado");
  for (const path of ["/meus-materiais", "/confirmar"]) {
    const page = await get("https://atpcursos.cronogramaatp.com.br" + path);
    assert.equal(page.status, 200);
    assert.match(page.headers.get("x-robots-tag") || "", /noindex/, `${path} deve ser noindex`);
  }
});

test("origem estrangeira nunca e indexavel", async () => {
  const foreign = await get("https://atpcursos-producao.pages.dev/loja");
  assert.match(foreign.headers.get("x-robots-tag") || "", /noindex/);
});

test("respostas de erro e JSON tambem recebem os cabecalhos de transporte", async () => {
  const notFound = await get("https://atpcursos.cronogramaatp.com.br/rota-inexistente");
  assert.equal(notFound.status, 404);
  assert.equal(notFound.headers.get("x-content-type-options"), "nosniff");
  assert.match(notFound.headers.get("strict-transport-security") || "", /max-age=31536000/);
  assert.equal(notFound.headers.get("content-security-policy"), null, "CSP so em HTML");

  const internal = applySecurityHeaders(
    new Response(JSON.stringify({ error: "Falha temporária" }), { status: 500, headers: { "content-type": "application/json" } }),
    "application/json",
  );
  assert.equal(internal.headers.get("x-frame-options"), "DENY");
  assert.match(internal.headers.get("strict-transport-security") || "", /max-age=31536000/);
});

test("cabecalhos de seguranca nao sobrescrevem valores ja definidos pela rota", () => {
  const response = applySecurityHeaders(
    new Response("ok", { status: 200, headers: { "content-type": "text/html", "referrer-policy": "no-referrer", "x-custom": "keep" } }),
    "text/html",
  );
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.equal(response.headers.get("x-custom"), "keep");
  assert.match(response.headers.get("content-security-policy") || "", /default-src 'self'/);
});
