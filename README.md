# Tomato Live
Order dispatch and live tracking backend. Node, Express, Redis. API docs at `/docs`.

## Live demo
https://tomato-live-06nw.onrender.com/docs

## Setup
    docker compose up --build
    npm install && npm test          # in a second terminal, on a fresh Redis
    npm run simulate                 # 200 orders, 100 moving riders

## Test logins
`admin@demo.in`, `customer@demo.in`, `restaurant@demo.in`, `rider@demo.in`

Password on the live demo: `Rehan143`
## What I learned
"Redis runs one Lua script at a time, so two riders can't get the same order."
"An offer expires after 30 seconds, so a late accept is rejected and the next rider is offered the order."
## Tracking
SSE at `GET /api/orders/:id/track` with a Bearer header (or `?token=`). Events: snapshot, status, payment, assigned, location.

## AI support
Groq tool calling picks the lookup, and the server writes the reply from stored data. Keyword matching is the fallback if the call fails.

## Feature status
M1-M7, G1, G2 implemented; bonus: rate limiting on auth and support. `npm test` covers the order flow, dispatch limits, offer timeout, offline riders, tracking and webhooks. Flush a local or test Redis before running it.

Tested on the live server: 8 tests passed, and the simulator assigned 200/200 orders with 0 double assignments.

## Assumptions
- Payment does not auto-accept. The restaurant accepts, and only once the order is paid.
- A replayed webhook returns 409.

## AI usage log
- 21 Dec: Claude generated the initial code, tests and docs from the problem statement.
- 21 Dec: Claude helped with deployment, a simulator fix and the switch to Groq.
## Bonus: batching
When an order is READY, riders (among the 5 nearest) who already hold an unpicked order from the same restaurant are offered it first, up to their capacity of 2. This is a simple rule, not route optimisation.

## Bonus: batching
When an order is READY, riders (among the 5 nearest) who already hold an unpicked order from the same restaurant are offered it first, up to their capacity of 2. This is a simple rule, not route optimisation.

## Bonus: batching
When an order is READY, riders (among the 5 nearest) who already hold an unpicked order from the same restaurant are offered it first, up to their capacity of 2. This is a simple rule, not route optimisation.
