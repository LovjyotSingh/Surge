# Surge: demo script

A script for one screen recording of 4 to 6 minutes. It shows, in this order:

1. The sale opens in the web app.
2. The 10,000-buyer load test on Docker Compose, with Grafana's Sale overview showing oversold 0.
3. Payment chaos, then the alert email in Mailpit, then the `RESOLVED` email.
4. One request followed from Kibana to Zipkin.
5. The same platform on a kind cluster: `kubectl get pods`, the autoscaler, the smoke Job.
6. The Jenkins build's Pipeline Overview: the graph of the stages with each stage's duration.

Every command below is the one the [README](../README.md) and [LEARN.md](../LEARN.md) use, so what you show is what a reader can repeat. There are no AI steps: phase 4 was dropped ([DESIGN.md section 8](DESIGN.md#8-ai-phase-4-dropped)).

**Record it in separate takes and cut them together.** Parts 1 to 4 share one Docker Compose stack. Part 5 needs a different stack (a kind cluster) and part 6 a third (Jenkins), and the machine holds only one of them at a time, so there are two gaps where you stop recording and swap. The cluster alone takes about 7 minutes to build from nothing, which you do not want on camera.

| Part | What is on screen | Time | Running total |
|---|---|---|---|
| 1 | The sale opens (countdown, seat map, one purchase) | 0:40 | 0:40 |
| 2 | Load test, Grafana's Sale overview | 1:20 | 2:00 |
| 3 | Payment chaos, the alert email, `RESOLVED` | 1:00 | 3:00 |
| 4 | Kibana to Zipkin | 0:50 | 3:50 |
| 5 | kind: pods, HPA, smoke Job | 1:10 | 5:00 |
| 6 | Jenkins Pipeline Overview | 0:40 | 5:40 |

The load test runs about a minute, and chaos needs a few checkouts to open the circuit. Speed those stretches up when you cut, or talk over them.

## Pre-flight

### Memory: one stack at a time

The Docker Desktop VM here is about 11.5 GiB. What fits in it:

| Stack | Memory |
|---|---|
| Compose with the observability overlay (parts 1 to 4) | about 10.2 GiB while the load test runs |
| The kind cluster `surge` (part 5) | 6.37 GiB after a smoke run |
| Jenkins and its pipeline's cluster `surge-ci` | the pipeline needs the machine to itself |

So never two of them at once, and never anything heavy beside them: close games, browsers with many tabs and IDEs that build. The load test must run on an idle machine (the same test failed once while two Maven builds ran). Check the VM's size with `docker info` (Total Memory), and give it at least 12 GB if you can (on WSL2, `memory=` in `%UserProfile%\.wslconfig`, as in [LEARN.md section 12](../LEARN.md#12-troubleshooting)). The order below never has two stacks up together.

### Once, before the day of the recording

```bash
docker/gen-secrets.sh        # writes every secret, including the Jenkins admin password. It never overwrites what exists.
```

You need Docker Desktop, Git Bash with `openssl`, JDK 25, `kind` and `kubectl` on the PATH. Do not `cat` a password on camera: copy it from the file and paste it, and keep the terminal's history out of view.

### The day before: one green Jenkins build

Part 6 shows a finished build. A build takes 13 to 27 minutes and needs the machine to itself, so make it now, with nothing else running (stop Compose, and delete the kind cluster with `bash scripts/k8s/down.sh`).

```bash
docker compose -f compose.jenkins.yaml up -d --build --wait
# open http://127.0.0.1:8091, sign in as admin (password: docker/secrets/jenkins_admin_password), open the job "surge", Build Now
```

By default the job clones `main` from GitHub, so the code you want to show must be pushed. To build a branch of your local checkout instead, commit it and run `SURGE_REPO_URL=file:///repo SURGE_BRANCH=<branch> SURGE_ALLOW_LOCAL_CHECKOUT=true docker compose -f compose.jenkins.yaml up -d --force-recreate --wait` before **Build Now**. Wait until the build is green (the last measured build, #10, took 15 min 31 s warm, and an earlier, colder one 27 min 14 s), then stop Jenkins. Its build history stays in a volume:

```bash
docker compose -f compose.jenkins.yaml down      # no -v: the history and the caches are kept
```

### Before parts 1 to 4: the Compose stack

```bash
files="-f compose.yaml -f compose.dev.yaml -f compose.loadtest.yaml -f compose.observability.yaml"
docker compose $files --profile core --profile platform --profile observability up -d --build --wait
```

This is the load-test overlay plus the observability overlay on top of the platform and the dev overlay. It uses the default tracing sampling of 1.0, which is the setup phase 3 shown live: the load test passed with 0 errors, and traces made after the run are the newest in Zipkin, which is what part 4 uses. (For a pure benchmark, README's [Tracing and load runs](../README.md#tracing-and-load-runs) says to use 0.1.) Let the stack settle for a minute after `up`.

Open these in browser tabs, signed in, before you start recording:

| Tab | URL | Sign-in |
|---|---|---|
| The app | http://localhost:8080 | `admin@surge.local`, password in `docker/secrets/surge_admin_password` (the admin's email counts as verified, so it can book) |
| Ops page | http://localhost:8080/ops | the same admin |
| Grafana, "Surge - Sale overview" | http://127.0.0.1:3000 | `admin`, password in `docker/secrets/grafana_admin_password` |
| Mailpit | http://127.0.0.1:8025 | none |
| Kibana | http://127.0.0.1:5601 | `kibana_reader`, password in `docker/secrets/kibana_reader_password` |
| Zipkin | http://127.0.0.1:9411 | none |

In Grafana open the dashboard **Surge - Sale overview** (it refreshes every 5 seconds). Its panels are Holds per second, Conflicts per second by reason, Orders per second, Orders confirmed, **Seats oversold**, Checkout latency p50 / p95 / p99, Gateway 429 and 503, and Checkouts per second by outcome.

In a shell, the helpers from [LEARN.md section 10](../LEARN.md#10-how-to-run-everything), pasted from the repository root. They keep the passwords out of your commands:

```bash
files="-f compose.yaml -f compose.dev.yaml -f compose.loadtest.yaml -f compose.observability.yaml"
secret_get() { cat "docker/secrets/$1"; }
login() { curl -s -X POST localhost:8080/api/auth/login -H "Content-Type: application/json" \
  -d "{\"email\":\"$1\",\"password\":\"$2\"}" | sed -E 's/.*"token":"([^"]+)".*/\1/'; }
ADMIN=$(login admin@surge.local "$(secret_get surge_admin_password)")
CHAOS() { curl -s -X PUT -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \
  -d "$1" localhost:8080/api/payments/admin/chaos; }
```

Tokens live 30 minutes: run the `ADMIN=...` line again if a command answers `401`.

Do one dry run of parts 1 to 4 first, then reset the event (below) and clear Mailpit (its trash-can button), so the recording starts clean.

## Part 1: the sale opens (about 40 s)

*Say:* "A flash sale: 500 seats, and everyone arrives at the same second."

1. On the **Ops** page pick event 1, set **opens in (seconds)** to 60, click **Reset event**. (Or `curl -X POST -H "Authorization: Bearer $ADMIN" "localhost:8080/api/bookings/admin/events/1/reset?opensInSeconds=60"`.)
2. Switch to the event page, http://localhost:8080 then event 1. **Point at:** the countdown to the sale opening.
3. When it reaches zero, the seat map appears. Select a seat, click **Hold**, **Pay**. **Point at:** the 5-minute hold countdown, then the confirmation. If you want to show the ticket, Mailpit has the email with the PDF within seconds.

Before part 2, the event must be open for the load test, which resets it itself, so nothing else is needed. Cut here if the countdown runs long: reset with `opensInSeconds=15` instead.

## Part 2: 10,000 buyers (about 1 min 20 s)

*Say:* "10,000 simulated buyers, through nginx and the gateway, each with a token, racing for 500 seats. The database's unique constraint is what makes overselling impossible. This shows it holds."

1. Show Grafana's **Surge - Sale overview**, quiet. **Point at:** the **Seats oversold** panel at 0.
2. In the shell, run the load test:

   ```bash
   docker compose $files --profile core --profile platform --profile observability --profile loadtest run --rm loadtest --users 10000 --event 1
   ```

   It waits for the gateway to route ("Waiting for the gateway to route to booking and catalog... ready after N s"), resets event 1, runs for about a minute, prints the report and exits 0 only if every check passes.
3. Switch to Grafana while it runs. **Point at:** Holds per second and Orders per second rising (in the recorded run: up to 26.3 and 25.6), Conflicts per second, and **Seats oversold staying at 0** throughout.
4. When it finishes, show the report in the shell. **Point at:** sold 500, oversold 0, no seat mismatches, and the PASS verdict. (The recorded run: 500 sold, 0 oversold, 0 errors, 96,036 requests in 65 s.) The report is also on the Ops page.
5. Reset the sold-out event for part 3: on the Ops page set **opens in** to 0 and click **Reset event**, or `curl -X POST -H "Authorization: Bearer $ADMIN" "localhost:8080/api/bookings/admin/events/1/reset?opensInSeconds=0"`.

## Part 3: payment chaos and the alert (about 1 min)

*Say:* "Now I break the payment provider. The circuit breaker should open, and an alert should reach me."

1. Break payment: `CHAOS '{"failureRate":0,"latencyMs":0,"errorRate":1}'` (every charge now fails), or the payment error rate on the Ops page.
2. In the app, hold a seat and click **Pay** repeatedly, about a second apart. **Point at:** the `503 payment-unavailable` message and that the seats stay held. After about 5 failing checkouts the answer comes back at once: the circuit is open.
3. **Before the circuit opens, capture the request id of one failing checkout** for part 4: run the command in part 4, step 1, now, while the failing checkouts are the newest lines, and keep the id.
4. Open Mailpit. About 10 seconds after the alert starts firing, `[FIRING:1] PaymentCircuitOpen booking-service` arrives. **Point at:** the sender `alerts@surge.local` and the alert name. (Prometheus's Alerts page at http://127.0.0.1:9091 and Alertmanager at http://127.0.0.1:9093 show the same.)
5. Repair payment: `CHAOS '{"failureRate":0,"latencyMs":0,"errorRate":0}'`. Wait about 10 seconds, then check out successfully a few times (hold a seat and pay, again and again; the recorded run needed five good checkouts after the half-open window). The circuit closes, and `[RESOLVED] PaymentCircuitOpen` arrives in Mailpit. **Point at:** the `RESOLVED` email.

If the alert is still firing, that is expected on an idle stack: the breaker stays open until the next call tests it ([LEARN.md section 5.36](../LEARN.md#536-alerting-prometheus-rules-alertmanager-and-mailpit)). Place another checkout.

## Part 4: one request, from Kibana to Zipkin (about 50 s)

*Say:* "One request, found by its id in the logs, then followed across every service as a trace."

A clean checkout writes no log line, so use a checkout that failed under chaos: it logged, and its request carries the same id everywhere. Take the id **from one of the first failing checkouts, before the circuit opened** (once open, booking fails fast and never calls payment, so there is no payment span to show).

1. Get the request id from nginx's JSON access log (the `request_id` field), or from the `requestId` of the error body:

   ```bash
   docker compose $files --profile core --profile platform --profile observability logs --tail 2000 web | grep "/api/bookings/orders"
   ```

2. In **Kibana**, Discover, open the saved search **By request ID** and put the id in the query (`requestId : "<id>"`). **Point at:** the log lines from several services, payment's "Simulated provider error" among them, and the `traceId` column.
3. Copy the `traceId`. In **Zipkin**, paste it into the trace ID box (or search the tag `request.id=<id>`). **Point at:** the one trace as a tree: the gateway, booking, the call to payment that failed and its retry, then about 400 ms later the outbox publish, the Kafka send and the RabbitMQ send, and their consumers.

Stop the Compose stack now, without recording:

```bash
docker compose $files --profile core --profile platform --profile observability down
```

(Add `-v` to delete the data too.) Nothing of the Compose stack may be running when the cluster starts: `up.sh` refuses.

## Part 5: the same platform on kind (about 1 min 10 s)

*Say:* "The same images, on a Kubernetes cluster."

Off camera first, because the cluster takes about 7 minutes from nothing (66 s for `up.sh`, 374 s for `deploy.sh` in the last fresh run):

```bash
docker compose -f compose.yaml -f compose.dev.yaml --profile core --profile platform --profile smoke build
bash scripts/k8s/up.sh
bash scripts/k8s/deploy.sh
```

The `smoke` profile is what adds the smoke test's image, and a build with a warm cache is quick. Open a shell with this helper:

```bash
k() { kubectl --context kind-surge -n surge "$@"; }
```

On camera:

1. Open **http://localhost:8090**. **Point at:** the same app, now on port 8090 (kind publishes the web NodePort 30080 there, on `127.0.0.1` only).
2. `k get pods`. **Point at:** the eight workloads (plus Mailpit and S3Mock) and the six stores (`mysql-0`, `redis-0`, `redis-edge-0`, `kafka-0`, `rabbitmq-0`, `elasticsearch-0`), all `Running` and `1/1`, and the restart counts. The two init Job pods (`kafka-init`, `es-init`) show `Completed` and `0/1`: they ran once and finished, which is correct.
3. `k get hpa`. **Point at:** `booking-service`, its CPU against the 70 % target, and 1 to 3 replicas.
4. `bash scripts/k8s/smoke.sh`. In a second terminal, while it runs: `k get job,pods -l app.kubernetes.io/name=smoke`. **Point at:** the smoke Job running inside the cluster, then the ten checks passing in the log, and `10 passed, 0 failed` and `smoke: passed`. It takes under a minute (39 s in the recorded run).
5. `k get hpa` again. **Point at:** the CPU percentage and, if the run pushed booking over 70 %, `REPLICAS` at 2. The autoscaler goes back to 1 after about 5 minutes; do not wait for it.

Optional, not on camera: `bash scripts/k8s/check-network-policies.sh` prints one line per probe and ends `all 63 checks passed` (about 2 minutes; never during a smoke run). The load test is not shown here on purpose: the cluster's restricted Pod Security forbids the sysctl it needs ([LEARN.md section 7.14](../LEARN.md#714-known-limits-of-phase-5)).

Stop the cluster now, without recording: `bash scripts/k8s/down.sh`.

## Part 6: the Jenkins pipeline (about 40 s)

*Say:* "The pipeline: it does what CI does, then deploys what it built to a throwaway cluster and tests it there."

Start Jenkins (about a minute; no cluster is up now):

```bash
docker compose -f compose.jenkins.yaml up -d --build --wait
```

1. Open **http://127.0.0.1:8091** and sign in as `admin` (paste the password from `docker/secrets/jenkins_admin_password`; do not show it). **Point at:** the job `surge`.
2. Open the job, then open the green build, and click **Pipeline Overview** in the build page's left-hand menu (the pipeline-graph-view plugin adds it there, not to the job page). **Point at:** the graph of the stages, each with its state and duration: Preflight, Backend, Web, Images, Image scan, Kubernetes manifests, Deploy to kind and Smoke on kind, then a last "Post Actions" node. For the last measured warm build (build #10): 4 s, 5 min 8 s, 15 s, 1 min 9 s, 29 s, 4 s, 7 min 46 s and 32 s, and 15 min 31 s in total. If Pipeline Overview does not show the stages, open the build's **Console Output**: it lists the same stages, with timestamps.
3. Open the build's test result. **Point at:** 1,071 tests, 0 failures. In the console, the end of the Smoke stage: `10 passed, 0 failed`, and near the end, `kind clusters left: No kind clusters found.` (`Finished: SUCCESS` follows): the throwaway cluster `surge-ci` is deleted at the end of every run.

Say that Jenkins mounts the Docker socket, which is root on the host, and so runs only on your own machine ([SECURITY.md](../SECURITY.md#jenkins-and-kubernetes-phase-5)).

## Cleanup

Stop everything, in this order, when you are done:

```bash
files="-f compose.yaml -f compose.dev.yaml -f compose.loadtest.yaml -f compose.observability.yaml"
docker compose -f compose.jenkins.yaml down        # Jenkins; its build history and caches stay in volumes
bash scripts/k8s/down.sh                           # the kind cluster, if it is still up
docker compose $files --profile core --profile platform --profile observability down   # Compose; its data stays in volumes
```

**Your choice, deletes data:** add `-v` to a `down` command to delete that stack's volumes too. For Jenkins that is its build history and caches; for Compose it is the MySQL, Redis, Kafka and Elasticsearch data, so the next `up` starts from empty. Leave `-v` out if you want to keep them.

(`$files` is defined at the top of this block, so it works in a new shell.) The load test leaves event 1 sold out; a fresh `up` or the Ops page's **Reset event** puts it right. Clear Mailpit before the next take.

If a take goes wrong, nothing is lost: every part starts from "stack up, event reset, Mailpit cleared", so stop recording, reset, and record that part again.
