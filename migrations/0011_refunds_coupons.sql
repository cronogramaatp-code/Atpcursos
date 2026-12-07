-- atpconcursos 0011: registro de estornos e cupons promocionais.
--
-- Estorno: a InfinitePay nao documenta API de estorno nem envelope verificavel de
-- `refunded` no webhook. Portanto o estorno e registrado pelo operador no painel do
-- provedor e transcrito aqui. O proprio registro revoga o acesso, porque toda rota de
-- download exige orders.status IN ('paid','delivered').
--
-- Cupom: alem do desconto progressivo de fidelidade. O cupom incide sobre o valor ja
-- descontado e nunca reduz o total abaixo de R$ 1,00 (minimo da InfinitePay).
-- O uso e limitado por gatilho no banco, nao apenas por validacao de aplicacao.

ALTER TABLE orders ADD COLUMN refunded_at TEXT;
ALTER TABLE orders ADD COLUMN refund_note TEXT;
ALTER TABLE orders ADD COLUMN coupon_code TEXT;
ALTER TABLE orders ADD COLUMN coupon_discount_cents INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_orders_status_refunded ON orders(status,refunded_at);

CREATE TABLE IF NOT EXISTS coupons(
 id TEXT PRIMARY KEY,
 code TEXT NOT NULL UNIQUE,
 kind TEXT NOT NULL CHECK(kind IN ('percent','fixed')),
 value INTEGER NOT NULL CHECK(value>0),
 min_cents INTEGER NOT NULL DEFAULT 0 CHECK(min_cents>=0),
 max_uses INTEGER CHECK(max_uses IS NULL OR max_uses>0),
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
 starts_at TEXT,
 expires_at TEXT,
 note TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_coupons_active ON coupons(active,expires_at);

CREATE TABLE IF NOT EXISTS coupon_redemptions(
 coupon_id TEXT NOT NULL REFERENCES coupons(id),
 order_id TEXT NOT NULL UNIQUE REFERENCES orders(id),
 discount_cents INTEGER NOT NULL CHECK(discount_cents>0),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(coupon_id,order_id)
);

-- Autoriza a redencao apenas com cupom ativo, dentro da janela e com saldo de usos.
CREATE TRIGGER IF NOT EXISTS coupon_redemption_guard
BEFORE INSERT ON coupon_redemptions
BEGIN
 SELECT RAISE(ABORT,'coupon unavailable') WHERE COALESCE((SELECT active FROM coupons WHERE id=NEW.coupon_id),0)<>1;
 SELECT RAISE(ABORT,'coupon unavailable') WHERE (SELECT starts_at FROM coupons WHERE id=NEW.coupon_id) IS NOT NULL
  AND (SELECT starts_at FROM coupons WHERE id=NEW.coupon_id)>datetime('now');
 SELECT RAISE(ABORT,'coupon unavailable') WHERE (SELECT expires_at FROM coupons WHERE id=NEW.coupon_id) IS NOT NULL
  AND (SELECT expires_at FROM coupons WHERE id=NEW.coupon_id)<=datetime('now');
 SELECT RAISE(ABORT,'coupon unavailable') WHERE (SELECT max_uses FROM coupons WHERE id=NEW.coupon_id) IS NOT NULL
  AND (SELECT COUNT(*) FROM coupon_redemptions WHERE coupon_id=NEW.coupon_id)>=(SELECT max_uses FROM coupons WHERE id=NEW.coupon_id);
 SELECT RAISE(ABORT,'coupon unavailable') WHERE NEW.discount_cents<=0;
END;

-- Uma redencao pertence a um pedido para sempre.
CREATE TRIGGER IF NOT EXISTS coupon_redemption_frozen
BEFORE UPDATE ON coupon_redemptions
BEGIN
 SELECT RAISE(ABORT,'redemption is immutable');
END;
