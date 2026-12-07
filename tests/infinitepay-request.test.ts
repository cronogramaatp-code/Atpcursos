import test from "node:test";
import assert from "node:assert/strict";
import {buildCheckoutRequest, buildPaymentCheckRequest} from "../src/domain/infinitepay-request";
const order = {id:"order-test-123",totalCents:3700,name:"Aluno Teste",email:"aluno@example.test",origin:"https://atpconcursos.pages.dev"};
const now = Date.parse("2026-12-07T12:00:00Z");
test("basic checkout retains handle and legacy webhook without advanced options", () => {
  const r = buildCheckoutRequest({handle:"test-shop"},order,now);
  assert.equal(r.headers["X-Api-Key"],undefined);
  assert.equal((r.body as any).handle,"test-shop");
  assert.equal((r.body as any).options,undefined);
  assert.equal((r.body as any).webhook_url,order.origin+"/api/webhooks/infinitepay");
});
test("advanced mode puts the key in the header only and sets one-use digital checkout", () => {
  const r = buildCheckoutRequest({handle:"test-shop",apiKey:"dummy-test-only"},order,now);
  assert.equal(r.headers["X-Api-Key"],"dummy-test-only");
  const body = r.body as any;
  assert.equal(body.handle,undefined);
  assert.equal(body.options.single_payment,true);
  assert.equal(body.options.require_delivery_address,false);
  assert.equal(body.options.valid_until,"2026-12-08T12:00:00.000Z");
  assert.deepEqual(body.webhook.events,["paid"]);
  assert.equal(body.items[0].price,3700);
  assert.ok(!JSON.stringify(body).includes("dummy-test-only"));
});
test("payment check preserves order identifiers and keeps the secret out of the body", () => {
  const r = buildPaymentCheckRequest({apiKey:"dummy-test-only",handle:"test-shop"},"order","tx","slug");
  assert.equal(r.headers["X-Api-Key"],"dummy-test-only");
  assert.deepEqual(r.body,{handle:"test-shop",order_nsu:"order",transaction_nsu:"tx",slug:"slug"});
});
test("rejects missing credentials, unsafe origin and noninteger price", () => {
  assert.throws(()=>buildCheckoutRequest({},order,now));
  assert.throws(()=>buildCheckoutRequest({handle:"test"},{...order,origin:"http://example.test"},now));
  assert.throws(()=>buildCheckoutRequest({handle:"test"},{...order,totalCents:3.7},now));
});
