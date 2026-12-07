# Quality Gate comercial — loja de PDFs ATP Concursos

Avaliação atualizada após a configuração da credencial de e-mail. Cada linha traz o
estado real e a evidência verificável, sem inferência.

Legenda: **PASS** (entregue e verificado) · **PASS (simulado)** (lógica completa verificada
sem dinheiro real) · **PRONTO** (depende só de um clique do proprietário) · **GATED**
(depende de ação do proprietário).

| # | Critério | Estado | Evidência |
| --- | --- | --- | --- |
| 1 | Loja oficial publicada e funcionando | **PASS** | `/health` 200; `/pdfs` 302→`/pdfs/loja`; deploy `51844d1f` (commit `7dc6341`) |
| 2 | Portal original preservado | **PASS** | radar `/api/contests` 200, notícias, cursos, login e `/aluno` 200; D1 do portal intocado |
| 3 | Painel administrativo acessível | **PRONTO** | `/adm*` respondem 302 para Cloudflare Access; com o Resend ativo, a ativação do PIN por e-mail já é possível — falta apenas o proprietário abrir o link e cadastrar o PIN |
| 4 | Cadastro de PDFs funcionando | **PRONTO** | fluxo completo testado; libera com o PIN ativado |
| 5 | Catálogo comercial funcionando | **PASS** | 2 combos publicados, R$ 37,00, capas SVG próprias, 132 e 123 páginas |
| 6 | InfinitePay homologada | **PASS (simulado)** | contrato conferido na documentação oficial; ciclo completo simulado; pagamento real depende de autorização |
| 7 | Pagamento confirmado pelo servidor | **PASS** | só confirma com `success && paid && amount === total` |
| 8 | E-mails entregues | **PASS** | chave Resend validada, domínio `atpcursos.cronogramaatp.com.br` verificado; **e-mail de teste entregue** (`delivered`) ao endereço administrativo |
| 9 | PDFs personalizados | **PASS** | 23/23 páginas carimbadas com nome, e-mail e `PEDIDO-XXXXXXXX-YYYY` |
| 10 | Biblioteca funcionando | **PASS (simulado)** | 8 arquivos, 8 baixáveis após 7 dias, download só para o dono |
| 11 | Liberação programada funcionando | **PASS** | view `bundle_release_schedule` + rotas exigem vencimento no servidor |
| 12 | Reconciliação automática operacional | **GATED** | Worker `atpconcursos-reconciler` com cron `*/10` e `RESEND_API_KEY` já gravada; falta duplicar `INFINITEPAY_API_KEY` e ligar `RECONCILIATION_ENABLED` |
| 13 | Estornos tratados corretamente | **PASS** | rota + painel registram estorno, revogam tokens e gravam auditoria |
| 14 | Segurança aprovada | **PASS** | `reports/security-audit-R5.md`: sem IDOR, sem CORS, SQL parametrizado, CSP/HSTS, limite de abuso |
| 15 | Testes de regressão aprovados | **PASS** | **145/145** testes, `tsc`, build Pages, `schema_smoke` 0001–0011, `npm audit` 0 |
| 16 | Experiência visual homologada | **PASS** | capturas desktop/mobile de catálogo, produto, biblioteca e painel |
| 17 | Vendas habilitadas após autorização | **GATED (proposital)** | `CHECKOUT_ENABLED=false`; nenhuma cobrança é possível hoje |

## Resultado

**Nenhum critério está bloqueado por código.** Desde esta atualização a única credencial
faltante foi resolvida; restam três ações do proprietário: ativar o PIN no navegador,
rotacionar/duplicar a chave InfinitePay para o reconciliador e autorizar o pagamento real.

## Ações do proprietário e critério de aceite

| Ação | Critério de aceite |
| --- | --- |
| ~~Cadastrar `RESEND_API_KEY`~~ | **feito**: segredo gravado na loja e no reconciliador; e-mail de teste entregue |
| Ativar PIN de 8 dígitos em `/adm` | `/adm`, `/adm/produtos`, `/adm/pedidos`, `/adm/alunos` renderizam sem erro |
| Rotacionar `INFINITEPAY_API_KEY` e gravar também no Worker do reconciliador | `payment_check` válido; chave antiga revogada; reconciliador sem `RECONCILER_MISCONFIGURED` |
| Ligar `RECONCILIATION_ENABLED=true` | cron executa e eventos saem de `received:*` |
| Autorizar pagamento real (Pix e cartão) com estorno combinado | e-mail com link, PDF carimbado, biblioteca atualizada, estorno revoga acesso |
| Habilitar `CHECKOUT_ENABLED=true` | `POST /api/checkout` devolve 200 com `checkoutUrl`; limite de 3 pendentes por 15 min ativo |
| Decidir o catálogo (até 8 combos, 2 publicados) | informar quais simulados compõem cada combo; publicar só produtos com PDFs conferidos |

## Rollback

`PDF_STORE_ENABLED=false` no portal e `CHECKOUT_ENABLED=false` na loja; reverter para os
deployments anteriores. Nenhuma migração destrutiva foi aplicada e há backup do D1 em
`backups/`.
