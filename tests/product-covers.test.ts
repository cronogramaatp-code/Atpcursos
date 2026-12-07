import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { clientJS } from "../src/client";
import { productPage } from "../src/ui";
import { premiumStyles } from "../src/design";

// Slugs reais do catálogo (publicados e rascunhos com PDFs vinculados).
const SLUGS = [
  "combo-gcm-itanhaem-4-simulados",
  "combo-gcm-maua-4-simulados",
  "combo-gcm-guarulhos-4-simulados",
  "combo-gcm-paulinia-4-simulados",
  "combo-gcm-sao-goncalo-4-simulados",
];

test("todo produto do catálogo tem capa SVG versionada", () => {
  for (const slug of SLUGS) {
    const file = "public/brand/covers/" + slug + ".svg";
    assert.ok(existsSync(file), "faltou a capa " + file);
    const svg = readFileSync(file, "utf8");
    assert.match(svg, /^<\?xml version="1\.0" encoding="UTF-8"\?>/, "capa sem declaração de encoding");
    assert.match(svg, /<svg[^>]+viewBox="0 0 800 520"/);
    assert.match(svg, /role="img"/);
    assert.ok(svg.includes("ATP"), "capa sem a marca ATP");
  }
});

test("capas preservam acentos e não têm mojibake", () => {
  const itanhaem = readFileSync("public/brand/covers/combo-gcm-itanhaem-4-simulados.svg", "utf8");
  assert.ok(itanhaem.includes("GCM ITANHAÉM"));
  assert.ok(itanhaem.includes("MARCA D'ÁGUA"));
  for (const slug of SLUGS) {
    const svg = readFileSync("public/brand/covers/" + slug + ".svg", "utf8");
    assert.equal(/Ã£|Ã©|Ã§|Ãµ|Ã¡|Ã­|Ã³|Ãº/.test(svg), false, "mojibake em " + slug);
  }
});

test("catálogo busca a capa e degrada para o texto quando ela falha", () => {
  assert.ok(clientJS.includes("/brand/covers/"), "catálogo não busca a capa");
  assert.ok(clientJS.includes("thumb-art"), "catálogo não aplica a classe da capa");
  assert.ok(/addEventListener\(["']error["']/.test(clientJS), "catálogo sem fallback quando a capa falha");
});

test("página de produto referencia a capa do próprio slug com fallback", () => {
  const page = productPage({
    slug: "combo-gcm-maua-4-simulados", title: "Combo", description: null,
    contest: "GCM Mauá", discipline: null, category: "Combos",
  } as any);
  assert.ok(page.includes("/brand/covers/combo-gcm-maua-4-simulados.svg"));
  assert.ok(page.includes('onerror="this.remove()"'), "página de produto sem fallback");
  assert.ok(page.includes("PDF ATP"), "texto de fallback perdido");
});

test("CSS posiciona a capa sobre o bloco e mantém o fallback atrás", () => {
  assert.ok(premiumStyles.includes(".thumb-art{position:absolute"), "regra .thumb-art ausente");
  assert.ok(premiumStyles.includes(".thumb{position:relative;overflow:hidden}"), "container sem posicionamento");
});
