const crypto = require('crypto');
const { db, order, publish } = require('./store');
const TTL = +process.env.OFFER_TTL_MS || 30000;
const RADIUS = +process.env.RADIUS_KM || 5;

async function dispatch(id) {
  await db.release(id, Date.now());
  const o = await order(id);
  if (!o || o.status !== 'READY' || o.rider) return db.zrem('q:dispatch', id);
  if (o.offerRider) return db.zadd('q:dispatch', +o.offerExp, id);
  const near = await db.geosearch('riders:geo', 'FROMLONLAT', o.pickupLng, o.pickupLat, 'BYRADIUS', RADIUS, 'km', 'ASC');
  const tried = new Set(await db.smembers(`order:${id}:tried`));
  const mates = []; // batching: riders already holding an unpicked order from this restaurant go first
  for (const r of near.slice(0, 5)) {
    for (const oid of await db.smembers(`rider:${r}:orders`)) {
      const [rest, st] = await db.hmget('order:' + oid, 'restaurant', 'status');
      if (rest === o.restaurant && st === 'READY') { mates.push(r); break; }
    }
  }
  const ranked = [...mates, ...near.filter(r => !mates.includes(r))];
  for (const rider of ranked) {
    if (tried.has(rider)) continue;
    const offer = `${id}.${crypto.randomBytes(6).toString('hex')}`, exp = Date.now() + TTL;
    const res = await db.offer(id, rider, offer, Date.now(), exp);
    if (res === 'skip') return;
    if (res !== 'ok') continue;
    await db.sadd(`order:${id}:tried`, rider);
    return db.zadd('q:dispatch', exp, id);
  }
  await db.del(`order:${id}:tried`); // everyone tried: start another round shortly
  await db.zadd('q:dispatch', Date.now() + 2000, id);
}

async function loop() {
  try {
    const jobs = await db.claim(Date.now());
    await Promise.all(jobs.map(id => dispatch(id).catch(e => console.error('dispatch', id, e.message))));
  } catch (e) { console.error(e.message); }
  setTimeout(loop, 250);
}

async function sweep() { // riders silent for 60s go offline
  const stale = await db.zrangebyscore('riders:seen', '-inf', Date.now() - 60000);
  if (stale.length) await db.multi().zrem('riders:geo', ...stale).zrem('riders:seen', ...stale).exec();
}
module.exports = { start() { loop(); setInterval(() => sweep().catch(console.error), 5000); } };
