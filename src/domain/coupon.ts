/**
 * Cupom promocional: normalizacao, leitura e avaliacao pura.
 * Nunca confiar no valor vindo do cliente: o preco e sempre recalculado no servidor.
 */
export type CouponRow = {
  id: string;
  code: string;
  kind: string;
  value: number;
  min_cents: number;
  max_uses: number | null;
  active: number;
  uses: number;
  expired: number;
  not_started: number;
};

export type CouponProblem = "" | "not-found" | "unavailable" | "minimum";

/** Codigos sao comparados sem diferenciar maiusculas e sem espacos nas pontas. */
export function normalizeCouponCode(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const code = raw.trim().toUpperCase();
  return /^[A-Z0-9][A-Z0-9-]{2,31}$/.test(code) ? code : "";
}

export function couponKindOK(kind: unknown): kind is "percent" | "fixed" {
  return kind === "percent" || kind === "fixed";
}

export function couponValueOK(kind: string, value: unknown): boolean {
  if (!Number.isSafeInteger(value) || (value as number) <= 0) return false;
  const v = value as number;
  // Percentual acima de 100% nao faz sentido; valor fixo tem teto de R$ 20.000,00.
  return kind === "percent" ? v <= 100 : v <= 2_000_000;
}

/** Motivo pelo qual o cupom nao pode ser usado agora. Vazio significa apto. */
export function couponProblem(row: CouponRow | null, subtotalCents: number): CouponProblem {
  if (!row) return "not-found";
  if (row.active !== 1) return "unavailable";
  if (row.expired || row.not_started) return "unavailable";
  if (row.max_uses !== null && row.uses >= row.max_uses) return "unavailable";
  if (!couponKindOK(row.kind) || !couponValueOK(row.kind, row.value)) return "unavailable";
  if (!Number.isSafeInteger(subtotalCents) || subtotalCents <= 0) return "minimum";
  if (subtotalCents < row.min_cents) return "minimum";
  return "";
}

/** Desconto do cupom sobre o valor ja descontado. Nunca abaixo de R$ 1,00 no total. */
export function couponDiscountCents(row: Pick<CouponRow, "kind" | "value">, baseCents: number): number {
  if (!Number.isSafeInteger(baseCents) || baseCents <= 0) return 0;
  if (!couponKindOK(row.kind) || !couponValueOK(row.kind, row.value)) return 0;
  if (row.kind === "percent") return Math.min(baseCents, Math.floor((baseCents * row.value) / 100));
  return Math.min(baseCents, row.value);
}

/** Descricao curta para exibicao, sem formatacao de moeda no dominio. */
export function couponLabel(row: Pick<CouponRow, "code" | "kind" | "value">): string {
  return row.kind === "percent" ? `${row.code} (${row.value}%)` : `${row.code}`;
}
