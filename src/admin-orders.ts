import { Env, json, readJSON, uuid } from "./infra";
import { PAGE_SIZE, pageOf, pageOffset } from "./domain/pagination";
import { couponKindOK, couponValueOK, normalizeCouponCode } from "./domain/coupon";

const UUID = /^[a-f0-9-]{36}$/i;
const cleanText = (value: unknown, max: number) =>
  typeof value === "string" ? value.replace(/[<>\x00-\x1f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";

/** Normaliza datas de cupom para o formato do SQLite/D1 ('YYYY-MM-DD HH:MM:SS'). */
function normalizeTimestamp(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string") return null;
  const raw = value.trim();
  const dateOnly = /^(\d{4}-\d{2}-\d{2})$/.exec(raw);
  if (dateOnly) return dateOnly[1] + " 00:00:00";
  const full = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})$/.exec(raw);
  if (full) return full[1] + " " + full[2];
  return null;
}

/** Pedidos com o suficiente para o operador decidir um estorno. */
export async function listOrders(env: Env, offset: number) {
  const rows = await env.DB.prepare(
    "SELECT o.id,o.buyer_name,o.buyer_email,o.status,o.total_cents,o.full_cents,o.discount_cents,o.coupon_code,o.coupon_discount_cents,o.created_at,o.paid_at,o.refunded_at,o.refund_note,(SELECT COUNT(*) FROM order_item_files f JOIN order_items i ON i.id=f.order_item_id WHERE i.order_id=o.id) AS file_count FROM orders o ORDER BY o.created_at DESC,o.id DESC LIMIT ? OFFSET ?"
  ).bind(PAGE_SIZE + 1, offset).all();
  const page = pageOf(rows.results, offset);
  return json({ orders: page.rows, nextOffset: page.nextOffset });
}

/**
 * Registra o estorno confirmado no painel do provedor. O proprio status do pedido
 * revoga o acesso: toda rota de download exige status 'paid' ou 'delivered'.
 * Tokens de download ainda validos sao revogados explicitamente.
 */
export async function refundOrder(req: Request, env: Env, adminEmail: string, orderId: string) {
  if (!UUID.test(orderId)) return json({ error: "Pedido invalido" }, 422);
  const body = await readJSON(req, 1024);
  const note = cleanText(body.note, 200);
  const current = await env.DB.prepare("SELECT status FROM orders WHERE id=?").bind(orderId)
    .first<{ status: string }>();
  if (!current) return json({ error: "Pedido nao encontrado" }, 404);
  if (current.status === "refunded") return json({ error: "Pedido ja estornado" }, 409);
  if (!["paid", "delivered"].includes(current.status))
    return json({ error: "Somente pedidos pagos podem ser estornados" }, 409);
  const update = await env.DB.prepare(
    "UPDATE orders SET status='refunded',refunded_at=CURRENT_TIMESTAMP,refund_note=? WHERE id=? AND status IN ('paid','delivered')"
  ).bind(note, orderId).run();
  if ((update.meta?.changes || 0) !== 1) return json({ error: "Pedido alterado durante o estorno" }, 409);
  await env.DB.batch([
    env.DB.prepare("UPDATE bundle_download_tokens SET revoked_at=CURRENT_TIMESTAMP WHERE revoked_at IS NULL AND delivery_id IN (SELECT id FROM bundle_deliveries WHERE order_id=?)").bind(orderId),
    env.DB.prepare("UPDATE download_tokens SET revoked_at=CURRENT_TIMESTAMP WHERE revoked_at IS NULL AND delivery_id IN (SELECT id FROM deliveries WHERE order_id=?)").bind(orderId),
    env.DB.prepare("INSERT INTO audit_logs(id,action,actor,target) VALUES(?,?,?,?)").bind(uuid(), "refund_order", adminEmail, orderId),
  ]);
  return json({ status: "refunded", orderId, access: "revoked" });
}

/** Lista e cria cupons. Nunca aceita preco ou desconto calculado pelo cliente. */
export async function adminCoupons(req: Request, env: Env, adminEmail: string) {
  if (req.method === "GET") {
    const offset = pageOffset(new URL(req.url).searchParams.get("offset"));
    const rows = await env.DB.prepare(
      "SELECT c.id,c.code,c.kind,c.value,c.min_cents,c.max_uses,c.active,c.starts_at,c.expires_at,c.note,c.created_at,(SELECT COUNT(*) FROM coupon_redemptions r WHERE r.coupon_id=c.id) AS uses,(SELECT COALESCE(SUM(discount_cents),0) FROM coupon_redemptions r WHERE r.coupon_id=c.id) AS discount_cents FROM coupons c ORDER BY c.created_at DESC,c.id DESC LIMIT ? OFFSET ?"
    ).bind(PAGE_SIZE + 1, offset).all();
    const page = pageOf(rows.results, offset);
    return json({ coupons: page.rows, nextOffset: page.nextOffset });
  }
  const d = await readJSON(req);
  const code = normalizeCouponCode(d.code);
  const kind = typeof d.kind === "string" ? d.kind : "";
  const value = Number(d.value);
  const minCents = d.minCents === undefined || d.minCents === null ? 0 : Number(d.minCents);
  const maxUses = d.maxUses === undefined || d.maxUses === null || d.maxUses === "" ? null : Number(d.maxUses);
  const startsAt = normalizeTimestamp(d.startsAt);
  const expiresAt = normalizeTimestamp(d.expiresAt);
  if (!code || !couponKindOK(kind) || !couponValueOK(kind, value))
    return json({ error: "Revise os dados do cupom" }, 422);
  if (!Number.isSafeInteger(minCents) || minCents < 0 || minCents > 20_000_000)
    return json({ error: "Valor minimo invalido" }, 422);
  if (maxUses !== null && (!Number.isSafeInteger(maxUses) || maxUses < 1 || maxUses > 1_000_000))
    return json({ error: "Limite de usos invalido" }, 422);
  if ((d.startsAt && !startsAt) || (d.expiresAt && !expiresAt))
    return json({ error: "Data invalida; use AAAA-MM-DD ou AAAA-MM-DD HH:MM:SS" }, 422);
  if (startsAt && expiresAt && expiresAt <= startsAt)
    return json({ error: "A expiracao deve ser posterior ao inicio" }, 422);
  const id = uuid();
  try {
    await env.DB.prepare(
      "INSERT INTO coupons(id,code,kind,value,min_cents,max_uses,active,starts_at,expires_at,note) VALUES(?,?,?,?,?,?,1,?,?,?)"
    ).bind(id, code, kind, value, minCents, maxUses, startsAt, expiresAt, cleanText(d.note, 120)).run();
  } catch (err) {
    if (/UNIQUE/i.test(err instanceof Error ? err.message : ""))
      return json({ error: "Ja existe um cupom com este codigo" }, 409);
    throw err;
  }
  await env.DB.prepare("INSERT INTO audit_logs(id,action,actor,target) VALUES(?,?,?,?)")
    .bind(uuid(), "create_coupon", adminEmail, id).run();
  return json({ id, code, kind, value, minCents, maxUses, startsAt, expiresAt }, 201);
}

/** Ativa ou desativa um cupom sem apagar historico de redencoes. */
export async function setCouponActive(env: Env, adminEmail: string, id: string, active: boolean) {
  if (!UUID.test(id)) return json({ error: "Cupom invalido" }, 422);
  const r = await env.DB.prepare("UPDATE coupons SET active=? WHERE id=?")
    .bind(active ? 1 : 0, id).run();
  if ((r.meta?.changes || 0) !== 1) return json({ error: "Cupom nao encontrado" }, 404);
  await env.DB.prepare("INSERT INTO audit_logs(id,action,actor,target) VALUES(?,?,?,?)")
    .bind(uuid(), active ? "activate_coupon" : "deactivate_coupon", adminEmail, id).run();
  return json({ id, active });
}
