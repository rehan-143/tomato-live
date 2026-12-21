const express = require('express');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const swagger = require('swagger-ui-express');
const {EventEmitter} = require('events');
const {db, url, Redis, order, publish} = require('./store');
const {view, delayReason} = require('./eta');
const {answer} = require('./support');

const SECRET = process.env.JWT_SECRET;
if (!SECRET) throw new Error('JWT_SECRET is required');
const HOOK = process.env.WEBHOOK_SECRET || 'whsec_aiopen_r2_test';
const app = express();
const bus = new EventEmitter().setMaxListeners(0);
const sub = new Redis(url);
sub.subscribe('track');
sub.on('message', (_, m) => {
  const e = JSON.parse(m);
  bus.emit(e.orderId, e);
});

const uid = () => crypto.randomUUID().replace(/-/g, '').slice(0, 16);
const fail = (status, code, message) => {
  throw Object.assign(new Error(message), {status, code});
};
const check = (ok, message) => ok || fail(400, 'VALIDATION', message);
const point = p => p && Number.isFinite(p.lat) && Number.isFinite(p.lng) &&
    Math.abs(p.lat) <= 85 && Math.abs(p.lng) <= 180;
const h = fn => (req, res, next) => fn(req, res).catch(next);
const sign = (id, role) => jwt.sign({id, role}, SECRET, {expiresIn: '7d'});
const auth = (...roles) => (req, res, next) => {
  try {
    req.user = jwt.verify(
        (req.headers.authorization || '').replace('Bearer ', '') ||
            req.query.token,
        SECRET, {algorithms: ['HS256']});
  } catch {
    return next(Object.assign(
        new Error('Missing or invalid token'),
        {status: 401, code: 'UNAUTHORIZED'}));
  }
  if (roles.length && !roles.includes(req.user.role))
    return next(Object.assign(
        new Error('Role not allowed'), {status: 403, code: 'FORBIDDEN'}));
  next();
};
const own = async (id, user) => {
  const o = await order(id);
  if (!o) fail(404, 'NOT_FOUND', 'Order not found');
  if (user.role !== 'admin' && o[user.role] !== user.id)
    fail(403, 'FORBIDDEN', 'Not your order');
  return o;
};
const self = req => req.user.role === 'admin' ||
    req.user.id === req.params.id ||
    fail(403, 'FORBIDDEN', 'Not your rider account');
const rateLimit = max => async (req, res, next) => {
  try {
    const k = `rl:${req.path}:${req.ip}`, n = await db.incr(k);
    if (n === 1) await db.expire(k, 60);
    if (n > max) fail(429, 'RATE_LIMITED', 'Too many requests');
    next();
  } catch (e) {
    next(e);
  }
};

async function createUser(role, {email, password, capacity, lat, lng} = {}) {
  const id = uid();
  if (email && !(await db.hsetnx('emails', email, id))) return null;
  await db.hset(
      'user:' + id,
      {role, password: password ? await bcrypt.hash(password, 10) : ''});
  if (role === 'rider')
    await db.hset('rider:' + id, {capacity: capacity || 2, load: 0});
  if (lat !== undefined) await db.hset('user:' + id, {lat, lng});
  return id;
}

// Webhook comes before express.json: the signature covers the raw bytes.
app.post(
    '/api/payments/webhook', express.raw({type: '*/*'}), h(async (req, res) => {
      const m =
          /^t=(\d+),v1=([a-f0-9]{64})$/.exec(req.get('X-Signature') || '');
      if (!m || !Buffer.isBuffer(req.body))
        fail(401, 'BAD_SIGNATURE', 'Missing signature');
      const want = crypto.createHmac('sha256', HOOK)
                       .update(`${m[1]}.`)
                       .update(req.body)
                       .digest();
      if (!crypto.timingSafeEqual(want, Buffer.from(m[2], 'hex')))
        fail(401, 'BAD_SIGNATURE', 'Signature mismatch');
      if (Math.abs(Date.now() / 1000 - +m[1]) > 300)
        fail(401, 'STALE_SIGNATURE', 'Timestamp too old');
      let e;
      try {
        e = JSON.parse(req.body);
      } catch {
        fail(400, 'VALIDATION', 'Invalid JSON');
      }
      check(
          e && e.id && e.type === 'payment.succeeded' && e.data?.order_id,
          'Bad event');
      const r = await db.pay(e.id, e.data.order_id, e.data.amount);
      if (r === 'replay') fail(409, 'REPLAY', 'Event already processed');
      if (r === 'missing') fail(404, 'NOT_FOUND', 'Order not found');
      if (r === 'amount')
        fail(400, 'AMOUNT_MISMATCH', 'Amount differs from order total');
      await publish(e.data.order_id, 'payment');
      res.json({ok: true});
    }));

app.use(express.json({limit: '20kb'}));
app.use((req, res, next) => {
  req.body ||= {};
  next();
});
app.use('/docs', swagger.serve, swagger.setup(require('./docs')));
app.get('/', (req, res) => res.redirect('/docs'));

app.post(
    '/api/auth/register', rateLimit(20), h(async (req, res) => {
      const {email, password, role, capacity, lat, lng} = req.body;
      check(
          typeof email === 'string' && email.includes('@'),
          'Valid email required');
      check(
          typeof password === 'string' && password.length >= 8,
          'Password needs 8+ characters');
      check(
          ['customer', 'restaurant', 'rider'].includes(role),
          'Role must be customer, restaurant or rider');
      check(
          role !== 'restaurant' || point({lat, lng}),
          'Restaurants need lat and lng');
      check(
          capacity === undefined ||
              (Number.isInteger(capacity) && capacity >= 1 && capacity <= 5),
          'Capacity must be 1-5');
      const id = await createUser(role, {
        email,
        password,
        capacity,
        ...(role === 'restaurant' && {lat, lng})
      });
      if (!id) fail(409, 'EMAIL_TAKEN', 'Email already registered');
      res.status(201).json({id, token: sign(id, role)});
    }));
app.post(
    '/api/auth/login', rateLimit(30), h(async (req, res) => {
      const id = await db.hget('emails', String(req.body.email));
      const u = id && await db.hgetall('user:' + id);
      if (!u || !(await bcrypt.compare(String(req.body.password), u.password)))
        fail(401, 'UNAUTHORIZED', 'Wrong email or password');
      res.json({id, token: sign(id, u.role)});
    }));

app.post(
    '/api/eval/actors', h(async (req, res) => {
      if (process.env.ENABLE_EVAL !== 'true')
        fail(404, 'NOT_FOUND', 'Disabled');
      const {
        riders = 0,
        restaurants = 0,
        customers = 0,
        near,
        rider_capacity = 2
      } = req.body;
      check(point(near), 'near.lat and near.lng required');
      check(
          [riders, restaurants, customers].every(
              n => Number.isInteger(n) && n >= 0 && n <= 500),
          'Counts must be 0-500');
      const make = (n, role) =>
          Promise.all(Array.from({length: n}, async () => {
            const id = await createUser(
                role,
                {capacity: rider_capacity, ...(role === 'restaurant' && near)});
            return {
              id,
              token: sign(id, role),
              ...(role === 'rider' && {capacity: rider_capacity})
            };
          }));
      res.json({
        riders: await make(riders, 'rider'),
        restaurants: await make(restaurants, 'restaurant'),
        customers: await make(customers, 'customer')
      });
    }));

app.post(
    '/api/orders', auth('customer'), h(async (req, res) => {
      const key = req.get('Idempotency-Key');
      check(key && key.length <= 200, 'Idempotency-Key header required');
      const restaurant = req.body.restaurant_id || req.body.restaurantId;
      const shop = restaurant && await db.hgetall('user:' + restaurant);
      check(shop && shop.role === 'restaurant', 'Unknown restaurant_id');
      const items = req.body.items || [];
      check(Array.isArray(items), 'items must be an array');
      const total = req.body.total ??
          (items.reduce((s, i) => s + (i?.price || 0) * (i?.qty || 1), 0) ||
           100);
      check(Number.isFinite(total) && total > 0, 'total must be positive');
      const drop =
          req.body.dropoff || {lat: +shop.lat + 0.01, lng: +shop.lng + 0.01};
      check(point(drop), 'dropoff needs lat and lng');
      const id = uid(),
            hash = crypto.createHash('sha256')
                       .update(JSON.stringify(req.body))
                       .digest('hex');
      const fields = {
        id,
        customer: req.user.id,
        restaurant,
        status: 'PLACED',
        total,
        createdAt: Date.now(),
        pickupLat: shop.lat,
        pickupLng: shop.lng,
        dropLat: drop.lat,
        dropLng: drop.lng
      };
      const [savedId, savedHash] =
          (await db.createOrder(
               `idem:${req.user.id}:${key}`, id, hash,
               JSON.stringify(Object.entries(fields).flat().map(String))))
              .split('|');
      if (savedHash !== hash)
        fail(422, 'IDEMPOTENCY_MISMATCH', 'Key reused with a different body');
      res.status(savedId === id ? 201 : 200)
          .json(await view(await order(savedId)));
    }));

app.get(
    '/api/orders/:id', auth(),
    h(async (req, res) =>
          res.json(await view(await own(req.params.id, req.user)))));

const rules = {
  // target: role -> legal source states
  ACCEPTED: {restaurant: 'PLACED', admin: 'PLACED'},
  READY: {restaurant: 'ACCEPTED', admin: 'ACCEPTED'},
  PICKED_UP: {rider: 'READY', admin: 'READY'},
  DELIVERED: {rider: 'PICKED_UP', admin: 'PICKED_UP'},
  CANCELLED: {
    customer: 'PLACED,ACCEPTED',
    restaurant: 'PLACED,ACCEPTED',
    admin: 'PLACED,ACCEPTED,READY'
  }
};
app.post('/api/orders/:id/status', auth(), h(async (req, res) => {
           const to = req.body.status, id = req.params.id;
           check(Object.hasOwn(rules, to), 'Unknown status');
           await own(id, req.user);
           const from = rules[to][req.user.role];
           if (!from)
             fail(403, 'FORBIDDEN', 'Your role cannot set this status');
           const r = await db.transition(id, to, from, Date.now());
           if (r !== 'ok')
             fail(
                 409, {
                   unpaid: 'PAYMENT_REQUIRED',
                   norider: 'NO_RIDER',
                   illegal: 'ILLEGAL_TRANSITION'
                 }[r],
                 `Cannot move to ${to}`);
           if (to === 'READY') await db.zadd('q:dispatch', Date.now(), id);
           await publish(id, 'status', {status: to});
           res.json(await view(await order(id)));
         }));

app.post(
    '/api/riders/:id/location', auth('rider', 'admin'), h(async (req, res) => {
      self(req);
      check(point(req.body), 'lat and lng must be valid numbers');
      const {lat, lng} = req.body, id = req.params.id, now = Date.now();
      const [, , , [, orders]] = await db.pipeline()
                                     .geoadd('riders:geo', lng, lat, id)
                                     .zadd('riders:seen', now, id)
                                     .hset('rider:' + id, {lat, lng, seen: now})
                                     .smembers(`rider:${id}:orders`)
                                     .exec();
      await Promise.all(orders.map(o => publish(o, 'location', {lat, lng})));
      res.json({ok: true});
    }));
app.get(
    '/api/riders/:id/offers', auth('rider', 'admin'), h(async (req, res) => {
      self(req);
      const offers = [];
      for (const offer of await db.smembers(`rider:${req.params.id}:offers`)) {
        const o = await order(offer.split('.')[0]);
        if (o && o.offerId === offer && +o.offerExp > Date.now())
          offers.push({offer_id: offer, order_id: o.id});
      }
      res.json({offers});
    }));
app.post(
    '/api/riders/:id/offers/:offerId/accept', auth('rider'),
    h(async (req, res) => {
      self(req);
      const id = req.params.offerId.split('.')[0];
      if (await db.accept(id, req.user.id, req.params.offerId, Date.now()) !==
          'ok')
        fail(409, 'OFFER_EXPIRED', 'Offer is no longer yours');
      await publish(id, 'assigned', {rider_id: req.user.id});
      res.json({ok: true, order_id: id});
    }));

app.get('/api/orders/:id/track', auth(), h(async (req, res) => {
          const id = req.params.id;
          await own(id, req.user);
          res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            'X-Accel-Buffering': 'no'
          });
          const send = async (e = {}) => {
            try {
              const data = {
                ...await view(await order(id)),
                ...(e.lat !== undefined && {location: {lat: e.lat, lng: e.lng}})
              };
              res.write(`event: ${e.type || 'snapshot'}\ndata: ${
                  JSON.stringify(data)}\n\n`);
            } catch (err) {
              console.error(err.message);
            }
          };
          bus.on(id, send);
          const beat = setInterval(() => res.write(': ping\n\n'), 15000);
          req.on('close', () => {
            clearInterval(beat);
            bus.off(id, send);
          });
          await send();
        }));

app.post(
    '/api/support/ask', auth('customer', 'admin'), rateLimit(30),
    h(async (req, res) => {
      const {question} = req.body;
      check(
          typeof question === 'string' && question.length > 0 &&
              question.length <= 500,
          'question required (max 500)');
      let id = req.body.order_id || req.body.orderId;
      if (!id) {
        const mine =
            (await Promise.all((await db.smembers('orders')).map(order)))
                .filter(o => o?.customer === req.user.id);
        id = mine.sort((a, b) => b.createdAt - a.createdAt)[0]?.id;
      }
      res.json(await answer(question, await own(id, req.user)));
    }));
app.get('/api/ops/delays', auth('admin'), h(async (req, res) => {
          const all =
              (await Promise.all((await db.smembers('orders')).map(order)))
                  .filter(Boolean);
          res.json({
            delays: all.map(o => ({
                              order_id: o.id,
                              status: o.status,
                              reason: delayReason(o)
                            }))
                        .filter(d => !['NONE', 'CANCELLED'].includes(d.reason))
          });
        }));

app.use(
    (req, res) => res.status(404).json(
        {error: {code: 'NOT_FOUND', message: 'No such route'}}));
app.use((err, req, res, next) => {
  const status = err.status || 500;
  if (status === 500) console.error(err);
  res.status(status).json({
    error: {
      code: status === 500 ? 'INTERNAL' : err.code || 'BAD_REQUEST',
      message: status === 500 ? 'Something went wrong' : err.message
    }
  });
});

app.set('trust proxy', 1);
(async () => {
  const pw = process.env.DEMO_PASSWORD;
  if (pw)
    for (const role of ['admin', 'customer', 'restaurant', 'rider'])
      await createUser(role, {
        email: `${role}@demo.in`,
        password: pw,
        ...(role === 'restaurant' && {lat: 28.75, lng: 77.117})
      });
  if (pw) for (const role of ['admin', 'customer', 'restaurant', 'rider']) await db.hset('user:' + await db.hget('emails', role + '@demo.in'), 'password', await bcrypt.hash(pw, 10));
  require('./worker').start();
  app.listen(process.env.PORT || 3000, () => console.log('listening'));
})();
