#!/usr/bin/env bash
# Deletes the kind cluster named by SURGE_KIND_CLUSTER (default surge), with everything in it (data included).
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

command -v kind > /dev/null 2>&1 || die "kind is not installed or not on the PATH"
kind delete cluster --name "$SURGE_KIND_CLUSTER"
