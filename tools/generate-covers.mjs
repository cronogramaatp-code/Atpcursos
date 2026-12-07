// Gera capas SVG dos produtos a partir de uma lista declarada.
// Uso: node tools/generate-covers.mjs [dir-de-saida]
// Para um novo produto, acrescente uma entrada aqui e rode novamente.
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";

const OUT = process.argv[2] || "public/brand/covers";
mkdirSync(OUT, { recursive: true });

// Fonte da verdade: um item por produto publicado ou em rascunho com PDFs vinculados.
const PRODUCTS = [
  { slug: "combo-gcm-itanhaem-4-simulados", contest: "GCM ITANHAÉM", subtitle: "COMBO · 4 SIMULADOS COMENTADOS" },
  { slug: "combo-gcm-maua-4-simulados", contest: "GCM MAUÁ", subtitle: "COMBO · 4 SIMULADOS COMENTADOS" },
  { slug: "combo-gcm-guarulhos-4-simulados", contest: "GCM GUARULHOS", subtitle: "COMBO · 4 SIMULADOS COMENTADOS" },
  { slug: "combo-gcm-paulinia-4-simulados", contest: "GCM PAULÍNIA", subtitle: "COMBO · 4 SIMULADOS COMENTADOS" },
  { slug: "combo-gcm-sao-goncalo-4-simulados", contest: "GCM SÃO GONÇALO", subtitle: "COMBO · 4 SIMULADOS COMENTADOS" },
];

const escapeXml = (value) => String(value)
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;").replaceAll("'", "&apos;");

function cover({ contest, subtitle }) {
  const C = escapeXml(contest);
  const S = escapeXml(subtitle);
  // Ajuste de corpo para nomes longos.
  const contestSize = C.length > 16 ? 62 : 74;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 520" role="img" aria-label="Capa do material: ${C}">
 <defs>
  <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
   <stop offset="0" stop-color="#101b2e"/>
   <stop offset="0.55" stop-color="#153f59"/>
   <stop offset="1" stop-color="#0d1523"/>
  </linearGradient>
  <radialGradient id="glow" cx="0.78" cy="0.16" r="0.72">
   <stop offset="0" stop-color="#c8a24d" stop-opacity="0.30"/>
   <stop offset="1" stop-color="#c8a24d" stop-opacity="0"/>
  </radialGradient>
  <linearGradient id="gold" x1="0" y1="0" x2="1" y2="0">
   <stop offset="0" stop-color="#e6cf94"/>
   <stop offset="0.5" stop-color="#c8a24d"/>
   <stop offset="1" stop-color="#9a7a2f"/>
  </linearGradient>
 </defs>
 <rect width="800" height="520" fill="url(#bg)"/>
 <rect width="800" height="520" fill="url(#glow)"/>
 <g opacity="0.10" stroke="#f4e7c8" stroke-width="1">
  <path d="M-40 420 L420 -40"/><path d="M20 470 L480 10"/><path d="M80 520 L540 60"/>
 </g>
 <g transform="translate(64 58)">
  <circle cx="26" cy="26" r="25" fill="none" stroke="url(#gold)" stroke-width="2.5"/>
  <text x="26" y="34" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="19" font-weight="800" fill="#e6cf94">ATP</text>
  <text x="68" y="24" font-family="Segoe UI, Arial, sans-serif" font-size="15" font-weight="700" letter-spacing="3" fill="#f4e7c8">CONCURSOS</text>
  <text x="68" y="44" font-family="Segoe UI, Arial, sans-serif" font-size="12" letter-spacing="2.4" fill="#9fb3c6">BIBLIOTECA DIGITAL</text>
 </g>
 <line x1="64" y1="132" x2="150" y2="132" stroke="url(#gold)" stroke-width="3"/>
 <text x="64" y="286" font-family="Segoe UI, Arial, sans-serif" font-size="${contestSize}" font-weight="800" letter-spacing="1.5" fill="#ffffff">${C}</text>
 <text x="66" y="336" font-family="Segoe UI, Arial, sans-serif" font-size="21" font-weight="700" letter-spacing="2.6" fill="#e6cf94">${S}</text>
 <line x1="64" y1="410" x2="736" y2="410" stroke="#ffffff" stroke-opacity="0.14" stroke-width="1"/>
 <text x="64" y="444" font-family="Segoe UI, Arial, sans-serif" font-size="16" letter-spacing="1.6" fill="#c9d6e2">PDF · MARCA D'ÁGUA PERSONALIZADA</text>
 <text x="736" y="444" text-anchor="end" font-family="Segoe UI, Arial, sans-serif" font-size="16" letter-spacing="1.6" fill="#8fa6bc">LIBERAÇÃO EM 7 DIAS</text>
</svg>
`;
}

const written = [];
for (const product of PRODUCTS) {
  const file = path.join(OUT, product.slug + ".svg");
  writeFileSync(file, cover(product), "utf8");
  written.push(product.slug + ".svg");
}
console.log(JSON.stringify({ dir: OUT, count: written.length, files: written }, null, 2));
