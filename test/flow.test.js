// Needs a running server (ENABLE_EVAL=true). Each test uses its own area so riders don't mix.
const test = require('node:test');
const assert = require('node:assert');
const { BASE, pay, call, readyOrder, actors, ping, sleep } = require('../scripts/helpers');

const area = () => ({ lat: 10 + Math.random() * 15, lng: 72 + Math.random() * 10 });
const offers = async r => (await call('GET', `/api/riders/${r.id}/offers`, r.token)).body.offers;
const accept = (r, o) => call('POST', `/api/riders/${r.id}/offers/${o.offer_id}/accept`, r.token);
const move = (who, id, status) => call('POST', `/api/orders/${id}/status`, who.token, { status });

test('full flow with live tracking and support', async () => {
  const at = area(), { riders: [r], restaurants: [shop], customers: [c] } = await actors(1, at);
  await ping(r, at);
  const id = await readyOrder(c, shop);
  const stop = new AbortController();
  const res = await fetch(`${BASE}/api/orders/${id}/track`, { headers: { authorization: 'Bearer ' + c.token }, signal: stop.signal });
  const reader = res.body.getReader();
  let seen = '';
  const until = async word => { while (!seen.includes(word)) seen += new TextDecoder().decode((await reader.read()).value); };
  await until('event: snapshot');
  await sleep(1500);
  const [offer] = await offers(r);
  assert.equal((await accept(r, offer)).status, 200);
  await ping(r, at);
  await until('event: location');
  stop.abort();
  assert.equal((await move(r, id, 'DELIVERED')).status, 409);
  assert.equal((await move(r, id, 'PICKED_UP')).status, 200);
  assert.equal((await move(r, id, 'DELIVERED')).body.status, 'DELIVERED');
  const help = await call('POST', '/api/support/ask', c.token, { question: 'Where is my order?', order_id: id });
  assert.equal(help.body.status, 'DELIVERED');
});

test('webhook: wrong amount and replay are rejected', async () => {
  const { restaurants: [shop], customers: [c] } = await actors(0, area());
  const { body: o } = await call('POST', '/api/orders', c.token, { restaurant_id: shop.id, total: 100 }, { 'Idempotency-Key': String(Math.random()) });
  const event = 'evt_' + Math.random();
  assert.equal((await pay(o.id, 1)).status, 400);
  assert.equal((await pay(o.id, 100, event)).status, 200);
  assert.equal((await pay(o.id, 100, event)).status, 409);
});

test('parallel accepts never double assign or exceed capacity', async () => {
  const at = area(), { riders, restaurants: [shop], customers: [c] } = await actors(4, at);
  await Promise.all(riders.map(r => ping(r, at)));
  await Promise.all(Array.from({ length: 10 }, () => readyOrder(c, shop)));
  await sleep(4000);
  const won = [];
  await Promise.all(riders.map(async r => {
    const mine = await offers(r);
    assert.ok(mine.length <= 2);
    for (const o of mine) if ((await accept(r, o)).status === 200) won.push(o.order_id);
  }));
  assert.equal(new Set(won).size, won.length);
  assert.equal(won.length, 8);
});

test('late accept is rejected and the order moves on', { timeout: 60000 }, async () => {
  const at = area(), { riders, restaurants: [shop], customers: [c] } = await actors(2, at);
  await Promise.all(riders.map(r => ping(r, at)));
  await readyOrder(c, shop);
  await sleep(1500);
  const lists = await Promise.all(riders.map(offers));
  const i = lists.findIndex(l => l.length);
  await sleep(31000);
  assert.equal((await accept(riders[i], lists[i][0])).status, 409);
  assert.equal((await offers(riders[1 - i])).length, 1);
});

test('silent rider goes offline', { timeout: 90000 }, async () => {
  const at = area(), { riders: [r], restaurants: [shop], customers: [c] } = await actors(1, at);
  await ping(r, at);
  await sleep(66000);
  await readyOrder(c, shop);
  await sleep(2000);
  assert.equal((await offers(r)).length, 0);
});
