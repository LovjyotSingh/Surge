#!/usr/bin/env bash
# Shared by scripts/k8s/*.sh (source it, do not run it). Runs unchanged on Git Bash for Windows and on Linux.
#
# Every script reaches the cluster through k8s_setup and kc below. No other kubectl call touches a cluster, so how the
# cluster is reached (the context kind-<name> in the default kubeconfig, or with SURGE_KIND_INTERNAL=1, inside a
# container, the Docker "kind" network and `kind get kubeconfig --internal`) changes in one place. The exemptions are
# kust (`kubectl kustomize` renders files and needs no cluster) and the kind and docker commands, which are not kubectl.

# Git Bash would turn an argument that starts with a slash (a path inside a container) into a Windows path.
export MSYS_NO_PATHCONV=1

SURGE_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
cd "$SURGE_ROOT"

SURGE_KIND_CLUSTER=${SURGE_KIND_CLUSTER:-surge}
SURGE_KIND_CONFIG=${SURGE_KIND_CONFIG:-k8s/kind/cluster.yaml}
SURGE_SECRETS_DIR=${SURGE_SECRETS_DIR:-docker/secrets}
SURGE_ENV_FILE=${SURGE_ENV_FILE:-.env}
SURGE_IMAGE_TAG=${SURGE_IMAGE_TAG:-local}
SURGE_NAMESPACE=surge
# Set to 1 by the Jenkins pipeline (see k8s_setup_internal); empty on a developer machine.
SURGE_KIND_INTERNAL=${SURGE_KIND_INTERNAL:-}

# The one-shot Jobs of the stores. A Job's pod template cannot be changed in place, so deploy.sh deletes the finished
# ones and applies them again on every run.
SURGE_INIT_JOBS=(kafka-init es-init)

info() { printf '%s\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

# A path the native Windows tools (kubectl.exe, kind.exe) understand. A no-op on Linux.
native_path() {
    if command -v cygpath > /dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi
}

cluster_exists() {
    kind get clusters 2> /dev/null | grep -qx "$SURGE_KIND_CLUSTER"
}

# The single setup point (ruling P5-R1). Call it once, after the cluster exists and before the first kc. It makes
# sure the kubeconfig has the context kind-<name> (idempotent) and fixes which context kc uses. On a developer machine
# `kind export kubeconfig` also makes kind-<name> the current context of ~/.kube/config (kind does that on every export),
# so a later plain `kubectl` talks to the local cluster; `kubectl config use-context` switches back. Internal mode
# (Jenkins) leaves the default kubeconfig alone.
k8s_setup() {
    cluster_exists || die "kind cluster '$SURGE_KIND_CLUSTER' does not exist (run scripts/k8s/up.sh first)"
    if [ -n "$SURGE_KIND_INTERNAL" ]; then
        k8s_setup_internal
    else
        kind export kubeconfig --name "$SURGE_KIND_CLUSTER" > /dev/null 2>&1 \
            || die "could not write the kubeconfig for cluster '$SURGE_KIND_CLUSTER'"
    fi
    SURGE_KUBE_CONTEXT="kind-$SURGE_KIND_CLUSTER"
}

# SURGE_KIND_INTERNAL=1: this script runs inside a container (the Jenkins container) that talks to the host's Docker
# daemon through its socket. The node container publishes the API server only on the host's 127.0.0.1, which is not
# this container's loopback, so the kubeconfig `kind export` writes would not work here. Instead the container joins
# the Docker network "kind" (kind creates it with the first cluster) and uses the kubeconfig `kind get kubeconfig
# --internal` prints, which names the control-plane container (<cluster>-control-plane:6443) that the network's DNS
# resolves. The kubeconfig goes to its own file (mode 600, outside the user's default one) that KUBECONFIG points to.
k8s_setup_internal() {
    local self
    self=$(hostname)
    if ! docker inspect --format '{{json .NetworkSettings.Networks}}' "$self" 2> /dev/null | grep -q '"kind"'; then
        docker network connect kind "$self" > /dev/null \
            || die "could not connect this container ($self) to the Docker network 'kind'"
    fi
    SURGE_KUBECONFIG="${TMPDIR:-/tmp}/surge-kubeconfig-$SURGE_KIND_CLUSTER"
    (umask 077 && kind get kubeconfig --internal --name "$SURGE_KIND_CLUSTER" > "$SURGE_KUBECONFIG") \
        || die "could not read the internal kubeconfig of cluster '$SURGE_KIND_CLUSTER'"
    export KUBECONFIG="$SURGE_KUBECONFIG"
}

# kubectl against the surge cluster, whatever the current context of the user's kubeconfig was before k8s_setup.
kc() {
    kubectl --context "$SURGE_KUBE_CONTEXT" "$@"
}

# Render a kustomization directory. The ConfigMaps point at files under docker/ (D5), outside the kustomization root.
kust() {
    kubectl kustomize --load-restrictor=LoadRestrictionsNone "$(native_path "$1")"
}

# Every secret file the scripts turn into a Secret: "<secret name> <key>=<file in the secrets directory> ...".
# Compose mounts the same files, at the same paths: <workload>-env at /run/secrets/env (key = variable name),
# <workload>-files for the others (key = file name). No eureka_password: there is no Eureka on Kubernetes (D2).
secret_table() {
    cat <<'TABLE'
mysql-env MYSQL_ROOT_PASSWORD=mysql_root_password MYSQL_AUTH_PASSWORD=mysql_auth_password MYSQL_BOOKING_PASSWORD=mysql_booking_password MYSQL_CATALOG_PASSWORD=mysql_catalog_password MYSQL_NOTIFICATION_PASSWORD=mysql_notification_password
redis-files redis-users.acl=redis-users.acl
redis-edge-files redis-edge-users.acl=redis-edge-users.acl
kafka-env KAFKA_ADMIN_PASSWORD=kafka_admin_password
kafka-init-env KAFKA_ADMIN_PASSWORD=kafka_admin_password KAFKA_BOOKING_PASSWORD=kafka_booking_password KAFKA_CATALOG_PASSWORD=kafka_catalog_password KAFKA_NOTIFICATION_PASSWORD=kafka_notification_password
rabbitmq-files rabbitmq-definitions.json=rabbitmq-definitions.json
elasticsearch-env ELASTIC_PASSWORD=elastic_password
es-init-env ELASTIC_PASSWORD=elastic_password ELASTICSEARCH_CATALOG_PASSWORD=elasticsearch_catalog_password
config-server-env CONFIG_PASSWORD=config_password
auth-service-env CONFIG_PASSWORD=config_password METRICS_PASSWORD=metrics_password MYSQL_PASSWORD=mysql_auth_password SURGE_ADMIN_PASSWORD=surge_admin_password
auth-service-files jwt.jwk=jwt.jwk internal-jwks.json=internal-jwks.json
payment-service-env CONFIG_PASSWORD=config_password METRICS_PASSWORD=metrics_password
payment-service-files internal-jwks.json=internal-jwks.json
catalog-service-env CONFIG_PASSWORD=config_password METRICS_PASSWORD=metrics_password MYSQL_PASSWORD=mysql_catalog_password KAFKA_PASSWORD=kafka_catalog_password ELASTICSEARCH_PASSWORD=elasticsearch_catalog_password
catalog-service-files internal-jwks.json=internal-jwks.json
booking-service-env CONFIG_PASSWORD=config_password METRICS_PASSWORD=metrics_password MYSQL_PASSWORD=mysql_booking_password REDIS_PASSWORD=redis_booking_password KAFKA_PASSWORD=kafka_booking_password RABBIT_PASSWORD=rabbit_booking_password
booking-service-files internal-jwks.json=internal-jwks.json booking.jwk=booking.jwk
notification-service-env CONFIG_PASSWORD=config_password METRICS_PASSWORD=metrics_password MYSQL_PASSWORD=mysql_notification_password KAFKA_PASSWORD=kafka_notification_password RABBIT_PASSWORD=rabbit_notification_password S3_ACCESS_KEY=s3_access_key S3_SECRET_KEY=s3_secret_key SURGE_TICKET_QR_KEY=surge_ticket_qr_key
notification-service-files internal-jwks.json=internal-jwks.json notification.jwk=notification.jwk
gateway-env CONFIG_PASSWORD=config_password METRICS_PASSWORD=metrics_password REDIS_PASSWORD=redis_gateway_password
gateway-files gateway.jwk=gateway.jwk
smoke-env SURGE_ADMIN_PASSWORD=surge_admin_password
TABLE
}
