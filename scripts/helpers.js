const crypto = require('crypto');
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const HOOK = process.env.WEBHOOK_SECRET || 'whsec_aiopen_r2_test';
const near = { lat: 28.75, lng: 77.117 };
async function call(method, path, token, body, headers = {}) {
  const raw = body && JSON.stringify(body);
  const res = await fetch(BASE + path, { method, body: raw, headers: { 'content-type': 'application/json', ...(token && { authorization: 'Bearer ' + token }), ...headers } });
  return { status: res.status, body: await res.json() };
}
async function pay(orderId, amount = 100, id = 'evt_' + crypto.randomUUID()) {
  const event = { id, type: 'payment.succeeded', data: { order_id: orderId, amount } };
  const t = Math.floor(Date.now() / 1000);
  const v1 = crypto.createHmac('sha256', HOOK).update(`${t}.${JSON.stringify(event)}`).digest('hex');
  return call('POST', '/api/payments/webhook', null, event, { 'X-Signature': `t=${t},v1=${v1}` });
}
async function readyOrder(customer, shop) {
  const { body: o } = await call('POST', '/api/orders', customer.token, { restaurant_id: shop.id, total: 100 }, { 'Idempotency-Key': crypto.randomUUID() });
  await pay(o.id);
  for (const status of ['ACCEPTED', 'READY']) await call('POST', `/api/orders/${o.id}/status`, shop.token, { status });
  return o.id;
}
const actors = async (riders, at = near) => (await call('POST', '/api/eval/actors', null, { riders, restaurants: 1, customers: 1, near: at, rider_capacity: 2 })).body;
const ping = (r, at = near) => call('POST', `/api/riders/${r.id}/location`, r.token, { lat: at.lat + Math.random() / 500, lng: at.lng + Math.random() / 500 });
const sleep = ms => new Promise(r => setTimeout(r, ms));
module.exports = { BASE, pay, call, readyOrder, actors, ping, sleep, near };
