const routes = [
  [
    'post', '/api/auth/register',
    {email: 'a@b.com', password: 'secret123', role: 'customer'}
  ],
  ['post', '/api/auth/login', {email: 'a@b.com', password: 'secret123'}],
  ['post', '/api/orders', {restaurant_id: 'id', total: 250}],
  ['get', '/api/orders/{id}'], ['get', '/api/orders/{id}/track'],
  ['post', '/api/orders/{id}/status', {status: 'ACCEPTED'}],
  ['post', '/api/riders/{id}/location', {lat: 28.75, lng: 77.11}],
  ['get', '/api/riders/{id}/offers'],
  ['post', '/api/riders/{id}/offers/{offerId}/accept'],
  [
    'post', '/api/payments/webhook', {
      id: 'evt_1',
      type: 'payment.succeeded',
      data: {order_id: 'id', amount: 250}
    }
  ],
  [
    'post', '/api/support/ask', {question: 'Where is my order?', order_id: 'id'}
  ],
  ['get', '/api/ops/delays'],
  [
    'post', '/api/eval/actors', {
      riders: 2,
      restaurants: 1,
      customers: 1,
      near: {lat: 28.75, lng: 77.11},
      rider_capacity: 2
    }
  ]
];
const paths = {};
for (const [method, path, example] of routes) {
  const parameters = [...path.matchAll(/{(\w+)}/g)].map(
      m => (
          {name: m[1], in : 'path', required: true, schema: {type: 'string'}}));
  if (path === '/api/orders')
    parameters.push({ name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string' } });
  if (path.endsWith('webhook'))
    parameters.push({ name: 'X-Signature', in: 'header', required: true, schema: { type: 'string' } });
  (paths[path] ||= {})[method] = {
    parameters,
    responses: {
      200: {description: 'OK'},
      400: {description: '{"error":{"code","message"}}'}
    },
    ...(example && {requestBody: {content: {'application/json': {example}}}})
  };
}
module.exports = {
  openapi: '3.0.3',
  info: {title: 'Tomato Live', version: '1.0.0'},
  paths,
  components: {securitySchemes: {jwt: {type: 'http', scheme: 'bearer'}}},
  security: [{jwt: []}]
};
