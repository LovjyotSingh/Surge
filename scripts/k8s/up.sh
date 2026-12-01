#!/usr/bin/env bash
# Creates the kind cluster (if it does not exist) and prepares it for deploy.sh: metrics-server, the namespace, one
# Secret per workload from docker/secrets/ and the ConfigMap surge-settings. Safe to run again.
#
#   docker/gen-secrets.sh            # once
#   scripts/k8s/up.sh && scripts/k8s/deploy.sh
#
# Variables: SURGE_KIND_CLUSTER (surge), SURGE_KIND_CONFIG (k8s/kind/cluster.yaml), SURGE_SECRETS_DIR
# (docker/secrets), SURGE_ENV_FILE (.env).
#
# No secret value is printed: the Secrets go straight from the files into `kubectl apply` through a pipe, with
# server-side apply (client-side apply would keep a copy in the last-applied-configuration annotation).
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

# ---- preflight: nothing is changed until every check has passed
for tool in docker kind kubectl; do
    command -v "$tool" > /dev/null 2>&1 || die "$tool is not installed or not on the PATH"
done
docker info > /dev/null 2>&1 || die "the Docker daemon does not answer (start Docker Desktop)"

[ -d "$SURGE_SECRETS_DIR" ] || die "$SURGE_SECRETS_DIR does not exist: run docker/gen-secrets.sh first"
missing=()
while read -r _ pairs; do
    for pair in $pairs; do
        file=${pair#*=}
        [ -r "$SURGE_SECRETS_DIR/$file" ] && [ -s "$SURGE_SECRETS_DIR/$file" ] || missing+=("$file")
    done
done < <(secret_table)
if [ ${#missing[@]} -gt 0 ]; then
    die "$SURGE_SECRETS_DIR lacks (or cannot read, on Linux check that your user may read the files): $(printf '%s\n' "${missing[@]}" | sort -u | tr '\n' ' ')- run docker/gen-secrets.sh first"
fi
[ -r "$SURGE_ENV_FILE" ] || die "$SURGE_ENV_FILE does not exist: run docker/gen-secrets.sh first"

compose_running=$(docker ps -q --filter label=com.docker.compose.project=surge)
if [ -n "$compose_running" ]; then
    die "the Compose stack is running: stop the Compose stack first (docker compose -f compose.yaml -f compose.dev.yaml --profile core --profile platform down)"
fi
others=$(kind get clusters 2> /dev/null | grep -vx "$SURGE_KIND_CLUSTER" | grep -v '^No kind clusters' || true)
if [ -n "$others" ]; then
    die "another kind cluster exists ($(echo $others)): one cluster at a time, remove it first (kind delete cluster --name <name>)"
fi

# The value of NAME in the env file (no sourcing: the file is data), or the default.
env_value() {
    local value
    value=$(grep -E "^$1=" "$SURGE_ENV_FILE" | tail -n 1 | cut -d= -f2- | tr -d '\r' || true)
    value=${value#\"}; value=${value%\"}
    printf '%s' "${value:-${2:-}}"
}
config_user=$(env_value CONFIG_USER)
[ -n "$config_user" ] || die "CONFIG_USER is not in $SURGE_ENV_FILE: run docker/gen-secrets.sh first"

# ---- the cluster
if cluster_exists; then
    info "kind cluster '$SURGE_KIND_CLUSTER' exists"
else
    info "creating kind cluster '$SURGE_KIND_CLUSTER' from $SURGE_KIND_CONFIG"
    kind create cluster --name "$SURGE_KIND_CLUSTER" --config "$SURGE_KIND_CONFIG" --wait 120s
fi
k8s_setup

info "metrics-server"
kust k8s/addons/metrics-server | kc apply -f - > /dev/null
kc -n kube-system rollout status deployment/metrics-server --timeout=180s

info "namespace $SURGE_NAMESPACE"
kc apply -f k8s/base/namespace.yaml

info "secrets (values are never printed)"
while read -r name pairs; do
    args=()
    for pair in $pairs; do
        args+=("--from-file=${pair%%=*}=$SURGE_SECRETS_DIR/${pair#*=}")
    done
    kc -n "$SURGE_NAMESPACE" create secret generic "$name" "${args[@]}" --dry-run=client -o yaml \
        | kc apply --server-side --force-conflicts -f - > /dev/null
    info "  secret/$name"
done < <(secret_table)

info "configmap surge-settings"
kc -n "$SURGE_NAMESPACE" create configmap surge-settings \
    --from-literal=CONFIG_USER="$config_user" \
    --from-literal=EUREKA_USER="$(env_value EUREKA_USER)" \
    --from-literal=SURGE_ADMIN_EMAIL="$(env_value SURGE_ADMIN_EMAIL admin@surge.local)" \
    --from-literal=SURGE_METRICS_USER="$(env_value SURGE_METRICS_USER prometheus)" \
    --dry-run=client -o yaml | kc apply -f - > /dev/null
info "up: cluster '$SURGE_KIND_CLUSTER' is ready for deploy.sh"
