# Operação e homologação — loja de PDFs

Procedimentos para concluir a habilitação comercial sem improviso. Nenhum comando aqui
deve ser executado com segredo colado em chat, issue, log ou arquivo versionado.

## 1. Estado atual (o que já está no ar)

| Item | Estado |
| --- | --- |
| Loja | `atpcursos-producao`, commit de `main`, domínio `atpcursos.cronogramaatp.com.br` |
| Portal | `atpconcursos` com `PDF_STORE_ENABLED=true`; `/pdfs` publica a loja |
| Checkout | `CHECKOUT_ENABLED=false` — responde 503 e não cria cobrança |
| Reconciliador | Worker `atpconcursos-reconciler`, cron `*/10`, `RECONCILIATION_ENABLED=false` |
| D1 comercial | migrações 0001–0011 aplicadas |
| Catálogo | 2 combos completos publicados; 3 rascunhos sem arquivos |

## 2. Habilitação — passo a passo

### 2.1 Resend (concluído)

`RESEND_API_KEY` está gravada como segredo no projeto da loja e no Worker do reconciliador.
A chave foi validada na API do Resend, o domínio `atpcursos.cronogramaatp.com.br` consta
como **verified** (`sa-east-1`) e um e-mail de teste foi **entregue** ao endereço
administrativo. `RESEND_FROM_EMAIL` já aponta para esse domínio.

Não é preciso repetir esta etapa. Para trocar a chave no futuro use os mesmos comandos
abaixo (o valor é pedido interativamente e nunca fica em arquivo):

```bash
npx wrangler pages secret put RESEND_API_KEY --project-name atpcursos-producao
npx wrangler secret put RESEND_API_KEY --config wrangler.reconciler.production.jsonc
```

Depois de gravar um segredo, é necessário **um novo deployment** para que ele passe a valer.

### 2.2 PIN administrativo

A conta de PIN do primeiro administrador **já está provisionada** para o e-mail
`thayna25nunes@gmail.com` (o mesmo que está em `ADMIN_ALLOWED_EMAILS`). O PIN é o definido
pelo proprietário e não é registrado neste repositório.

Para entrar:

1. Abrir `https://atpcursos.cronogramaatp.com.br/adm`.
2. Autenticar no **Cloudflare Access** com esse e-mail.
3. Informar o PIN de 8 dígitos na tela "Confirmar PIN do administrador".
4. A sessão do PIN dura 30 minutos; o PIN em si é permanente.

O provisionamento usou a própria derivação do sistema (`HMAC-SHA256` do e-mail com
`PIN_PEPPER` para a identidade e `PBKDF2-SHA256` com 310.000 iterações sobre
`HMAC(PIN_PEPPER, "atpconcursos-pin-v1:"+PIN)` para o digest). Por isso `PIN_PEPPER` foi
rotacionado nesta operação — não havia nenhuma conta de PIN nem cliente cadastrado, então
nada foi invalidado.

Para trocar o PIN pelo caminho normal (e-mail), basta usar o botão
"Esqueci meu PIN — enviar link de redefinição" na mesma tela: o Resend já está ativo.
Para outro e-mail administrador, o fluxo é o mesmo botão com o login correspondente no
Access.

### 2.3 Reconciliador

O reconciliador já tem `RESEND_API_KEY` gravada. Falta a credencial de pagamento:

1. Gravar a chave InfinitePay **rotacionada** também no Worker:
   `npx wrangler secret put INFINITEPAY_API_KEY --config wrangler.reconciler.production.jsonc`.
2. Editar `wrangler.reconciler.production.jsonc` e trocar
   `"RECONCILIATION_ENABLED": "false"` por `"true"`.
3. Publicar: `npx wrangler deploy --config wrangler.reconciler.production.jsonc`.
4. Conferir no painel: `atpconcursos-reconciler` com cron `*/10 * * * *` e sem erros.

Sem a credencial de pagamento o worker falha de propósito com `RECONCILER_MISCONFIGURED`.
O webhook processa o pagamento no momento do evento; o reconciliador é a rede de segurança
para eventos que falharem, então a loja pode operar antes dele — mas não convém abrir
vendas sem essa rede ligada.

### 2.4 Rotação da chave InfinitePay

A chave atual foi compartilhada fora do cofre. Antes de abrir vendas:

1. Gerar nova chave no painel da InfinitePay.
2. Regravar: `npx wrangler pages secret put INFINITEPAY_API_KEY --project-name atpcursos-producao`
   e repetir no reconciliador.
3. Revogar a chave antiga no provedor.
4. Confirmar que `INFINITEPAY_HANDLE=leandrojsouza` continua correto.

### 2.5 Pagamento real (obrigatório antes de abrir)

1. Definir um valor de teste e um comprador real sob seu controle.
2. Habilitar o checkout **temporariamente** (dashboard ou API de env vars do projeto):
   `CHECKOUT_ENABLED=true`.
3. Comprar com Pix e com cartão, observando:
   - redirecionamento para `https://atpconcursos.pages.dev/pdfs/meus-materiais`;
   - `POST /api/webhooks/infinitepay` recebido e `payment_events` reconciliado;
   - e-mail de entrega com link temporário (72 h, 5 usos);
   - PDF com marca d'água contendo nome, e-mail e `PEDIDO-XXXXXXXX-YYYY`;
   - biblioteca listando o material e respeitando a liberação progressiva.
4. Estornar no painel da InfinitePay e registrar no sistema (seção 3.1).
5. Confirmar que o download passa a ser negado e que o token foi revogado.

### 2.6 Abrir vendas

Somente depois de 2.1–2.5:

- `CHECKOUT_ENABLED=true` no projeto `atpcursos-producao`;
- `RECONCILIATION_ENABLED=true` no reconciliador;
- `PDF_STORE_ENABLED=true` no portal (já está);
- publicar cada produto verificado (seção 3.4).

## 3. Operação do dia a dia

### 3.1 Estorno

1. Estornar no painel/Conta Web da InfinitePay.
2. Registrar no sistema (painel administrativo ou rota autenticada):

```bash
curl -X POST "https://atpcursos.cronogramaatp.com.br/api/admin/orders/<ORDER_ID>/refund" \
  -H "content-type: application/json" \
  -H "cookie: __Host-atp_admin_pin=<sessao-do-painel>" \
  -d '{"note":"estorno confirmado na InfinitePay"}'
```

O registro muda o pedido para `refunded`, revoga tokens pendentes e grava auditoria.
Alternativa operacional (somente com acesso ao D1, mesma semântica):

```sql
UPDATE orders SET status='refunded', refunded_at=CURRENT_TIMESTAMP, refund_note='estorno manual'
 WHERE id='<ORDER_ID>' AND status IN ('paid','delivered');
UPDATE bundle_download_tokens SET revoked_at=CURRENT_TIMESTAMP
 WHERE revoked_at IS NULL AND delivery_id IN (SELECT id FROM bundle_deliveries WHERE order_id='<ORDER_ID>');
```

### 3.2 Cupons

```bash
curl -X POST "https://atpcursos.cronogramaatp.com.br/api/admin/coupons" \
  -H "content-type: application/json" \
  -H "cookie: __Host-atp_admin_pin=<sessao-do-painel>" \
  -d '{"code":"LANCAMENTO","kind":"percent","value":15,"minCents":3000,"maxUses":100,"expiresAt":"2027-01-31 23:59:59"}'
```

- `kind: "percent"` → `value` de 1 a 100.
- `kind: "fixed"` → `value` em centavos.
- Desativar: `POST /api/admin/coupons/<ID>/deactivate`.
- O cupom incide **depois** do desconto de fidelidade e nunca reduz o total abaixo de R$ 1,00.
- O limite de usos é garantido por gatilho no banco; não depende da aplicação.

### 3.3 Pedidos

`GET /api/admin/orders?offset=0` lista pedidos com status, valor, cupom e nº de arquivos.

### 3.4 Publicar produto

1. Criar/editar o rascunho e anexar os PDFs (limite técnico: 50 MB por arquivo).
2. Conferir título, concurso, disciplina, descrição e preço em centavos.
3. Publicar. A partir da publicação os arquivos ficam imutáveis (gatilho no banco).
4. Nunca publicar produto cujos PDFs não estejam vinculados e conferidos.

## 4. Rollback

1. Portal: `PDF_STORE_ENABLED=false` + novo deploy → `/pdfs` volta a 503.
2. Loja: `CHECKOUT_ENABLED=false` (basta para parar cobranças).
3. Reconciliador: `RECONCILIATION_ENABLED=false` + deploy.
4. Deployments anteriores: loja `414ba55b`, portal `796aee81`.
5. Nenhuma migração é destrutiva; não há rollback de dados de comprador.

## 5. Homologação reproduzível

`tools/lifecycle-simulation.mjs` executa o ciclo completo sem dinheiro real e sem rede,
usando os módulos reais (checkout, webhook, `payment_check`, entrega, marca d'água,
biblioteca, liberação progressiva e estorno) com um PDF real:

```bash
node --import tsx tools/lifecycle-simulation.mjs . ./out
```

Verificações esperadas: 22 aprovadas, incluindo idempotência do webhook, pedido marcado
como `delivered` só após preparar os 8 arquivos, cronograma cobrindo exatamente 7 dias,
primeiro e-mail contendo apenas o material liberado, download autorizado só para o dono
e estorno revogando acesso e token.
