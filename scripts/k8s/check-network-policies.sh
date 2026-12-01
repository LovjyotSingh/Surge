#!/usr/bin/env bash
# Proves the NetworkPolicies in k8s/base/network-policies/ from the inside: short-lived busybox pods, labelled like the
# workload they stand in for, try to open TCP connections (nc -z -w 3) and the script compares what got through with
# what the policies must allow. One line per probe; ends "all <n> checks passed" (exit 0) or names the failures (exit 1).
#
# Needs the platform deployed (scripts/k8s/deploy.sh). Do not run it during a smoke or load run (ruling P5-R5): a probe
# pod labelled like a workload can briefly match that workload's Service.
#
# The host needs a route to the internet: checks (c), (d) and (f) connect to 1.1.1.1:443 (blocked for gateway and booking,
# open for auth and notification), so on a machine with no outbound access the (f) checks fail.
#
# Variables: SURGE_KIND_CLUSTER (surge).
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

command -v kubectl > /dev/null 2>&1 || die "kubectl is not installed or not on the PATH"
k8s_setup

# busybox 1.37.0 (multi-platform index), resolved with `docker buildx imagetools inspect busybox:1.37.0` on 2026-12-01.
IMAGE=docker.io/library/busybox:1.37.0@sha256:a7dbc319b1438115a207e11930dc4bb3e643dcb3ec0bdd694bb36cd8fad289ec
LABEL_KEY=app.kubernetes.io/name
RUN_ID=$$
# Probes run inside $(...), so a list in a variable would not survive: find the pods of this run by name instead.
cleanup() {
    local left
    left=$(kc -n "$SURGE_NAMESPACE" get pods -o name 2> /dev/null | grep "/probe-$RUN_ID-" || true)
    [ -z "$left" ] || kc -n "$SURGE_NAMESPACE" delete $left --ignore-not-found --now --wait=false > /dev/null 2>&1 || true
}
trap cleanup EXIT

# probe <pod suffix> <label value or ""> <deadline seconds> <host:port>...
# Runs one pod that tries every target at the same time and prints "<host:port> open|closed" for each, sorted.
# The pod passes the restricted Pod Security level the namespace enforces (P5-R5), mounts no service account token and
# is killed by the kubelet after <deadline> seconds whatever happens.
probe() {
    local suffix=$1 label=$2 deadline=$3 name labels=() args="" t
    shift 3
    name="probe-$RUN_ID-$suffix"
    [ -z "$label" ] || labels=(--labels="$LABEL_KEY=$label")
    # The pod waits 3 s first: kindnet (the CNI that enforces the policies) learns a new pod's IP about a second after
    # the pod starts, and until then lets its traffic through (seen: a connection made at once got out, one made a
    # second later was blocked).
    # The command goes into the overrides too: kubectl replaces the container it generates with the one in the
    # overrides, so a command given on the command line would be lost.
    for t in "$@"; do args="$args,\"$t\""; done
    local overrides
    overrides=$(printf '{"spec":{"automountServiceAccountToken":false,"activeDeadlineSeconds":%s,"securityContext":{"runAsNonRoot":true,"runAsUser":65534,"runAsGroup":65534,"seccompProfile":{"type":"RuntimeDefault"}},"containers":[{"name":"%s","image":"%s","command":["sh","-c","sleep 3; for t; do ( if nc -z -w 3 ${t%%:*} ${t##*:} > /dev/null 2>&1; then echo $t open; else echo $t closed; fi ) & done; wait","sh"%s],"securityContext":{"allowPrivilegeEscalation":false,"readOnlyRootFilesystem":true,"capabilities":{"drop":["ALL"]}},"resources":{"requests":{"cpu":"10m","memory":"8Mi"},"limits":{"cpu":"100m","memory":"32Mi"}}}]}}' \
        "$deadline" "$name" "$IMAGE" "$args")
    kc -n "$SURGE_NAMESPACE" run "$name" --image="$IMAGE" --restart=Never ${labels[@]+"${labels[@]}"} --overrides="$overrides" > /dev/null
    local phase="" i
    for ((i = 0; i < 150; i++)); do
        phase=$(kc -n "$SURGE_NAMESPACE" get pod "$name" -o jsonpath='{.status.phase}' 2> /dev/null || true)
        case "$phase" in Succeeded | Failed) break ;; esac
        sleep 1
    done
    [ "$phase" = Succeeded ] || die "probe pod $name ended in phase '${phase:-unknown}' (kubectl -n $SURGE_NAMESPACE describe pod $name)"
    kc -n "$SURGE_NAMESPACE" logs "$name" | sort
    kc -n "$SURGE_NAMESPACE" delete pod "$name" --now --wait=false > /dev/null
}

total=0
failures=()

# check <description> <open|closed> <results of one probe> <host:port>
check() {
    local description=$1 expected=$2 results=$3 target=$4 actual
    actual=$(printf '%s\n' "$results" | sed -n "s#^$target \(open\|closed\)\$#\1#p")
    total=$((total + 1))
    if [ "$actual" = "$expected" ]; then
        info "ok    $description: $target is ${actual:-?} (expected $expected)"
    else
        info "FAIL  $description: $target is ${actual:-unknown} (expected $expected)"
        failures+=("$description: $target is ${actual:-unknown}, expected $expected")
    fi
}

# Pull the image once, with a generous deadline, so that the real probes' 15 seconds never include the download.
info "pulling the probe image on the node"
probe warmup "" 180 localhost:1 > /dev/null

# (a) A pod with no label (so no policy lets it in) reaches no store, no config server, no gateway, no service.
r=$(probe unlabelled "" 15 mysql:3306 redis:6379 redis-edge:6379 kafka:9092 rabbitmq:5672 elasticsearch:9200 \
    config-server:8888 gateway:8085 auth-service:8082 booking-service:8081 web:8080)
for target in mysql:3306 redis:6379 redis-edge:6379 kafka:9092 rabbitmq:5672 elasticsearch:9200 config-server:8888 \
    gateway:8085 auth-service:8082 booking-service:8081; do
    check "(a) unlabelled pod is blocked" closed "$r" "$target"
done
# (b) ...but web is open to anyone.
check "(b) unlabelled pod reaches web" open "$r" web:8080

# (c) The gateway (it holds the signing key) has no way out of the cluster.
r=$(probe gateway gateway 15 1.1.1.1:443 redis-edge:6379 redis:6379 auth-service:8082 mysql:3306)
check "(c) gateway pod is blocked from the internet" closed "$r" 1.1.1.1:443
# ...it reaches what it uses and nothing else.
check "(c) gateway pod reaches its edge Redis" open "$r" redis-edge:6379
check "(c) gateway pod reaches auth-service (JWKS)" open "$r" auth-service:8082
check "(c) gateway pod is blocked from the booking Redis" closed "$r" redis:6379
check "(c) gateway pod is blocked from MySQL" closed "$r" mysql:3306

# (d) booking-service reaches its stores and payment.
r=$(probe booking booking-service 15 mysql:3306 redis:6379 payment-service:8084 kafka:9092 rabbitmq:5672 config-server:8888 \
    elasticsearch:9200 redis-edge:6379 1.1.1.1:443)
check "(d) booking pod reaches MySQL" open "$r" mysql:3306
check "(d) booking pod reaches Redis" open "$r" redis:6379
check "(d) booking pod reaches payment-service" open "$r" payment-service:8084
check "(d) booking pod reaches Kafka" open "$r" kafka:9092
check "(d) booking pod reaches RabbitMQ" open "$r" rabbitmq:5672
check "(d) booking pod reaches the config server" open "$r" config-server:8888
check "(d) booking pod is blocked from Elasticsearch" closed "$r" elasticsearch:9200
check "(d) booking pod is blocked from the edge Redis" closed "$r" redis-edge:6379
check "(d) booking pod is blocked from the internet" closed "$r" 1.1.1.1:443

# The rest of the policy set: who may reach what, one workload at a time.
r=$(probe web web 15 gateway:8085 mysql:3306 auth-service:8082)
check "(e) web pod reaches the gateway" open "$r" gateway:8085
check "(e) web pod is blocked from auth-service" closed "$r" auth-service:8082
check "(e) web pod is blocked from MySQL" closed "$r" mysql:3306

r=$(probe payment payment-service 15 mysql:3306 kafka:9092 booking-service:8081 config-server:8888)
check "(e) payment pod reaches the config server" open "$r" config-server:8888
check "(e) payment pod is blocked from MySQL" closed "$r" mysql:3306
check "(e) payment pod is blocked from Kafka" closed "$r" kafka:9092
check "(e) payment pod is blocked from booking-service" closed "$r" booking-service:8081

r=$(probe auth auth-service 15 mysql:3306 mailpit:1025 s3mock:9090 kafka:9092 1.1.1.1:443 payment-service:8084)
check "(f) auth pod reaches MySQL" open "$r" mysql:3306
check "(f) auth pod reaches the mail server" open "$r" mailpit:1025
check "(f) auth pod reaches the internet (SMTP in Compose's egress network)" open "$r" 1.1.1.1:443
check "(f) auth pod is blocked from S3" closed "$r" s3mock:9090
check "(f) auth pod is blocked from Kafka" closed "$r" kafka:9092
check "(f) auth pod is blocked from payment-service" closed "$r" payment-service:8084

r=$(probe notification notification-service 15 mysql:3306 kafka:9092 rabbitmq:5672 mailpit:1025 s3mock:9090 \
    booking-service:8081 auth-service:8082 catalog-service:8083 1.1.1.1:443 redis:6379 payment-service:8084)
check "(f) notification pod reaches MySQL" open "$r" mysql:3306
check "(f) notification pod reaches Kafka" open "$r" kafka:9092
check "(f) notification pod reaches RabbitMQ" open "$r" rabbitmq:5672
check "(f) notification pod reaches the mail server" open "$r" mailpit:1025
check "(f) notification pod reaches S3" open "$r" s3mock:9090
check "(f) notification pod reaches booking-service" open "$r" booking-service:8081
check "(f) notification pod reaches auth-service" open "$r" auth-service:8082
check "(f) notification pod reaches catalog-service" open "$r" catalog-service:8083
check "(f) notification pod reaches the internet (S3 in Compose's egress network)" open "$r" 1.1.1.1:443
check "(f) notification pod is blocked from Redis" closed "$r" redis:6379
check "(f) notification pod is blocked from payment-service" closed "$r" payment-service:8084

r=$(probe catalog catalog-service 15 mysql:3306 kafka:9092 elasticsearch:9200 rabbitmq:5672 redis:6379)
check "(g) catalog pod reaches MySQL" open "$r" mysql:3306
check "(g) catalog pod reaches Kafka" open "$r" kafka:9092
check "(g) catalog pod reaches Elasticsearch" open "$r" elasticsearch:9200
check "(g) catalog pod is blocked from RabbitMQ" closed "$r" rabbitmq:5672
check "(g) catalog pod is blocked from Redis" closed "$r" redis:6379

r=$(probe smoke smoke 15 web:8080 mailpit:8025 mailpit:1025 gateway:8085 mysql:3306)
check "(g) smoke pod reaches web" open "$r" web:8080
check "(g) smoke pod reaches the Mailpit UI" open "$r" mailpit:8025
check "(g) smoke pod is blocked from the Mailpit SMTP port" closed "$r" mailpit:1025
check "(g) smoke pod is blocked from the gateway" closed "$r" gateway:8085
check "(g) smoke pod is blocked from MySQL" closed "$r" mysql:3306

# The one-shot Jobs that set up Kafka and Elasticsearch (labelled by their own name).
r=$(probe kafka-init kafka-init 15 kafka:9092 mysql:3306)
check "(g) kafka-init pod reaches Kafka" open "$r" kafka:9092
check "(g) kafka-init pod is blocked from MySQL" closed "$r" mysql:3306
r=$(probe es-init es-init 15 elasticsearch:9200 kafka:9092)
check "(g) es-init pod reaches Elasticsearch" open "$r" elasticsearch:9200
check "(g) es-init pod is blocked from Kafka" closed "$r" kafka:9092

if [ ${#failures[@]} -eq 0 ]; then
    info "all $total checks passed"
    exit 0
fi
info "${#failures[@]} of $total checks failed:"
printf '  %s\n' "${failures[@]}"
exit 1
