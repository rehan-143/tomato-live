// Needs a running server with ENABLE_EVAL=true and an empty Redis (no other riders nearby).
const test = require('node:test');
const assert = require('node:assert');
const { call, readyOrder, actors, ping, sleep, near } = require('../scripts/helpers');

test('parallel creates with one key make one order', async () => {
  const { restaurants: [shop], customers: [c] } = await actors(0);
  const res = await Promise.all(Array.from({ length: 10 }, () =>
    call('POST', '/api/orders', c.token, { restaurant_id: shop.id, total: 100 }, { 'Idempotency-Key': 'same' })));
  assert.equal(new Set(res.map(r => r.body.id)).size, 1);
});

test('rider is never offered more than capacity', async () => {
  const { riders: [r], restaurants: [shop], customers: [c] } = await actors(1);
  await ping(r);
  await Promise.all(Array.from({ length: 6 }, () => readyOrder(c, shop)));
  await sleep(2000);
  const { body } = await call('GET', `/api/riders/${r.id}/offers`, r.token);
  assert.equal(body.offers.length, 2);
  const url = `/api/riders/${r.id}/offers/${body.offers[0].offer_id}/accept`;
  const twice = await Promise.all([call('POST', url, r.token), call('POST', url, r.token)]);
  assert.ok(twice.every(x => x.status === 200));
});

test('unsigned webhook and unpaid accept are rejected', async () => {
  const { restaurants: [shop], customers: [c] } = await actors(0);
  const { body: o } = await call('POST', '/api/orders', c.token, { restaurant_id: shop.id, total: 100 }, { 'Idempotency-Key': String(Date.now()) });
  assert.equal((await call('POST', '/api/payments/webhook', null, { id: 'x' })).status, 401);
  assert.equal((await call('POST', `/api/orders/${o.id}/status`, shop.token, { status: 'ACCEPTED' })).status, 409);
});
