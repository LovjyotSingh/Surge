#!/usr/bin/env bash
# Runs the end-to-end smoke test (tools/smoke) as a Job in the cluster, prints its log and exits with its result: 0 when
# every check passed. A previous smoke Job is deleted first. Needs the platform deployed (scripts/k8s/deploy.sh, which
# also loads the surge/smoke image).
#
# While it runs, Service booking-service pins clients to one replica (see below).
#
# Variables: SURGE_KIND_CLUSTER (surge), SURGE_IMAGE_TAG (local), SURGE_SMOKE_TIMEOUT (seconds, 600).
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

command -v kubectl > /dev/null 2>&1 || die "kubectl is not installed or not on the PATH"
k8s_setup
timeout=${SURGE_SMOKE_TIMEOUT:-600}

# Inside the repo, because a kustomization may only name a base by a relative path. Removed on exit.
work=$(mktemp -d "$SURGE_ROOT/k8s/jobs/.smoke.XXXXXX")
trap 'rm -rf "$work"' EXIT
printf 'apiVersion: kustomize.config.k8s.io/v1beta1\nkind: Kustomization\nresources:\n  - ../smoke\nimages:\n  - name: surge/smoke\n    newTag: "%s"\n' \
    "$SURGE_IMAGE_TAG" > "$work/kustomization.yaml"
kust "$work" > "$work/rendered.yaml"

# The payment circuit breaker lives in each booking replica, and the gateway reaches the replicas through one ClusterIP
# Service, which spreads its connections over them. The payment check (tools/smoke PaymentChaosCheck) assumes ONE
# breaker: with two replicas the six failing checkouts can land unevenly, so the seventh meets a replica whose circuit
# is not open yet (646 ms instead of under 300 ms), or the first meets one left open or half-open by an earlier run
# (35 ms instead of over 1000 ms). So for the run, and only for it, the Service pins each client (the one gateway pod)
# to one replica; with more than one replica the gateway is restarted first so that no connection set up before the pin
# is reused. Always set back to None on exit: a permanent pin would send all of the gateway's traffic to one replica.
booking_ready=$(kc -n "$SURGE_NAMESPACE" get deployment booking-service -o jsonpath='{.status.readyReplicas}' 2> /dev/null || true)
restore_affinity() { kc -n "$SURGE_NAMESPACE" patch service booking-service -p '{"spec":{"sessionAffinity":"None"}}' > /dev/null 2>&1 || true; }
trap 'restore_affinity; rm -rf "$work"' EXIT
kc -n "$SURGE_NAMESPACE" patch service booking-service -p '{"spec":{"sessionAffinity":"ClientIP"}}' > /dev/null
if [ "${booking_ready:-0}" -gt 1 ]; then
    info "booking runs ${booking_ready} replicas: restarting the gateway so every request of the run reaches the same one"
    kc -n "$SURGE_NAMESPACE" rollout restart deployment/gateway > /dev/null
    kc -n "$SURGE_NAMESPACE" rollout status deployment/gateway --timeout=5m > /dev/null
fi

kc -n "$SURGE_NAMESPACE" delete job smoke --ignore-not-found --wait=true
kc apply -f "$(native_path "$work")/rendered.yaml"

info "waiting for the smoke Job (at most ${timeout}s)"
deadline=$((SECONDS + timeout))
result=timeout
while [ "$SECONDS" -lt "$deadline" ]; do
    ok=$(kc -n "$SURGE_NAMESPACE" get job smoke -o jsonpath='{.status.succeeded}')
    failed=$(kc -n "$SURGE_NAMESPACE" get job smoke -o jsonpath='{.status.failed}')
    if [ "${ok:-0}" -ge 1 ]; then result=passed; break; fi
    if [ "${failed:-0}" -ge 1 ]; then result=failed; break; fi
    sleep 3
done

kc -n "$SURGE_NAMESPACE" logs job/smoke || true
case "$result" in
    passed) info "smoke: passed" ;;
    failed) die "smoke: failed (the log is above)" ;;
    *) kc -n "$SURGE_NAMESPACE" get pods -l app.kubernetes.io/name=smoke || true
       die "smoke: no result after ${timeout}s" ;;
esac
