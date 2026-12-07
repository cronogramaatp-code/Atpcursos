# Quality Gate comercial — loja de PDFs ATP Concursos

Avaliação de 07/12/2026 contra os critérios de conclusão do projeto. Cada linha traz o
estado real e a evidência verificável, sem inferência.

Legenda: **PASS** (entregue e verificado) · **PASS (simulado)** (lógica completa verificada
sem dinheiro/e-mail reais) · **GATED** (depende de ação do proprietário).

| # | Critério | Estado | Evidência |
| --- | --- | --- | --- |
| 1 | Loja oficial publicada e funcionando | **PASS** | `atpcursos-producao` deploy `86ab83ea`; `/health` 200; `/pdfs` 302→`/pdfs/loja` |
| 2 | Portal original preservado | **PASS** | radar `/api/contests` 200, notícias, cursos, login e `/aluno` 200; D1 do portal intocado; admin da loja não exposto no portal (404) |
| 3 | Painel administrativo acessível | **GATED** | `/adm`, `/adm/produtos`, `/adm/pedidos`, `/adm/alunos` respondem 302 para Cloudflare Access; o PIN de 8 dígitos exige e-mail (Resend) para ativação |
| 4 | Cadastro de PDFs funcionando | **GATED** | fluxo completo (upload → rascunho → publicação com verificação de R2) testado em 140 testes; uso real depende do PIN |
| 5 | Catálogo comercial funcionando | **PASS** | 2 combos publicados, R$ 37,00, 8 arquivos, 132 e 123 páginas; filtros e busca parametrizados |
| 6 | InfinitePay homologada | **PASS (simulado)** | contrato conferido na documentação oficial; `links`/`payment_check` reais chamados no ciclo simulado; **pagamento real pendente de autorização** |
| 7 | Pagamento confirmado pelo servidor | **PASS** | só confirma com `success && paid && amount === total`; redirect nunca libera; ciclo simulado confirma |
| 8 | E-mails entregues | **GATED** | Resend implementado em 5 fluxos (entrega, alerta, PIN, reset, troca de e-mail); falta apenas `RESEND_API_KEY` |
| 9 | PDFs personalizados | **PASS** | 23/23 páginas carimbadas com nome, e-mail e `PEDIDO-XXXXXXXX-YYYY`; texto original preservado |
| 10 | Biblioteca funcionando | **PASS (simulado)** | 8 arquivos listados, 8 baixáveis após 7 dias, download só para o dono; login real depende do PIN (Resend) |
| 11 | Liberação programada funcionando | **PASS** | view `bundle_release_schedule` + rotas exigem vencimento no servidor; cronograma medido em exatamente 7 dias |
| 12 | Reconciliação automática operacional | **GATED** | Worker `atpconcursos-reconciler` com cron `*/10`; `RECONCILIATION_ENABLED=false` até existirem credenciais |
| 13 | Estornos tratados corretamente | **PASS** | rota + painel registram estorno, revogam tokens e gravam auditoria; download do próprio dono passa a 403 |
| 14 | Segurança aprovada | **PASS** | ver `reports/security-audit-R5.md`: sem IDOR, sem CORS, SQL parametrizado, CSP/HSTS, limite de abuso no checkout |
| 15 | Testes de regressão aprovados | **PASS** | **140/140** testes, `tsc`, build Pages, `schema_smoke` 0001–0011, `npm audit` 0, CI 2/2 jobs |
| 16 | Experiência visual homologada | **PASS** | capturas desktop/mobile de catálogo, produto, biblioteca e painel; acessibilidade com 0 controles sem nome |
| 17 | Vendas habilitadas após autorização | **GATED (proposital)** | `CHECKOUT_ENABLED=false`; nenhuma cobrança é possível hoje |

## Resultado

**Nenhum critério está bloqueado por código.** As pendências são operacionais e pertencem
ao proprietário: uma credencial, a rotação de uma chave e duas decisões comerciais.

## Ações do proprietário e critério de aceite

| Ação | Critério de aceite |
| --- | --- |
| Cadastrar `RESEND_API_KEY` na loja e no reconciliador | `POST /api/admin/pin/request` deixa de responder 503; e-mail de ativação chega; `/adm` abre após o PIN |
| Ativar PIN de 8 dígitos | `/adm`, `/adm/produtos`, `/adm/pedidos`, `/adm/alunos` renderizam sem erro |
| Rotacionar `INFINITEPAY_API_KEY` nos dois projetos | `payment_check` continua válido; chave antiga revogada |
| Ligar `RECONCILIATION_ENABLED=true` | cron executa sem `RECONCILER_MISCONFIGURED` e eventos saem de `received:*` |
| Pagamento real (Pix e cartão) com estorno combinado | e-mail com link, PDF carimbado, biblioteca atualizada, estorno revoga acesso |
| Habilitar `CHECKOUT_ENABLED=true` | `POST /api/checkout` devolve 200 com `checkoutUrl`; limite de 3 pendentes por 15 min ativo |
| Decidir o catálogo (8 combos possíveis, 2 publicados) | informar quais simulados compõem cada combo; publicar apenas produtos com PDFs conferidos |

## Rollback

`PDF_STORE_ENABLED=false` no portal e `CHECKOUT_ENABLED=false` na loja; reverter para os
deployments `414ba55b` (loja) e `796aee81` (portal). Nenhuma migração destrutiva foi
aplicada e não há dados de comprador a preservar além do backup do D1.
