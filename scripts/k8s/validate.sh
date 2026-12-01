#!/usr/bin/env bash
# Renders every kustomization under k8s/ and validates the result with kubeconform (-strict) against the newest
# Kubernetes schema version kubeconform has that is at most 1.37.0 (the kind node's version). Needs docker, kubectl,
# curl and the network (kubeconform fetches the schemas; metrics-server's manifest is downloaded). No cluster needed.
# SURGE_K8S_DIR (default k8s) names the directory to search.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

KUBECONFORM=ghcr.io/yannh/kubeconform:v0.8.0@sha256:faffaf43f95aa6425306e1ab8d6fcad72acb9049158f38e574c085ea1ec0f64e
MAX_VERSION=1.37.0
SCHEMAS=https://raw.githubusercontent.com/yannh/kubernetes-json-schema/master
root=${SURGE_K8S_DIR:-k8s}

for tool in docker kubectl curl; do
    command -v "$tool" > /dev/null 2>&1 || die "$tool is not installed or not on the PATH"
done

# MAX_VERSION if kubeconform has schemas for it, else the newest older one (read from the schema repository).
schema_version() {
    if curl -fsSI "$SCHEMAS/v$MAX_VERSION-standalone-strict/deployment.json" > /dev/null 2>&1; then
        echo "$MAX_VERSION"
        return
    fi
    # GITHUB_TOKEN (set by CI) lifts the unauthenticated limit of 60 API requests an hour per IP, which a shared runner
    # can reach. Only this api.github.com call sends it.
    curl -fsS ${GITHUB_TOKEN:+-H "Authorization: Bearer $GITHUB_TOKEN"} https://api.github.com/repos/yannh/kubernetes-json-schema/git/trees/master \
        | grep -oE '"path": *"v[0-9]+\.[0-9]+\.[0-9]+"' | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' \
        | { cat; echo "$MAX_VERSION"; } | sort -Vu | grep -x -B1 "$MAX_VERSION" | head -n 1
}
version=$(schema_version)
[ -n "$version" ] || die "could not find a kubeconform schema version up to $MAX_VERSION"
info "kubeconform v0.8.0, Kubernetes schemas $version"

status=0
count=0
while IFS= read -r file; do
    dir=$(dirname "$file")
    count=$((count + 1))
    info "== $dir"
    if ! kust "$dir" | docker run --rm -i "$KUBECONFORM" -strict -summary -kubernetes-version "$version" -; then
        status=1
    fi
done < <(find "$root" -name kustomization.yaml | sort)
[ "$count" -gt 0 ] || die "no kustomization.yaml under $root"
exit "$status"
