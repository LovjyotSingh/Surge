#!/usr/bin/env bash
# Deploys the kind overlay (k8s/overlays/kind) to the cluster that up.sh prepared, and waits until it is running.
# Applies in two steps, like Compose's depends_on: first everything except the platform (namespace, stores, init Jobs), then
# once those are ready the whole overlay, so the Spring services start against stores that answer. Safe to run again:
# the one-shot init Jobs are deleted first (their pod templates cannot be changed in place) and run
# again, everything else is applied over what is there.
#
# Variables: SURGE_KIND_CLUSTER (surge), SURGE_IMAGE_TAG (local). The surge/* images the manifests name must exist in
# the local Docker (build them with docker compose build); they are loaded into the cluster, where they are never
# pulled.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

for tool in docker kind kubectl; do
    command -v "$tool" > /dev/null 2>&1 || die "$tool is not installed or not on the PATH"
done
k8s_setup
kc -n "$SURGE_NAMESPACE" get secret mysql-env > /dev/null 2>&1 || die "the secrets are missing: run scripts/k8s/up.sh first"

# Inside the repo, because a kustomization may only name a base by a relative path. Removed on exit.
work=$(mktemp -d "$SURGE_ROOT/k8s/overlays/.deploy.XXXXXX")
trap 'rm -rf "$work"' EXIT

# Which surge images does the overlay name? Then a temporary overlay on top of it sets their tag. The smoke Job is not
# part of the overlay (scripts/k8s/smoke.sh applies it) but its image is loaded here, together with the others.
overlay=k8s/overlays/kind
# Rendered one at a time, so a broken kustomization stops the script here (set -e) instead of showing up later as an
# ErrImageNeverPull.
rendered_overlay=$(kust "$overlay")
rendered_smoke=$(kust k8s/jobs/smoke)
images=$(printf '%s\n%s\n' "$rendered_overlay" "$rendered_smoke" | grep -oE 'image: "?surge/[a-z0-9-]+' | sed -E 's/image: "?//' | sort -u || true)
{
    printf 'apiVersion: kustomize.config.k8s.io/v1beta1\nkind: Kustomization\nresources:\n  - ../kind\n'
    if [ -n "$images" ]; then
        printf 'images:\n'
        for image in $images; do printf '  - name: %s\n    newTag: "%s"\n' "$image" "$SURGE_IMAGE_TAG"; done
    fi
} > "$work/kustomization.yaml"
kust "$work" > "$work/rendered.yaml"

# Every image must exist before anything is loaded or applied.
for image in $images; do
    docker image inspect "$image:$SURGE_IMAGE_TAG" > /dev/null 2>&1 \
        || die "image $image:$SURGE_IMAGE_TAG is not built (docker compose build, or set SURGE_IMAGE_TAG)"
done
for image in $images; do
    info "loading $image:$SURGE_IMAGE_TAG into the cluster"
    kind load docker-image "$image:$SURGE_IMAGE_TAG" --name "$SURGE_KIND_CLUSTER"
done

info "deleting the finished init Jobs"
for job in "${SURGE_INIT_JOBS[@]}"; do
    kc -n "$SURGE_NAMESPACE" delete job "$job" --ignore-not-found --wait=true
done

info "applying $overlay without the platform (namespace, stores, init Jobs)"
kc apply -f "$(native_path "$work")/rendered.yaml" -l 'app.kubernetes.io/component!=platform'

info "waiting for the stores"
for sts in $(kc -n "$SURGE_NAMESPACE" get statefulset -o name); do
    kc -n "$SURGE_NAMESPACE" rollout status "$sts" --timeout=10m
done
info "waiting for the init Jobs"
for job in "${SURGE_INIT_JOBS[@]}"; do
    kc -n "$SURGE_NAMESPACE" wait --for=condition=complete "job/$job" --timeout=5m \
        || { kc -n "$SURGE_NAMESPACE" get pods; die "job/$job did not complete (kc -n $SURGE_NAMESPACE logs job/$job)"; }
done
info "applying $overlay (the platform: Spring services, web, booking autoscaler)"
kc apply -f "$(native_path "$work")/rendered.yaml"
info "waiting for the Deployments (a cold JVM start takes minutes)"
if [ -n "$(kc -n "$SURGE_NAMESPACE" get deployment -o name)" ]; then
    kc -n "$SURGE_NAMESPACE" wait --for=condition=available deployment --all --timeout=10m \
        || { kc -n "$SURGE_NAMESPACE" get pods; die "a Deployment is not available (kc -n $SURGE_NAMESPACE describe pod <name>)"; }
fi
info "deploy: done"
kc -n "$SURGE_NAMESPACE" get statefulsets,deployments
