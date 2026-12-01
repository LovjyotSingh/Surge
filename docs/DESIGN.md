# Surge: design

This is the design for all five phases of Surge. Phases 1, 2, 3 and 5 are **built**; phase 4 (AI) was **dropped** on 2026-12-01 and nothing of it was ever built (section 8 says why). For what actually exists, read [README.md](../README.md) (how to run it, the API, the load-test result, the limits) and [LEARN.md](../LEARN.md) (a walkthrough of the code). Where an early decision here differed from what was built, this document describes what was built.

| Phase | Scope | Status |
|---|---|---|
| 1 | Core booking: holds, checkout, outbox, load test, web app | Built |
| 2 | Microservices platform: auth, catalog, payment, notification, gateway, config, discovery | Built |
| 3 | Observability: metrics, dashboards, logs, traces, alerts | Built |
| 4 | AI: customer assistant, on-call agent, RAG, MCP server | Dropped |
| 5 | Delivery: Kubernetes, Jenkins, AWS guide, demo | Built |

## 1. Summary

Surge is a flash-sale ticket booking platform built as Java microservices, with metrics, logs, traces and alerts that show the sale while it runs.

The hard problem is the moment a big sale opens: thousands of users try to book a few hundred seats in the same second. Surge must sell every seat exactly once, stay responsive, and show what it is doing when something breaks.

## 2. Goals and non-goals

### Goals
- Sell every seat exactly once under heavy contention. The measurable target is a load test of 10,000 concurrent buyers for 500 seats that ends with exactly 500 sold and 0 oversold.
- Show each technology doing a real job, not decoration (see section 13).
- Make each phase work, and be demonstrable, on its own.
- Document the system well enough that a reader can follow every design decision ([LEARN.md](../LEARN.md)).
- Run the whole thing locally at no cost.

### Non-goals
- Real payments (a fake payment service stands in).
- Real email delivery locally (emails go to Mailpit, a local inbox).
- A managed public deployment. [DEPLOY.md](DEPLOY.md) is a runbook for one VM; [AWS.md](AWS.md) is a guide, written and checked but not applied to a real account.
- A virtual waiting room (queue-style admission control). A possible later extension.
- Multi-region, sharding, or a secret manager integration.

## 3. Constraints and decisions

| Decision | Choice | Why |
|---|---|---|
| Where it runs | Locally with Docker Compose, or on a local `kind` cluster (section 11) | The full stack (Kafka, Elasticsearch, the observability stack) is too heavy for free hosting |
| Frontend | One small Vite + React + TypeScript app | Needed to drive and demonstrate the system; kept deliberately small |
| Structure | Maven multi-module monorepo; services added phase by phase | Something runnable after phase 1, nothing rewritten later |

## 4. Technology baseline

- **Java 25 (LTS).** Since JDK 24 (JEP 491), virtual threads are no longer pinned inside `synchronized` blocks.
- **Spring Boot 4.0.9 and Spring Cloud 2025.1.4**, one Boot version across all modules.
- **Build:** Maven Wrapper (`mvnw`), so no global Maven install is needed.
- **Data and infrastructure (Docker images, pinned by digest):** MySQL 8.4, Redis 7.4, Kafka 4.1 (KRaft, single broker), RabbitMQ 4 (management UI), Elasticsearch 9.2 (single node), Mailpit and Adobe S3Mock (development overlay only), nginx 1.30. Observability overlay (phase 3, development and demos only): Prometheus, Alertmanager, Grafana, Logstash, Kibana (the same Elasticsearch node) and Zipkin.
- **Frontend:** Vite, React and TypeScript, tested with Vitest. A dark, minimal UI that works down to 320 px wide.

## 5. Architecture

Built (phases 1 and 2; the same services run on Compose and, in phase 5, on kind):

```
                 nginx (only published port)
                 /        -> web (static React)
                 /api/**  -> gateway
                              |
        gateway: JWT check, rate limits, circuit breakers, identity tokens
                              |   services register with Eureka, read config-server
     +-----------+------------+-------------+--------------------+
 auth-service  catalog-service  booking-service  payment-service  notification-service
     |            |    ^            |   |   |          (fake)            |
   MySQL     Elasticsearch       MySQL Redis |                          |
                  |   Kafka <-- outbox ------+                          |
                  |     |                                               |
                  |     +--> notification-service <-- RabbitMQ `tickets` queue
                  |              (PDF ticket, S3, email, audit log)
                  +-- seats left, sales stats, from orders.v1
```

Phase 3 adds an optional overlay beside this (section 10): every Spring service exports metrics to Prometheus, JSON logs to Logstash then Elasticsearch then Kibana, and traces to Zipkin; Alertmanager emails alerts to Mailpit.

### 5.1 Modules

| Module | Phase | Responsibility | Owns |
|---|---|---|---|
| `common` | 1 | Shared message records, Problem Details helpers, request-ID filter, internal identity tokens and access rules | none |
| `outbox` | 2 | The transactional outbox and its Kafka and RabbitMQ publishers, used by booking and catalog | none (each service owns its `outbox` table) |
| `booking-service` | 1 | Seat map, holds, checkout, orders, idempotency, hold-expiry sweeper, live seat updates (SSE), admin endpoints | MySQL `booking` database, Redis keys `hold:*`, `seat:*`, `sold:*` |
| `tools/loadtest` | 1 | CLI that simulates N concurrent buyers on virtual threads and writes a report | none |
| `tools/smoke` | 2 | End-to-end smoke test through nginx | none |
| `web` | 1 onward | React app: events, search, seat map, hold countdown, checkout, sign-up, Ops page | none |
| `auth-service` | 2 | Sign-up with an emailed 6-digit code, login, BCrypt passwords, issues RS256 JWTs, serves the JWKS | MySQL `auth` database |
| `catalog-service` | 2 | Events and venues, CSV import, Elasticsearch search, consumes `orders.v1` for seats left and daily sales | MySQL `catalog` database, Elasticsearch index `events` |
| `payment-service` | 2 | Fake payment provider with configurable decline rate, error rate and latency | in memory |
| `notification-service` | 2 | Consumes the RabbitMQ `tickets` queue (PDF ticket with QR code, stored in S3, emailed); consumes `orders.v1` into a daily audit log; dead-letter queue with replay | S3 bucket for tickets, `audit/*.jsonl` |
| `gateway` | 2 | Spring Cloud Gateway: routes, JWT validation against the JWKS, Redis rate limiting, circuit-breaker fallbacks, signs identity tokens | its own Redis instance (rate limits, token denylist) |
| `config-server` | 2 | Spring Cloud Config, native backend reading `config-repo/` | none |
| `discovery` | 2 | Eureka server | none |

In phase 1, `booking-service` ran alone: payment was an in-process fake behind a `PaymentGateway` interface and the user was identified by a demo header. In phase 2 the interface gained an HTTP implementation that calls `payment-service`. Only the gateway reads the user's JWT; for each routed request it signs a short-lived identity token for the one target service, and every service verifies that token and trusts nothing else. The security design is in [SECURITY.md](../SECURITY.md).

## 6. Core flow: booking without overselling

Three layers keep a seat from being sold twice: an atomic Redis hold, an optimistic lock on the seat row at checkout, and a unique constraint on `order_item.seat_id`.

### 6.1 Hold seats: `POST /api/bookings/holds`
Request: `{ eventId, seatIds[] }` (at most 8 seats). Response: `{ holdId, eventId, seatIds, expiresAt, quotedTotalInr, lines[{ seatId, priceInr }] }`.

1. Rate limit: a per-user token bucket in Redis, in booking-service, plus the gateway's limits.
2. Price lock: each seat is priced now by a `PricingRule` chain (base tier price, then an early-bird discount, then a surge multiplier when fewer than 20% of seats remain). Prices are `BigDecimal` in INR. These prices are the quote: the amount on the Pay button and exactly what checkout charges, like the price lock real ticketing sites give for the length of a hold.
3. A single Redis Lua script runs atomically:
   - If any seat is already sold (`sold:{eventId}` set) or held (`seat:{eventId}:{seatId}` exists), return the conflicting seat IDs and hold nothing.
   - Otherwise set each `seat:{eventId}:{seatId} = holdId` with a 5-minute TTL, store `hold:{holdId}` (a hash of user, event, seats, locked prices and expiry) with the same TTL, and add the hold to the sorted set `holds:expiry` scored by its expiry in epoch milliseconds.
4. Publish the seat-status change (Redis pub/sub), which is pushed to browsers on the seat map over SSE.
5. MySQL is not touched. This is what absorbs the rush.

A conflict returns `409` with the taken seat IDs.

### 6.2 Checkout: `POST /api/bookings/orders`
Request: `{ holdId }` with an `Idempotency-Key` header. Response: the order.

1. Idempotency: if the key was seen for this user, return the stored result (Redis: `IN_PROGRESS` while the request runs, then the order ID for 24 hours). A key whose stored order no longer exists (an admin reset deleted it) is taken over atomically and the request runs as new.
2. Verify the hold exists, belongs to the user and has not expired.
3. Take the price locked on the hold. Checkout does not re-price: the charge equals the quote the user saw, even if the early-bird period ended or a surge started since.
4. Charge through `PaymentGateway`, which calls `payment-service` behind a Resilience4j circuit breaker and timeout. A payment failure returns `402` and keeps the hold, so the user can retry until it expires. Payment happens outside the database transaction.
5. One MySQL transaction:
   - Mark each seat sold with an optimistic update (JPA `@Version`: `UPDATE seat SET status='SOLD', version=version+1 WHERE id=? AND status='AVAILABLE' AND version=?`). If any row is not updated, roll back, refund, release the hold without marking the seats sold in Redis, and return `409`. This is the second safety net if Redis ever lost data.
   - Insert `orders` and `order_item` rows. `order_item.seat_id` is unique, which is the third layer.
   - Insert `outbox` rows: `OrderConfirmed` (for Kafka `orders.v1`) and `TicketRequested` (for the RabbitMQ `tickets` queue).
6. After commit, a Lua script moves the seats into `sold:{eventId}`, deletes the hold keys, and publishes the seat status over SSE.

### 6.3 Outbox relay
A scheduled task polls `outbox` rows with `published_at IS NULL` in batches, locking them with `FOR UPDATE SKIP LOCKED`, publishes to Kafka or RabbitMQ, then marks them published. This avoids the dual-write problem (the database commit succeeds but the broker publish fails). Delivery is at least once, so consumers handle duplicates (section 9).

### 6.4 Hold expiry
Redis TTLs free the seats automatically. A scheduled sweeper reads `holds:expiry` entries whose score is at or before now, removes them, publishes "seat available again" over SSE, and records a `holds_expired_total` metric. Times use `Instant` and `Duration`; event times are stored in UTC with the venue's `ZoneId` and shown in the venue's local time.

### 6.5 Load test: `tools/loadtest`
The load tester runs through nginx and the gateway like browser traffic; see the README for the command and the overlay it needs.

- One virtual thread per simulated buyer, all released together by a `CountDownLatch` at "sale open".
- Each buyer picks a random seat (with deliberate contention on the best rows), holds, then checks out.
- Output: a JSON and Markdown report in `reports/` with request counts, 409s, p50/p95/p99 latency, the sold count, the **oversold count (must be 0)**, and a seat-by-seat consistency check from MySQL via an admin endpoint (a seat is SOLD exactly when it has an order line). It also checks that the number of successful checkouts equals the seats sold. Any failed check exits with code 1.
- Each run uses fresh idempotency keys, so runs can follow each other without clean-up.
- The Ops page in the web app shows the latest report.

## 7. Data model

MySQL with Flyway migrations, one database per service.

**booking:** `event_ref` (id, sale opening time, zone ID, status; created in phase 2 by consuming `EventScheduled` from the Kafka topic `catalog.v1`, which also generates the `seat` rows), `seat` (id, event, section, row, number, tier, status AVAILABLE or SOLD, version), `orders` (id, user, event, status, total in INR, idempotency key, created at), `order_item` (order, seat with a unique constraint, price in INR), `outbox` (id, aggregate, type, destination, JSON payload, created at, published at).

**auth:** `users` (id, email unique, password hash, display name, role, verification state, created at).

**catalog:** `venue` (id, name, city, zone ID, coordinates), `event` (id, venue, title, artist, category, start time, sale opening time, description, minimum and maximum price, image URL), `sales_daily` (event, date, tickets sold, revenue in INR).

Seed data: venues in different time zones, events from a CSV (also used to demo the CSV import), and one flash-sale event with 500 seats.

## 8. AI (phase 4, dropped)

Phase 4 was dropped on 2026-12-01. Nothing of it was built: there is no `ai-service`, no `mcp-server`, no LLM call, no embedding and no runbook index anywhere in the repository. Three reasons:

- **Spring AI needs a newer Spring Boot than Surge's 4.0.9.** Spring AI 2.0.x needs Boot 4.1, and 2.1.0 needs Boot 4.2 with Spring Cloud 2026.0.0, so Spring Cloud would have to move too. Boot 4.2 also changes the OpenTelemetry-to-Zipkin path that phase 3 uses (section 10), so the upgrade would mean redoing the tracing.
- **Free models are fragile.** The plan ran on OpenRouter's free list, which changes without notice and caps requests per day. A feature that works on the day of the demo and not on the next is a poor thing to show.
- **The time goes to delivery.** Phase 5 (Kubernetes, Jenkins, the AWS guide, the demo) is what makes the platform runnable by someone else, so it came first and phase 4 was not picked up again.

What would have plugged in where, if it is ever built:

- **Alerts.** Alertmanager already receives every alert and today emails Mailpit. A webhook receiver in a new `ai-service` would take the same alerts and write an incident report. **Alertmanager stays the endpoint:** nothing in the built system waits for an AI.
- **Evidence.** Every log line, span and error body carries `requestId` and `traceId` (section 10). Prometheus, Zipkin and the log index have HTTP APIs that a read-only MCP server could expose as tools.
- **Search.** Elasticsearch already runs for event search and for logs, and could hold a vector index of runbooks.
- **The web app.** An assistant would call the existing search and seat-map endpoints, and only a user's click would place a hold.

## 9. Error handling and resilience

Built:
- Every service returns Problem Details JSON (RFC 9457) with `type`, `title`, `status`, `detail` and `requestId`.
- A request ID (`X-Request-Id`) is propagated through nginx and the gateway to the services. Phase 3 links it to the trace: the request ID is a tag on the first span (`request.id`) and a field of every shipped log line, next to `traceId` (section 10).
- Validation: Jakarta Bean Validation on request records, returning `400` with field errors.
- Common statuses: `401` bad or missing token, `403` wrong role or unverified email, `404`, `409` seat conflict, `402` payment failed, `429` rate limited (with `Retry-After`), `503` when a circuit is open or a dependency is busy (the body explains which). The README lists them all.
- The gateway wraps each route in a circuit breaker with a fallback; booking calls payment through its own breaker and timeout. Timeouts nest (nginx, then gateway, then breaker, then the stores), so a stuck dependency becomes a fast, retryable `503`.
- RabbitMQ `tickets` queue: a failing ticket message is retried with exponential backoff and then dead-lettered through a dead-letter exchange to `tickets.dlq`. An admin endpoint lists and replays dead-lettered messages. The attempt count and backoff are set in `notification-service`'s `application.yml`.
- Kafka consumers are idempotent: they record processed message IDs and skip duplicates. Messages that keep failing go to a dead-letter topic (for example `orders.v1.audit.DLT`, one per consumer).
- The outbox relay retries failed publishes on the next poll.

Built in phase 3: the `outbox_backlog` gauge and its alert.

## 10. Observability (phase 3, built)

Phase 3 is an optional overlay, `compose.observability.yaml`, used on top of `compose.dev.yaml` (profile `observability`). It is for development and demos and is never part of `compose.prod.yaml`. Nothing in the product depends on it: without it the services send their metrics nowhere, ship no logs and export no spans, and a service whose Zipkin or Logstash is down drops spans and log lines and keeps serving. Its UIs are published on `127.0.0.1` only: Grafana 3000, Prometheus 9091, Zipkin 9411, Kibana 5601 and Alertmanager 9093, with Mailpit (8025) receiving the alert emails. It stays Compose-only: on kind, tracing export and log shipping are off (their endpoints blank, section 11).

- **Metrics:** Micrometer to Prometheus, which scrapes the six Spring services (gateway, auth, booking, catalog, payment, notification) every 5 seconds over the internal `app` network. `/actuator/prometheus` answers only to one HTTP Basic scrape user with the `metrics_password` secret; its authority, `metrics:scrape`, cannot be minted by any token. config-server and discovery are infrastructure, serve health only and are not scraped. Custom metrics: `holds_placed_total`, `holds_conflict_total{reason}`, `holds_expired_total`, `orders_confirmed_total`, `seats_oversold` (a gauge that must stay 0, refreshed every 30 s), `outbox_backlog`, `checkout_latency{outcome}` (a histogram) and `payments_total{result}`. Built in: JVM, virtual-thread pinning, HTTP, the Hikari pool, Resilience4j and the Kafka consumer. One meter filter in `common` gives `http.server.requests` eight SLO buckets (50 ms, 100 ms, 250 ms, 500 ms, 1 s, 2 s, 5 s, 10 s) so dashboards can estimate a p95.
- **Dashboards (Grafana, provisioned read-only from JSON in the repository, checked in CI):** Sale overview, Service health and Resilience.
- **Logs:** each service sends JSON lines (a Logback appender that never blocks and drops events when its buffer is full) to Logstash, which writes them to the existing Elasticsearch node as `logs-surge-YYYY.MM.dd`, kept 7 days, append-only. Only `traceId`, `spanId` and `requestId` are shipped from the logging context, next to `service`. Kibana has a data view and saved searches by trace ID and request ID and for errors by service.
- **Traces:** Micrometer Tracing (OpenTelemetry bridge, W3C `traceparent`) to Zipkin, which keeps the newest 150,000 spans in memory. One trace follows a request across gateway, booking and payment and across the outbox, Kafka and RabbitMQ hops. nginx drops a client's own trace headers, so every trace starts at the gateway. Sampling is 1.0 in the overlay and is set with `SURGE_TRACING_SAMPLING`; use 0.1 for load runs.
- **Alerts (Prometheus rules to Alertmanager to email in Mailpit):** checkout p95 above 1 s for 1 minute, payment circuit open, error rate above 5% for 2 minutes, outbox backlog above 500 for 1 minute, any oversold seat. The rules have unit tests (`promtool`) in CI. The receiver is Alertmanager's email to Mailpit; no AI receiver was built (section 8).

Where the build differs from the first design of this section:
- The counter is `holds_placed_total`, not `holds_created_total`: Prometheus's client library drops a `_created` suffix (OpenMetrics reserves it for creation timestamps), so the first name was exported as `holds_total`.
- The oversell meter is `seats_oversold`, a gauge, not the counter `seats_oversold_total`.
- Alerts go to Alertmanager and then to Mailpit by email. Alertmanager stays the endpoint: phase 4 was dropped (section 8).
- Request-ID and trace-ID linking is by the `request.id` span tag and the shipped `requestId` and `traceId` fields.
- Known upgrade item: Boot 4.2 changes the OpenTelemetry-to-Zipkin path; at that upgrade the exporter path is redone (OTLP with a collector, or Brave).

## 11. Delivery (phase 5, built)

Before phase 5 there was one parameterised service image, hardened Compose files for local, load-test and production use, and GitHub Actions CI (tests, image builds with Trivy, CodeQL, dependency scanning); see the README and [DEPLOY.md](DEPLOY.md). Phase 5 adds the same platform on a local `kind` cluster, a Jenkins pipeline, an AWS guide and a demo script. These decisions shaped it:

| | Decision | Why |
|---|---|---|
| D1 | **Everything runs inside the cluster.** Kafka, RabbitMQ and Elasticsearch move from Compose into single-replica StatefulSets. The observability overlay stays Compose-only: on kind, tracing export and log shipping are off. | Reaching Compose's internal networks from kind would mean joining containers across Docker networks and hand-kept endpoint IPs. One self-contained cluster is simpler. |
| D2 | **No Eureka on Kubernetes.** A `kubernetes` Spring profile turns the Eureka client off, and Spring Cloud's simple discovery client maps each service name to its Kubernetes Service. `discovery` is not deployed. `config-server` is kept. | A Kubernetes Service already is a stable name for a set of pods. |
| D3 | **No Ingress controller.** The web pod already is the nginx edge proxy, so web gets a NodePort (30080), which kind maps to `127.0.0.1:8090`. | ingress-nginx is archived (checked 2026-12-01). 8090, not 8080, so the cluster never collides with a running Compose stack. |
| D4 | **Secrets are created by script, never rendered.** `scripts/k8s/up.sh` turns `docker/secrets/` into one Secret per workload, mounted at `/run/secrets/env` exactly as Compose mounts them. | Secrets never pass through `kubectl kustomize` output, so CI can render and validate the manifests without them. |
| D5 | **Config files come from their one source.** ConfigMaps are Kustomize `configMapGenerator` entries pointing at the existing files under `docker/` and `config-repo/`. Rendering uses `--load-restrictor=LoadRestrictionsNone`. | No copies to drift apart. |
| D6 | **Pod security "restricted" is enforced** on the namespace `surge`. | It allows no unsafe sysctls, so the deep accept queue (`net.core.somaxconn`) that the 10,000-buyer test needs stays a Compose-only setting. The load test is not a kind workload. |
| D7 | **Two cluster names.** `surge` is the developer's cluster (host port 8090). `surge-ci` is the Jenkins pipeline's throwaway cluster (no host port), created in its deploy stage and deleted at the end of every run. | The Docker VM has about 11.5 GiB, so the backend tests (Testcontainers) and a running cluster must not overlap. |
| D8 | **The booking autoscaler** scales booking-service from 1 to 3 replicas at 70 % CPU. | Only booking scales: payment and auth keep in-memory state (LEARN 7.11) and stay at one replica. |

- **Docker:** the observability overlay is unchanged (phase 3, about 10.2 GiB with the whole stack running). Only one of the Compose stack, the `surge` cluster and the `surge-ci` cluster fits in the Docker VM at a time, and the scripts refuse to start a second one.
- **Kubernetes:** Kustomize manifests in `k8s/` (a base, a `kind` overlay, the metrics-server addon and the smoke Job) and the scripts in `scripts/k8s/`. Deployments for the eight workloads, StatefulSets for the six stores, readiness and liveness probes on Spring Boot's actuator health groups with a startup probe, `readOnlyRootFilesystem` and the restricted security context on every pod, and 20 NetworkPolicies (default deny, then one rule per path that is needed). Images are built on the host, loaded with `kind load` and never pulled (`imagePullPolicy: Never`). The end-to-end smoke test runs in the cluster as a Job.
- **CI:** a `kubernetes` job in GitHub Actions renders every kustomization and checks it with kubeconform, and the Trivy misconfiguration scan now gates the build, on the repository and on the rendered overlay. A `Jenkinsfile` runs in a local Jenkins container and mirrors CI's backend, web, image and scan stages, then deploys to `surge-ci` and runs the smoke Job there. Jenkins controls the host's Docker daemon through its socket, which is root on the host (SECURITY.md).
- **AWS (documented, not applied):** [AWS.md](AWS.md) is a guide for one EC2 instance with a slim Compose file (`compose.aws.yaml`), an S3 bucket for tickets through the same AWS SDK code (the endpoint is blank and `S3_CREDENTIALS=instance-role` replaces the keys with the instance role), Amazon SES for mail, IMDSv2 and a least-privilege role policy.
- **Demo:** [DEMO.md](DEMO.md) is a script for a 4 to 6 minute recording: the sale opens, the load test with Grafana, payment chaos and its alert email, one request from Kibana to Zipkin, the same platform on kind, and the Jenkins build's Pipeline Overview (the graph of the stages with each stage's duration).

## 12. Phases and "done when"

Each phase ends with CI green, the README updated, the LEARN.md sections for that phase written, and everything committed.

1. **Core booking (built).** `common`, `booking-service`, `tools/loadtest`, `web`.
   *Done when:* the stack starts with Docker Compose; the concurrency integration test passes (2,000 concurrent buyers on 100 seats sell exactly 100); the load test of 10,000 buyers and 500 seats reports 500 sold and 0 oversold.
2. **Microservices platform (built).** auth, catalog, payment, notification, gateway, config-server, discovery; Kafka, RabbitMQ, Elasticsearch, Mailpit, S3.
   *Done when:* login, search (typo-tolerant, filters, location), hold and checkout work through the gateway with a JWT; a ticket PDF with a QR code lands in the S3 store and an email in Mailpit; Kafka updates search availability and the audit file; payment chaos opens the circuit breaker; hammering an endpoint returns `429`.
3. **Observability (built).** Prometheus, Alertmanager, Grafana, Logstash, Kibana, Zipkin, as the optional overlay `compose.observability.yaml`.
   *Done when:* the load test is visible live in Grafana; any request can be followed by trace ID through Kibana and Zipkin; a chaos scenario fires an alert.
   *Shown live (2026-11-30):* the 10,000-buyer test sold 500, oversold 0, with 0 errors, while the Sale overview showed holds per second rising to 26.3, orders per second to 25.6 and `seats_oversold` at 0. A request id from nginx's log found its log lines in Kibana, whose trace ID opened one Zipkin trace (gateway, booking, payment with its retry, the outbox relay, Kafka, RabbitMQ and their consumers). Payment chaos opened the circuit breaker, and the `PaymentCircuitOpen` alert reached Mailpit as an email within about 10 seconds, followed by the `RESOLVED` email after recovery. The smoke test passed 10 of 10 with and without the overlay.
4. **AI (dropped on 2026-12-01).** Nothing was built; section 8 says why.
5. **Delivery (built).** kind manifests and scripts, network policies, CI gates, a Jenkinsfile, the AWS guide and the demo script.
   *Done when:* the booking stack runs on kind; the Jenkins pipeline runs green in a local Jenkins container; the AWS guide is written and checked against AWS's own pages; the demo script is [DEMO.md](DEMO.md); the recording is made from it by the author.
   *Shown live (2026-12-01):* from nothing (`down.sh`, then `up.sh` in 66 s and `deploy.sh` in 374 s) to every Deployment available took 440 s, and the smoke Job passed 10 of 10; it also passed 10 of 10 with booking-service held at 2 replicas. A deleted `mysql-0` was Ready again after 35 to 36 s, and after restarting the node container every pod was Ready after 66 s and the smoke test passed at 97 s. The network-policy check passed all 63 probes, and the whole cluster used 6.37 GiB of the Docker VM's 11.54 GiB. The Jenkins pipeline (build #10, on the final code) ended green in 15 min 31 s on a warm cache (27 min 14 s on an earlier, colder run): 1,071 backend tests and 162 web tests with 0 failures, 11 images built and scanned clean, the manifests validated, a throwaway `surge-ci` cluster deployed, the smoke test 10 of 10, and the cluster removed afterwards. The AWS guide was not applied; the platform measured 5,631 MiB after a smoke run, which is why it picks `m7i-flex.large` (8 GiB).

## 13. Technology map

| Technology | Where in Surge | Status |
|---|---|---|
| Core Java, OOP | Domain model (`Seat`, `Hold`, `Order`), the `PaymentGateway` interface with fake and HTTP implementations, a `PricingRule` strategy chain, sealed result types | Built |
| Collections, streams, functional style | Tier prices, the load tester's concurrent maps, report percentiles, sales aggregation, pricing rule composition | Built |
| Multithreading, virtual threads | Outbox relay and expiry sweeper, the load tester's start gate and one thread per buyer, virtual threads enabled in the MVC services | Built |
| Date-Time API | `Instant`, `ZoneId` and `Duration` for events across time zones, hold TTL, report timestamps | Built |
| Files | CSV event import, the daily `.jsonl` audit log, load-test reports, PDF generation | Built |
| Spring Boot, REST | All services | Built |
| MySQL, Hibernate, Flyway | JPA entities, `@Version` optimistic locking, `SKIP LOCKED` outbox query | Built |
| JWT | auth-service issues RS256 tokens; the gateway validates them against the JWKS | Built |
| Redis | Atomic holds (Lua), sold-seat sets, expiry sorted set, pub/sub for SSE, idempotency keys, rate limiting, token denylist | Built |
| Elasticsearch | Event search (fuzzy, filters, geo distance) | Built |
| Elasticsearch (logs) | `logs-surge-*`, written by Logstash, searched in Kibana (observability overlay) | Built |
| RabbitMQ | The `tickets` work queue with retries and a DLQ | Built |
| Kafka | `orders.v1` (consumed by catalog and by notification's audit log) and `catalog.v1` (catalog to booking seat inventory), with dead-letter topics | Built |
| S3 | AWS SDK v2 against an S3-compatible store locally | Built |
| Docker | Dockerfile and Compose files | Built |
| Microservices, API gateway, config server, Eureka, nginx | gateway, config-server, discovery, nginx | Built |
| Circuit breaker, rate limiting | Resilience4j on payment calls and gateway routes; Redis token buckets at the gateway and on holds | Built |
| Prometheus, Alertmanager, Grafana, Micrometer, Logstash, Kibana, Micrometer Tracing and Zipkin | Section 10 | Built (observability overlay) |
| Kubernetes (kind), Kustomize, probes, HPA, NetworkPolicies, Pod Security | Section 11 | Built |
| Jenkins (declarative pipeline, Configuration as Code) | Section 11 | Built |
| AWS EC2, S3, IAM, SES | [AWS.md](AWS.md) | Built (a guide, not applied) |

## 14. Testing

Built:
- **Unit:** JUnit 5, AssertJ and Mockito for pricing, hold validation, outbox relay logic and report math.
- **Integration:** Testcontainers (MySQL, Redis, Kafka, RabbitMQ, Elasticsearch, S3Mock, Mailpit) per service.
- **Concurrency:** 2,000 concurrent hold and checkout attempts on 100 seats produce exactly 100 orders and no duplicate seat (runs in CI).
- **Contract-ish:** shared message records in `common`, with JSON round-trip tests so producers and consumers agree.
- **Frontend:** Vitest and Testing Library for the seat map, countdown and checkout states.
- **End to end:** the smoke test in `tools/smoke`.
- **Observability:** unit tests for the alert rules (`promtool test rules`), the scrape user, the metric names the real scrape exports, log shipping, trace filtering and trace continuity across the outbox, and a checker for the Grafana dashboards, all in CI.
- **Delivery:** `scripts/k8s/validate.sh` renders and checks every kustomization with kubeconform (in CI), `scripts/k8s/check-network-policies.sh` proves the policies from inside the cluster (63 probes), `scripts/k8s/smoke.sh` runs the smoke test as a Job on kind, and the Jenkins pipeline runs the lot.

## 15. Risks

| Risk | Mitigation |
|---|---|
| Scope is large | Strict phases; each is independently shippable; documentation is written per phase |
| Memory use of the full stack on one machine | Compose profiles; Elasticsearch heap capped; run only the profiles needed; one of Compose, `surge` and `surge-ci` at a time, and the scripts refuse a second |
| Jenkins controls the host's Docker daemon through its socket (root on the host) | Bound to `127.0.0.1`, no anonymous access, hardened container, for a machine you own and code you trust (SECURITY.md) |
| The AWS guide has never been applied to a real account | It says so at the top, every AWS fact has a link and a date, and the first real run is the test |
