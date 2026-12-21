const { call, readyOrder, actors, ping, sleep } = require('./helpers');
(async () => {
  const { riders, restaurants: [shop], customers: [cust] } = await actors(100);
  await Promise.all(riders.map(ping));
  const ids = [];
  for (let i = 0; i < 200; i += 20) ids.push(...await Promise.all(Array.from({ length: 20 }, () => readyOrder(cust, shop))));
  const won = new Map(), held = new Map();
  let doubles = 0;
  for (let round = 0; round < 90 && ids.some(id => !won.has(id)); round++) {
    await Promise.all(riders.map(async r => {
      await ping(r);
      const { body } = await call('GET', `/api/riders/${r.id}/offers`, r.token);
      for (const o of body.offers) {
        const res = await call('POST', `/api/riders/${r.id}/offers/${o.offer_id}/accept`, r.token);
        if (res.status !== 200) continue;
        if (won.has(o.order_id)) doubles++;
        won.set(o.order_id, r.id);
        held.set(r.id, [...(held.get(r.id) || []), o.order_id]);
      }
      // deliver one held order now and then so capacity frees up
      const next = held.get(r.id)?.[0];
      if (next && Math.random() < 0.5) {
        for (const status of ['PICKED_UP', 'DELIVERED']) await call('POST', `/api/orders/${next}/status`, r.token, { status });
        held.get(r.id).shift();
      }
    }));
    console.log(`assigned ${ids.filter(id => won.has(id)).length}/${ids.length}, double assignments ${doubles}`);
    await sleep(1000);
  }
  process.exit(doubles || ids.some(id => !won.has(id)) ? 1 : 0);
})();
