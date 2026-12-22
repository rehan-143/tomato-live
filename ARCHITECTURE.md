# Architecture
```mermaid
flowchart LR
  C[Clients] --> API[Express API]
  API --> R[(Redis: orders, GEO, queue)]
  W[Dispatch worker] <--> R
  R -- pub/sub --> SSE[SSE gateway] --> C
  P[Payment mock] --> API
```
One deployable with separate modules.

## Data model
- `order:{id}` hash: status, total, paid, rider, offerId/offerRider/offerExp, timestamps
- `rider:{id}` hash: capacity, load, lat, lng, seen; sets `:offers`, `:orders`
- `riders:geo` GEO index, `riders:seen` sorted set, `q:dispatch` delayed queue

## Trade-offs
- Redis as the only store: atomic Lua and GEO with one service. Durability depends on persistence (AOF); Postgres would be the next step for order history.
- Lua scripts assume a single node, not Redis Cluster.
- A slot is reserved when offered, so capacity can't be exceeded. Unanswered offers hold it for up to 30s.
- Ops delays and latest-order lookup scan all orders: fine for a demo, needs indexes at scale.
- ETA is straight-line distance at 20 km/h plus fixed prep time.
- A rider who goes offline after accepting is not reassigned automatically.
- Batching prefers a rider who already holds a ready order from the same restaurant, even if another rider is slightly closer. Real route-based batching would compare drop-off distances.
- Batching prefers a rider who already holds a ready order from the same restaurant, even if another rider is slightly closer. Real route-based batching would compare drop-off distances.
- Batching prefers a rider who already holds a ready order from the same restaurant, even if another rider is slightly closer. Real route-based batching would compare drop-off distances.
