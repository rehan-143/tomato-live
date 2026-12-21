# Tomato Live
Order dispatch and live tracking backend. Node, Express, Redis. API docs at `/docs`.

## Setup
    docker compose up --build
    npm install && npm test          # in a second terminal, on a fresh Redis
    npm run simulate                 # 200 orders, 100 moving riders

## Test logins
`admin@demo.in`, `customer@demo.in`, `restaurant@demo.in`, `rider@demo.in`, password = `DEMO_PASSWORD`.

## Tracking
SSE at `GET /api/orders/:id/track` with a Bearer header (or `?token=`). Events: snapshot, status, payment, assigned, location.

## Feature status
M1-M7, G1, G2 implemented; bonus: rate limiting on auth and support. `npm test` covers the order flow, dispatch limits, offer timeout, offline riders, tracking and webhooks. Flush a local or test Redis before running it.

## Assumptions
- Payment does not auto-accept. The restaurant accepts, and only once the order is paid.
- A replayed webhook returns 409.

## AI usage log
- 21 Dec: Claude generated the initial code, tests and docs from the problem statement.
