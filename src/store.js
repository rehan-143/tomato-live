const Redis = require('ioredis');
const url = process.env.REDIS_URL || 'redis://localhost:6379';
const db = new Redis(url);

// Lua runs atomically in Redis: nothing else executes between the check and the write.
// (Single-node Redis assumed: some keys are built inside the scripts.)
const define = (name, lua) => db.defineCommand(name, { numberOfKeys: 0, lua });

define('createOrder', `
local idem, id, hash = ARGV[1], ARGV[2], ARGV[3]
local old = redis.call('GET', idem)
if old then return old end
redis.call('SET', idem, id .. '|' .. hash, 'EX', 86400)
redis.call('HSET', 'order:' .. id, unpack(cjson.decode(ARGV[4])))
redis.call('SADD', 'orders', id)
return id .. '|' .. hash`);

define('offer', `
local id, rider, offer, now, exp = ARGV[1], ARGV[2], ARGV[3], tonumber(ARGV[4]), ARGV[5]
local o, r = 'order:' .. id, 'rider:' .. rider
if redis.call('HGET', o, 'status') ~= 'READY' or redis.call('HGET', o, 'rider') or redis.call('HGET', o, 'offerRider') then return 'skip' end
if now - tonumber(redis.call('HGET', r, 'seen') or '0') > 60000 then return 'offline' end
if tonumber(redis.call('HGET', r, 'load') or '0') >= tonumber(redis.call('HGET', r, 'capacity') or '0') then return 'full' end
redis.call('HINCRBY', r, 'load', 1)
redis.call('HSET', o, 'offerId', offer, 'offerRider', rider, 'offerExp', exp)
redis.call('SADD', r .. ':offers', offer)
return 'ok'`);

define('release', `
local o = 'order:' .. ARGV[1]
local rider, exp = redis.call('HGET', o, 'offerRider'), redis.call('HGET', o, 'offerExp')
if not rider or tonumber(exp) > tonumber(ARGV[2]) then return 0 end
redis.call('HINCRBY', 'rider:' .. rider, 'load', -1)
redis.call('SREM', 'rider:' .. rider .. ':offers', redis.call('HGET', o, 'offerId'))
redis.call('HDEL', o, 'offerId', 'offerRider', 'offerExp')
return 1`);

define('accept', `
local id, rider, offer, now = ARGV[1], ARGV[2], ARGV[3], tonumber(ARGV[4])
local o = 'order:' .. id
if redis.call('HGET', o, 'acceptedOffer') == offer and redis.call('HGET', o, 'rider') == rider then return 'ok' end
if redis.call('HGET', o, 'status') ~= 'READY' or redis.call('HGET', o, 'offerId') ~= offer
  or redis.call('HGET', o, 'offerRider') ~= rider or tonumber(redis.call('HGET', o, 'offerExp')) <= now then return 'expired' end
redis.call('HSET', o, 'rider', rider, 'acceptedOffer', offer)
redis.call('HDEL', o, 'offerId', 'offerRider', 'offerExp')
redis.call('SREM', 'rider:' .. rider .. ':offers', offer)
redis.call('SADD', 'rider:' .. rider .. ':orders', id)
return 'ok'`);

define('transition', `
local id, to, from, now = ARGV[1], ARGV[2], ARGV[3], ARGV[4]
local o = 'order:' .. id
local cur = redis.call('HGET', o, 'status')
if not string.find(',' .. from .. ',', ',' .. cur .. ',', 1, true) then return 'illegal' end
if to == 'ACCEPTED' and redis.call('HGET', o, 'paid') ~= '1' then return 'unpaid' end
local rider = redis.call('HGET', o, 'rider')
if to == 'PICKED_UP' and not rider then return 'norider' end
redis.call('HSET', o, 'status', to, to .. '_at', now)
if to == 'DELIVERED' or to == 'CANCELLED' then
  local held = rider or redis.call('HGET', o, 'offerRider')
  if held then
    redis.call('HINCRBY', 'rider:' .. held, 'load', -1)
    redis.call('SREM', 'rider:' .. held .. ':orders', id)
    local offer = redis.call('HGET', o, 'offerId')
    if offer then redis.call('SREM', 'rider:' .. held .. ':offers', offer) end
    redis.call('HDEL', o, 'offerId', 'offerRider', 'offerExp')
  end
end
return 'ok'`);

define('pay', `
local o = 'order:' .. ARGV[2]
if redis.call('SISMEMBER', 'events', ARGV[1]) == 1 then return 'replay' end
if redis.call('EXISTS', o) == 0 then return 'missing' end
if tonumber(redis.call('HGET', o, 'total')) ~= tonumber(ARGV[3]) then return 'amount' end
redis.call('SADD', 'events', ARGV[1])
redis.call('HSET', o, 'paid', '1')
return 'ok'`);

// Delayed queue: a claimed job is pushed 10s ahead (a lease), so a crashed worker loses nothing.
define('claim', `
local jobs = redis.call('ZRANGEBYSCORE', 'q:dispatch', '-inf', ARGV[1], 'LIMIT', 0, 20)
for _, j in ipairs(jobs) do redis.call('ZADD', 'q:dispatch', ARGV[1] + 10000, j) end
return jobs`);

const order = async id => { const o = await db.hgetall('order:' + id); return o.id ? o : null; };
const publish = (id, type, data = {}) => db.publish('track', JSON.stringify({ orderId: id, type, ...data }));
module.exports = { db, url, Redis, order, publish };
