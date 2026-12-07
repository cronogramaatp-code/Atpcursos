/** Server-side request builder for the documented InfinitePay checkout contract. */
type Credentials = { handle?: string; apiKey?: string };
type Order = { id: string; totalCents: number; name: string; email: string; origin: string };
export function buildCheckoutRequest(credentials: Credentials, order: Order, nowMs: number) {
  const key = credentials.apiKey?.trim();
  const handle = credentials.handle?.trim();
  if (!key && !handle) throw new Error("INFINITEPAY_NOT_CONFIGURED");
  if (!Number.isSafeInteger(order.totalCents) || order.totalCents < 100 || !order.id ||
      !Number.isFinite(nowMs)) throw new Error("INVALID_CHECKOUT");
  const origin = new URL(order.origin);
  if (origin.protocol !== "https:" || origin.username || origin.password || origin.port ||
      origin.pathname !== "/" || origin.search || origin.hash) throw new Error("INVALID_ORIGIN");
  const webhook = origin.origin + "/api/webhooks/infinitepay";
  const headers: Record<string, string> = {"Content-Type": "application/json"};
  const common = {
    order_nsu: order.id,
    redirect_url: origin.origin + "/meus-materiais",
    items: [{quantity: 1, price: order.totalCents, description: "Pedido digital ATP " + order.id.slice(0, 8)}],
    customer: {name: order.name, email: order.email}
  };
  // Subscribe only to paid until the new event envelope and refund verification
  // are implemented and tested. Never infer a refund from an untrusted webhook.
  if (key) {
    headers["X-Api-Key"] = key;
    return {headers, body: {...common, webhook: {url: webhook, events: ["paid"]},
      options: {single_payment: true, require_delivery_address: false, assured_installments: 0,
        valid_until: new Date(nowMs + 86400000).toISOString(),
        payment_methods_enabled: ["credit_card", "pix"]}}};
  }
  return {headers, body: {...common, handle, webhook_url: webhook}};
}
export function buildPaymentCheckRequest(credentials: Credentials, orderId: string, transaction: string, slug: string) {
  const key = credentials.apiKey?.trim();
  const handle = credentials.handle?.trim();
  if (!key && !handle) throw new Error("INFINITEPAY_NOT_CONFIGURED");
  const headers: Record<string, string> = {"Content-Type": "application/json"};
  if (key) headers["X-Api-Key"] = key;
  return {headers, body: {...(handle ? {handle} : {}), order_nsu: orderId, transaction_nsu: transaction, slug}};
}
