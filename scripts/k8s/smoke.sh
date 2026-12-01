#!/usr/bin/env bash
# Runs the end-to-end smoke test (tools/smoke) as a Job in the cluster, prints its log and exits with its result: 0 when
# every check passed. A previous smoke Job is deleted first. Needs the platform deployed (scripts/k8s/deploy.sh, which
# also loads the surge/smoke image).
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
