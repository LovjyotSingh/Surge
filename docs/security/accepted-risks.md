# Accepted risks

Two kinds: [design and operational risks](#design-and-operational-risks), which come from how Surge is built and are
accepted for a demo that runs on one VM, and [dependency risks](#accepted-dependency-risks). Each design risk says what
it is, why it is accepted, what limits it today, and what would fix it. [SECURITY.md](../../SECURITY.md) has a
one-line summary of each.

## Design and operational risks

### N2 (Medium): one Eureka credential for every service, and any client may register under any name

**Risk.** All Spring services (and discovery itself) share one Eureka user. Eureka does not restrict what an
authenticated client may register, so a client with that credential can register an instance under any application
name (for example `PAYMENT-SERVICE`) and receive the traffic the gateway or booking sends there, including the
signed internal identity tokens in it (valid 60 s, addressed to that one service).

**Why it is accepted.** Exploiting it needs the Eureka password, which only the Spring containers mount, so it
needs a compromised container that is already on the internal network. That is a stronger position than the
threat model's starting point (an attacker who can reach nginx), and each service still verifies tokens against its own
audience and allow-listed issuers, so a rogue instance cannot mint a token for another service.

**Mitigation today.** The credential is a generated secret file, never an environment variable. Discovery is on an
internal network no published port reaches. Internal tokens are addressed to one service and live 60 s. The
gateway signs the identity token per request and addresses it to one service, so a rogue instance sees only the
requests routed to it.

**What would fix it.** On a single VM: drop Eureka lookups for static Docker DNS URIs (`http://payment-service:8082`),
since Compose already gives every service a stable name. Or one Eureka user per service, with registration limited to
that service's own application name (a small filter in front of `/eureka/apps/*`). On Kubernetes (the kind setup of phase 5)
service DNS replaces Eureka altogether: the `kubernetes` profile turns Eureka off.

### N5 (Low): search, list and detail share catalog's 300-call bulkhead

**Risk.** The gateway caps concurrent calls to catalog-service with one bulkhead of 300
(`surge.gateway.bulkhead.catalog`, `BulkheadConfig`). Search, event list and event detail all draw from it, so a
flood of slow searches can use it up and make the cheap detail calls answer 503 `service-busy` too.

**Why it is accepted.** The gateway's per-IP limits and nginx's request limits already apply first, so one client
cannot fill 300 slots; many clients at once is a volumetric attack, which is out of scope. The impact is a degraded
catalog for the length of the flood. Booking and checkout do not use catalog, so buying seats keeps working.

**Mitigation today.** nginx and gateway rate limits per client, and a bulkhead that refuses at once (503 with
`Retry-After: 1`) instead of queueing.

**What would fix it.** A separate route and bulkhead for search (a small one) and for detail and list (a larger one), so
the expensive path cannot starve the cheap ones.

### TLS private key readable by group 101

**Risk.** In the production overlay nginx runs as uid/gid 101 and cannot read a root-only key, so the deploy hook
and `docker/gen-selfsigned-cert.sh` install the key as mode 640, owner root, group 101 (see [DEPLOY.md](../DEPLOY.md)).
On the host, gid 101 is whichever group has that number: on some distributions a system group, which would be able to
read the key. Where the local script cannot `chgrp` (a non-Linux host) the throwaway key is mode 644.

**Why it is accepted.** The server is a single-purpose VM with no other users, and a process in a system group
that could read the key would already be code running on the host. The local self-signed key protects nothing.

**Mitigation today.** The directory is mode 750 (or 755 only for the local throwaway key), the certificate is public
anyway, and the deploy hook sets the group explicitly each renewal. Certificates are outside the checkout and out of
git and the build context (`docker/tls/` is in `.gitignore` and `.dockerignore`).

**What would fix it.** Check `getent group 101` on the VM and, if it is taken, create a dedicated group with an
unused gid and set `user: "101:<that gid>"` for nginx; or serve the key to nginx as a Docker secret instead of a
bind mount.

### 60-second replay window for internal identity tokens

**Risk.** A captured `X-Surge-Identity` token can be replayed until it expires (60 s).

**Why it is accepted.** Capturing one needs access to the internal network or to a service's memory, and the token
only works against the single service it is addressed to (`aud`), as the user it names. Tracking used `jti`s
would need a shared store on the hot path of every request.

**Mitigation today.** Short lifetime, one audience, one issuer per key (`kid` must equal `iss`), idempotency keys on
every state-changing call, orders checked against their owner.

**What would fix it.** A per-service replay cache of recent `jti`s (a small in-memory set is enough per instance),
or mutual TLS between services.

### Single-instance in-memory stores

**Risk.** The login throttle (auth-service) and payment-service's store live in memory. They are correct only with
one instance each: a second auth instance would give each account twice the attempts, and a restart clears the
counters and payment records.

**Why it is accepted.** Surge runs on one VM, one instance per service. Scaling out is not a goal of the demo.

**Mitigation today.** Compose runs one instance of each; the per-IP limits in the gateway use Redis and are
shared. The gateway's per-IP limit and nginx's limits stay in force across an auth restart. Verification and
per-address email budgets are in MySQL, not in memory.

**What would fix it.** Keep the throttle and the payment store in Redis or MySQL before running a second instance.

### SEC-22: the access token is kept in sessionStorage

**Risk.** The web app keeps the JWT in `sessionStorage`, so script running in the page could read it.

**Why it is accepted.** There is no script to run: the Content-Security-Policy allows no inline script or style
and only same-origin scripts, and the image build fails if Vite ever emits an inline one. The token lives 30 minutes
and is revoked by logout (Redis denylist). A cookie would need CSRF protection and a different CORS story for the
SSE seat stream.

**Mitigation today.** The strict CSP and the other headers in `web/nginx/security-headers.conf`, short token
lifetime, denylist on logout, no user content rendered as HTML (React escapes it; the display name is limited to plain
words).

**What would fix it.** An `HttpOnly; Secure; SameSite=Strict` cookie set by the gateway, plus a CSRF token on
state-changing calls.

### SEC-23: signup answers 409 for a taken email

**Risk.** `POST /api/auth/signup` answers 409 `email-taken` for an address that has a verified account, an
unverified one younger than 24 hours, or is the admin's. Anyone can therefore test whether an address is registered.

**Why it is accepted.** A generic answer ("check your email") would need the account to be created or not
behind the scenes and an email to be sent either way, which for a ticket shop with an immediate session is a worse
experience. Sign-in already gives one answer for unknown emails and wrong passwords, so the login form leaks nothing.

**Mitigation today.** The signup route is rate limited per IP at the gateway and nginx, and the 409 sends no email.
Signing up for an address you do not own never lets you into the real owner's account: the new account must verify the
address with a code that only the owner receives. Verification emails to one address are capped at 10 per 24 hours.

**What would fix it.** Answer 202 to every valid signup and email the address either "here is your code" or "someone
tried to sign up with your address"; sign in only after the code is entered.

### Late seat broadcasts

**Risk.** Seat updates travel over Redis pub/sub to the SSE stream with no ordering guarantee between publishers, so
an `AVAILABLE` or `HELD` update can arrive after `SOLD`. The seat then looks free in that browser.

**Why it is accepted.** It is cosmetic. Booking decides, in MySQL and Redis, whether a seat can be held: clicking
the stale seat gets 409 `seat-taken`, and the web app reloads the seat map. Nobody can buy a seat twice.

**Mitigation today.** Booking is the only authority on a seat's state; the 409 and the reload correct the view.

**What would fix it.** A per-event sequence number on each broadcast, so the browser ignores an update older than
the one it has already applied.

### Observability overlay (development and demo only)

These come from `compose.observability.yaml`, the optional phase 3 overlay. It is a development and demo overlay like
`compose.dev.yaml`: it is never part of `compose.prod.yaml`, its UIs are published on `127.0.0.1` only, and without it
none of the following exists. DEPLOY.md says not to use it on a server.

#### One flat `obs` network, and Alertmanager's unauthenticated silences API

**Risk.** Every Spring service (gateway, auth, booking, catalog, payment, notification), Prometheus, Alertmanager,
Zipkin, Logstash and the other observability containers share one internal network, `obs`, so each member can reach
the others' ports. Alertmanager has no authentication, so any member of `obs`, the edge-facing gateway included, can
call its API, create a silence and silence `SeatsOversold` (or any other alert) while a seat is being oversold. In the same way any
member can post fake spans to Zipkin. Prometheus, Alertmanager and Zipkin also have no sign-in for someone who reaches
their published ports, which are bound to `127.0.0.1`.

**Why it is accepted.** The overlay is for development and demos on one machine. Exploiting this needs a compromised
container that is already on the network, which is a stronger position than the threat model's starting point (an
attacker who can reach nginx), and the worst result is a missed alert or a forged trace, not a change to the sale: the
product does not depend on the overlay, and the oversell guarantee is the database's unique constraint.

**Mitigation today.** `obs` is an internal network (no route out). The overlay is never in `compose.prod.yaml`. Every
published port is on `127.0.0.1`, and CI fails if the overlay publishes any port elsewhere. The containers are
hardened like the rest of the platform.

**What would fix it.** One network per direction (services to Zipkin and Logstash only; Prometheus to the services;
nothing but Prometheus to Alertmanager), and a sign-in in front of Alertmanager's API (its web configuration with HTTP
Basic, or a reverse proxy) before the overlay is ever used on a server.

#### Logstash's TCP input has no authentication

**Risk.** Logstash accepts JSON lines on TCP port 5000 from any sender on the `obs` network, with no TLS and no
credentials. A compromised container could write forged log lines (a fake `ADMIN_ACTION`, say) into `logs-surge-*`.

**Why it is accepted.** Same position as above: it needs a container already on the internal network, and the logs are
operational evidence for a demo, not an audit trail (the audit log is a file in notification-service).

**Mitigation today.** The input is reachable only inside `obs`. Each line is limited to 1 MiB. Logstash's own API listens
on `127.0.0.1` inside its container. Its Elasticsearch user can only add documents, never change or delete one, so a
forged line cannot erase a real one.

**What would fix it.** TLS with client certificates on the input (or shipping through a beats-style authenticated
channel), and a network that only the services can reach.

#### `kibana_reader` carries the `kibana_admin` role

**Risk.** The account you sign in to Kibana with, `kibana_reader`, has the built-in `kibana_admin` role, which grants
every Kibana feature (saved objects, data views, settings), not just Discover. Its Elasticsearch role, `logs_reader`,
still limits what data it can read to searching `logs-surge-*`.

**Why it is accepted.** It is the single demo account for a local overlay, signed in on `127.0.0.1`. A narrower Kibana
role has to be written feature by feature and changes between Kibana versions.

**Mitigation today.** The Elasticsearch side is least-privilege: the account cannot read catalog's index, write any
index or change the cluster. The saved searches are reset whenever `kibana-init` starts, so an edit to them does not
persist.

**What would fix it.** A custom Kibana role granting only Discover and read access to the data view.

#### Static scrape targets assume one replica per service

**Risk.** Prometheus scrapes six fixed addresses (`auth-service:8082`, `booking-service:8081`, ...). A second instance
of a service would not be scraped, and dashboards would show only the first.

**Why it is accepted.** Surge runs one instance of each service (see the single-instance risk above), so this is
consistent with how it is deployed.

**What would fix it.** Service discovery for Prometheus (the Eureka or DNS service-discovery configuration, or
Kubernetes's, in phase 5), and instance labels in the dashboards that already group by `service`.

#### Client trace headers: dropped at nginx, not at the gateway

**Risk.** nginx blanks `traceparent`, `tracestate` and `baggage` from clients, so a client of the public API cannot
force sampling, choose a trace id or plant baggage. The gateway itself still honours an incoming `traceparent`, so a
caller that reaches the gateway without nginx can continue (or force sampling of) a trace. In the development overlay
the gateway has a debug port for exactly that.

**Why it is accepted.** The only published port in the base platform is nginx's, and the debug ports exist only in
`compose.dev.yaml`, bound to `127.0.0.1`. A trace id has no authority: it grants nothing.

**What would fix it.** A gateway filter that starts a new trace for every request that did not come from a trusted
proxy address, as the gateway already does for `X-Forwarded-For`.

#### Logs are append-only, not tamper-evident, and short-lived

**Risk.** The log index is append-only for its writer, but an Elasticsearch administrator could still change or delete
documents, and nothing signs or chains them. An index lifecycle policy deletes each daily index 7 days after creation,
so evidence of an incident older than a week is gone (traces are gone sooner: Zipkin keeps the newest 150,000 spans in
memory and loses them on restart).

**Why it is accepted.** The logs are for diagnosing a demo, and 7 days keeps the disk that catalog's index shares from
filling. The one record that must last, the audit of `orders.v1`, is a separate daily file.

**What would fix it.** Ship the logs to storage with write-once retention, and raise or remove the retention for the
indexes that matter.

### Jenkins controls the host's Docker (phase 5)

**Risk.** The local Jenkins (`compose.jenkins.yaml`) mounts the Docker socket, which is root on the host: anything that
can run a build or a script in it can start a container with the host's file system mounted. Its Docker build agents
(the Backend and Web stages) are started with the controller's volumes, so they also see the socket, the read-only
secrets and `.env` mounts, and `/repo`, the whole checkout including `docker/secrets/`. The pipeline sets the two
variables that point at the secrets (`SURGE_SECRETS_DIR`, `SURGE_ENV_FILE`) only in the deploy stage, but the files are
reachable from a stage that runs code you did not write.

**Why it is accepted.** The pipeline cannot build images, run Testcontainers or create a kind cluster without the
socket, and the docker-workflow plugin's `--volumes-from` cannot be scoped. It is a local tool for one developer.

**What limits it.** Published on `127.0.0.1:8091` only, anonymous users read nothing, one `admin` user with a generated
secret file, the agent port off, all capabilities dropped, `no-new-privileges`, a read-only root file system, memory and
pid limits, and only committed code runs. Use it only on a machine you own, for code you trust.

**What would fix it.** A dedicated build host or rootless Docker for the pipeline, so the socket is not the owner's.

### kind: network policy limits and per-replica state (phase 5)

**Risk.** (1) kindnet enforces the NetworkPolicies but learns a new pod's address about a second after the pod starts,
and lets its traffic through until then. (2) The external egress rule for auth-service and notification-service
excludes only the pod and service ranges, so those two pods can reach the kind node's Docker network (the API server on
6443, with no service-account token mounted to use it). (3) Payment's circuit breaker is per booking-service replica, so
autoscaled replicas do not share its state (LEARN 7.14).

**Why it is accepted.** kind is a local learning cluster, the first second of a pod is not a window an outside attacker
controls, the egress rule mirrors Compose's `egress` network, and the smoke test pins one replica to make the breaker
test deterministic.

**What would fix it.** A cluster with a CNI that blocks from the first packet, a node range excluded from the egress
rule, and a breaker state shared between replicas.

## Accepted dependency risks

There are currently no accepted dependency risks. `osv-scanner.toml` has no `[[IgnoredVulns]]` entries.

## Resolved in S9b

The HIGH advisories found by the S9 local OSV scan (2026-11-15) were fixed by overriding versions in the root
`pom.xml`, and their ignore entries were removed from `osv-scanner.toml`:

| Package | Was | Now | Advisories fixed | Mechanism |
|---|---|---|---|---|
| `com.rabbitmq:amqp-client` | 5.27.1 | 5.37.1 | GHSA-68mj-5wr7-6fgg, GHSA-93j5-89vc-pph4, GHSA-jh4v-gfqj-7rhx, GHSA-6g32-pxv4-2wfj | Boot property `rabbit-amqp-client.version` |
| `org.xerial.snappy:snappy-java` | 1.1.10.7 | 1.1.10.9 | GHSA-gwq9-9ffj-mvrv, GHSA-q233-g92q-qxp6 | `dependencyManagement` |
| `at.yawk.lz4:lz4-java` | 1.10.1 | 1.11.4 | GHSA-mcr4-qmvw-px4g | `dependencyManagement` |
| `com.google.guava:guava` | 33.0.0-jre | 33.7.2-jre | GHSA-xxph-c9ww-hj94 | `dependencyManagement` |
| `org.apache.httpcomponents.core5:httpcore5`, `httpcore5-h2` | 5.3.6 | 5.4.3 | GHSA-hf6x-8p5f-cgmf, GHSA-v3jc-474w-2wm6 | Boot property `httpcore5.version` |
| `org.apache.httpcomponents.client5:httpclient5` | 5.5.2 | 5.6.3 | moderate | Boot property `httpclient5.version` |
| `org.apache.httpcomponents:httpclient` (Eureka) | 4.5.3 | 4.5.14 | moderate (XSS) | `dependencyManagement` |

OSV re-query of the new versions (`/v1/querybatch`) returned no advisories for any of them.

**Remove these overrides** when the Spring Boot / Spring Cloud BOMs ship versions at or above them, so the
BOM is the single source of truth again.

## Still open (not HIGH, not verified)

- `netty-transport-native-epoll`: Boot already ships 4.2.19, so the earlier note was likely a false match on the
  linux classifier.
- The original scan did not cover `booking-service` or test scope; the first CI osv-scanner run is the real check.
