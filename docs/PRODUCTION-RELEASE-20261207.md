# Release de produção — 2026-12-07 (R5)

Registro factual da publicação da loja de PDFs no ambiente oficial. Substitui estados
anteriores de "não publicado" para a loja comercial.

## O que foi publicado

| Item | Valor |
| --- | --- |
| Loja (Cloudflare Pages) | `atpcursos-producao` — commit `6adc4cb359743264003ba69b0af4f62da628c52f` |
| Domínio da loja | `https://atpcursos.cronogramaatp.com.br` e `https://atpcursos-producao.pages.dev` |
| Portal (Cloudflare Pages) | `atpconcursos` — branch `feat/pdf-store-integration-20261207`, commit `188b48e` |
| Endereço público da loja | `https://atpconcursos.pages.dev/pdfs` (gateway no portal) |
| D1 comercial | `atpcursos-production-db` (`449f1ed4-1408-430e-a87f-7b05834bb61e`) |
| R2 comercial | `atpcursos-production-pdfs` |
| Reconciliador | Worker `atpconcursos-reconciler`, cron `*/10 * * * *` |

## Flags ativas

- `CHECKOUT_ENABLED=false` na loja: o checkout responde 503 e não cria cobrança.
- `PDF_STORE_ENABLED=true` no portal: apenas as rotas públicas de `/pdfs` são liberadas;
  administração, banco e radar do portal permanecem isolados.
- `RECONCILIATION_ENABLED=false` no reconciliador: inerte até as credenciais de envio
  de e-mail existirem.

## Banco de dados

- Backup prévio: export SQL completo do D1 comercial antes de qualquer migração.
- Migrações `0006`–`0010` aplicadas no D1 comercial e verificadas por consulta
  (`admin_pin_accounts`, `customer_order_links`, `payment_event_retries`,
  `bundle_release_schedule` e os gatilhos de publicação/autoria).
- Migrações `0001`–`0005` já estavam aplicadas; conferidas por `PRAGMA table_info`.
- Catálogo: 5 rascunhos existentes. Foram publicados somente os 2 combos completos
  com 8 arquivos e vínculo verificado (GCM Itanhaém, GCM Mauá, R$ 37,00 cada).
  `page_count` dos arquivos foi preenchido a partir da medição real dos originais no R2.

## Variáveis configuradas no projeto da loja

Configuradas: `BUYER_HASH_KEY`, `PIN_PEPPER` (segredos gerados com entropia de 256 bits),
`PUBLIC_CUSTOMER_BASE_URL=https://atpconcursos.pages.dev/pdfs`, `RESEND_FROM_EMAIL`.
Preservadas: `ACCESS_AUD`, `ACCESS_TEAM_DOMAIN`, `ADMIN_ALLOWED_EMAILS`,
`INFINITEPAY_HANDLE`, `INFINITEPAY_API_KEY` (segredo existente, não lido),
`PUBLIC_BASE_URL`, `ENVIRONMENT=production`, `CHECKOUT_ENABLED=false`.

## R6.0 — credencial de e-mail configurada e validada

- `RESEND_API_KEY` gravada como segredo no projeto `atpcursos-producao` (produção) e no
  Worker `atpconcursos-reconciler`. Nenhum valor foi escrito em arquivo, repositório, log
  ou relatório.
- Chave validada na API do Resend: domínio `atpcursos.cronogramaatp.com.br` consta como
  **verified** em `sa-east-1`, coerente com o `RESEND_FROM_EMAIL` já configurado.
- **Teste de entrega real:** e-mail enviado pelo domínio da loja ao endereço administrativo
  retornou status **`delivered`** no Resend.
- Novo deployment de produção (`51844d1f`, commit `7dc6341`) criado para que o segredo
  passasse a valer — segredos de Pages só são anexados em um novo deployment.
- `CHECKOUT_ENABLED` permanece **false**: a autorização para vender ainda não foi dada.
- Efeito: `deliveryConfigReady()` passa a ser satisfeito, o que remove o bloqueio de
  configuração do checkout e permite a ativação do PIN administrativo pelo proprietário.
- Pendente no reconciliador: duplicar `INFINITEPAY_API_KEY` e ligar
  `RECONCILIATION_ENABLED=true`.

## R5.6 — consolidação de repositórios e estado final

- Portal: a branch `feat/pdf-store-integration-20261207` (que estava publicada) foi
  promovida por **fast-forward** para `main`. Agora o `main` do portal contém exatamente o
  que está em produção, incluindo gateway, testes e `wrangler.toml`.
- Auditoria de integridade: árvores de trabalho limpas nos dois repositórios; deploy de
  produção `d0d6ce27` = `main@61080ca` da loja; nenhum segredo em arquivo versionado;
  backups do D1 presentes em `backups/`.
- **Infraestrutura externa:** o GitHub Actions apresentou instabilidade nesta janela —
  run `#126` (push em `main`, sha `1b44224`) terminou em `startup_failure` com 0 jobs e o
  run `#127` (`workflow_dispatch` em `main`) permaneceu enfileirado. Não é código: o mesmo
  sha `1b44224` passou nos dois jobs no PR `#125`, os runs `#122`–`#124` passaram, e todos
  os checks equivalentes passam localmente. O deploy no Cloudflare Pages não depende do
  Actions e seguiu normal.

## R5.5 — capas de produto

Commits `1b44224` (loja), `88604fa` (allowlist) e `b2af5fa` (portal).

- Cinco capas SVG próprias (Itanhaém, Mauá, Guarulhos, Paulínia, São Gonçalo), geradas por
  `tools/generate-covers.mjs`, no lugar do bloco genérico "PDF".
- Catálogo e página de produto usam `/brand/covers/<slug>.svg` com **fallback para texto**:
  se a capa faltar, nada quebra.
- **Correção encontrada na verificação:** as capas respondiam 200 na origem da loja mas
  **404 no portal**, porque o gateway só permitia um segmento sob `/brand/`. A allowlist do
  portal e do namespace público da loja passou a aceitar `brand/covers/<slug>.svg`, com
  bloqueio de travessia coberto por teste (`..%2f`, subpasta, `%00`, `../api/admin`).
- Novo produto: acrescentar a entrada no gerador e rodar `node tools/generate-covers.mjs`.

Evidências: 145/145 testes na loja (5 novos de capa), 6/6 testes de gateway no portal
(1 novo de capa e travessia), 1/1 integração, capas servidas em
`/pdfs/brand/covers/...` com `image/svg+xml` e renderização confirmada no navegador.

## R5.4 — painel de pedidos, estornos e cupons

Commit `66c2d92`. A interface que faltava para operar o comercial entrou em `/adm/pedidos`
(atrás de Cloudflare Access + PIN, mesmo padrão visual das demais telas):

- tabela de pedidos paginada com data, comprador, status, valor, cupom, nº de arquivos e
  ação de estorno com motivo opcional;
- criação de cupom (percentual ou valor fixo, mínimo, limite de usos, expiração) e
  ativação/desativação direto na lista;
- menu administrativo atualizado nas três telas existentes;
- nenhum preço ou desconto é calculado no navegador: toda ação chama `/api/admin/*` e o
  servidor decide.

Verificação: 136/136 testes (5 novos de painel e gate), `tsc`, build Pages, renderização
local conferida em desktop e mobile, e em produção `/adm/pedidos` responde 302 para o
Cloudflare Access sem vazar conteúdo.

**Correção de processo:** uma reescrita anterior de `src/ui.ts` por script de shell
converteu o arquivo para outra codificação e produzia mojibake nos acentos. O arquivo foi
restaurado do Git, as alterações foram reaplicadas pela ferramenta correta e uma varredura
do repositório confirma **zero mojibake**. A loja publicada nunca foi afetada.

## R5.3 — homologação do ciclo completo de compra

Nenhuma mudança de comportamento em produção. Entraram o harness reproduzível
`tools/lifecycle-simulation.mjs` e o guia `docs/OPERACAO-E-HOMOLOGACAO.md`.

O harness executa o ciclo inteiro com os módulos reais e um PDF real, sem dinheiro e sem
rede: criação do checkout → webhook repetido (idempotência) → `payment_check` com valor
conferido no servidor → entrega com marca d'água → biblioteca → liberação progressiva →
download autorizado → estorno com revogação. **22/22 verificações aprovadas**, incluindo:

- 2 entregas do mesmo webhook geram **1** evento de pagamento e nenhuma cobrança extra;
- primeiro e-mail contém **apenas** o material já liberado (nenhum título bloqueado vaza);
- cronograma cobre exatamente **7 dias** entre o primeiro e o último arquivo;
- pedido só vira `delivered` depois de preparar os 8 arquivos;
- estorno devolve 200, revoga token e o download do próprio dono passa a **403**.

## R5.2 — endurecimento de segurança e acessibilidade

Commit `884a4f6`. A origem técnica da loja passou a responder com a mesma postura do
portal: `Content-Security-Policy` (em HTML), `Strict-Transport-Security`,
`Permissions-Policy`, `Cross-Origin-Opener-Policy`, `X-Permitted-Cross-Domain-Policies`,
`X-Frame-Options: DENY`, `nosniff` e `Referrer-Policy: no-referrer`. Páginas privadas
(`/meus-materiais`, `/confirmar`, `/adm*`) recebem `x-robots-tag: noindex` em qualquer
hostname; o catálogo público segue indexável.

Auditoria da superfície pública em produção: 403 para tokens de download aleatórios,
404 para métodos indevidos e para administração via portal, SQL parametrizado, sem CORS
aberto, erro genérico sem stack trace. Acessibilidade medida na árvore de acessibilidade
do navegador: `lang=pt-BR`, landmarks completos, um `h1` por página e zero controles sem
nome acessível. Relatório completo em `reports/security-audit-R5.md` do checkpoint.

Evidências: 131/131 testes (5 novos de cabeçalhos), `tsc`, build Pages, `schema_smoke`
0001–0011, `npm audit` 0 e CI verde (run #115).

## Pendências bloqueantes antes de habilitar vendas

1. `RESEND_API_KEY` ausente. Além do envio de PDFs, ela bloqueia: ativação de PIN do
   administrador (o painel fica inacessível), redefinição de senha do aluno, alertas de
   venda e a própria elegibilidade do checkout (`deliveryConfigReady`).
2. Taxa de conciliação: o reconciliador precisa das credenciais de pagamento e de e-mail
   para sair de `RECONCILIATION_ENABLED=false`.
3. Rotação da chave InfinitePay já compartilhada, antes da abertura comercial.
4. Teste de pagamento real com valor definido e procedimento de estorno.

Cupons e registro de estorno **foram implementados** na release seguinte; ver abaixo.

## R5.1 — estornos e cupons (mesmo dia)

Commit `9ec187529e4072e52b45b618496a8fa298e773ab`, migração `0011_refunds_coupons.sql`
aplicada em produção com backup prévio.

- **Estorno:** `POST /api/admin/orders/:id/refund` (Access + PIN). Muda o pedido para
  `refunded`, grava `refunded_at`/`refund_note`, revoga os tokens de download pendentes e
  registra auditoria. O acesso cai porque todas as rotas de download exigem
  `status IN ('paid','delivered')`. Pedido já estornado ou não pago é recusado.
- **Pedidos:** `GET /api/admin/orders` paginado, com valor, status, cupom e nº de arquivos.
- **Cupons:** `GET/POST /api/admin/coupons` e `POST /api/admin/coupons/:id/(activate|deactivate)`.
  Percentual ou valor fixo, mínimo de compra, limite de usos e janela de validade.
- **Limite no banco:** o gatilho `coupon_redemption_guard` recusa redenção de cupom
  inativo, fora da janela ou esgotado. Se o gatilho abortar, o lote inteiro volta atrás e
  o pedido não existe — nenhuma cobrança é criada.
- **Regra de preço:** o cupom incide depois do desconto de fidelidade e nunca reduz o
  total abaixo de R$ 1,00 (mínimo da InfinitePay).
- **Interface:** campo de cupom no formulário do produto, com recotação e exibição do
  desconto. A administração não é exposta no portal (`/pdfs/api/admin/*` → 404).

Evidências: 126/126 testes (11 novos), `tsc`, build Pages, `schema_smoke` 0001–0011 e
`npm audit` zero; CI verde; verificação em produção do cupom (10% sobre R$ 37,00 →
R$ 33,30) com cupom temporário removido em seguida.

## Evidências desta release

- Loja: 115/115 testes Node, `tsc --noEmit` e `npm run build:pages` aprovados.
- Portal: 5/5 testes de gateway e 1/1 teste integrado loja+portal.
- CI GitHub: jobs "Loja" e "MCP" verdes no commit promovido.
- `tests/schema_smoke.py`: migrações 0001–0010 aprovadas.
- `npm audit --omit=dev --audit-level=high`: 0 vulnerabilidades (loja e MCP).
- Originais no R2: 16/16 PDFs válidos, tamanhos conferidos, pares prova/gabarito coerentes.
- Marca d'água: 23/23 páginas carimbadas em PDF real do R2, conteúdo original preservado,
  com nome, e-mail e referência rastreável do pedido.
- Rotas verificadas em produção: `/health`, `/loja`, `/api/products`, `/sitemap.xml`,
  `/adm` (Cloudflare Access), `/pdfs/loja`, `/pdfs/produto/*`, `/pdfs/api/products`,
  `/pdfs/api/checkout` (503), `/pdfs/api/webhooks/infinitepay` (400 para evento inválido).

## Rollback

Desligar `PDF_STORE_ENABLED` no portal e `CHECKOUT_ENABLED` na loja; reverter os
deployments anteriores de ambos os projetos. Não há migração destrutiva a desfazer e
nenhum dado de comprador foi apagado.
