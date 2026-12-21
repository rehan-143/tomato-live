const {db} = require('./store');
const rad = d => d * Math.PI / 180;
function km(a, b) {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
      Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) *
          Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
const minutes = d => d / 20 * 60;  // assumes 20 km/h city speed

async function eta(o) {
  if (['DELIVERED', 'CANCELLED'].includes(o.status)) return null;
  const pick = {lat: +o.pickupLat, lng: +o.pickupLng},
        drop = {lat: +o.dropLat, lng: +o.dropLng};
  const r = o.rider ? await db.hgetall('rider:' + o.rider) : null;
  const pos = r && r.lat ? {lat: +r.lat, lng: +r.lng} : null;
  if (o.status === 'PICKED_UP')
    return Math.ceil(minutes(km(pos || pick, drop)));
  const prep = o.status === 'READY' ? 0 : 15;
  return Math.ceil(
      Math.max(prep, pos ? minutes(km(pos, pick)) : 5) +
      minutes(km(pick, drop)));
}

async function view(o) {
  return {
    id: o.id,
    status: o.status,
    total: +o.total,
    paid: o.paid === '1',
    restaurant_id: o.restaurant,
    customer_id: o.customer,
    rider_id: o.rider || null,
    eta_minutes: await eta(o)
  };
}

function delayReason(o, now = Date.now()) {
  const since = t => (now - +t) / 60000;
  if (o.status === 'CANCELLED') return 'CANCELLED';
  if (o.status === 'DELIVERED') return 'NONE';
  if (o.status === 'PLACED')
    return o.paid !== '1'      ? 'PAYMENT_PENDING' :
        since(o.createdAt) > 3 ? 'RESTAURANT_NOT_ACCEPTING' :
                                 'NONE';
  if (o.status === 'ACCEPTED')
    return since(o.ACCEPTED_at) > 20 ? 'KITCHEN_DELAY' : 'NONE';
  if (o.status === 'READY')
    return !o.rider ? (since(o.READY_at) > 1 ? 'NO_RIDER_AVAILABLE' : 'NONE') :
        since(o.READY_at) > 10 ? 'RIDER_SLOW_TO_PICKUP' :
                                 'NONE';
  return since(o.PICKED_UP_at) > 30 ? 'SLOW_DELIVERY' : 'NONE';
}
module.exports = {
  eta,
  view,
  delayReason
};
