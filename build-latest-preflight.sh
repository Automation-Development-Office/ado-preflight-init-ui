#!/usr/bin/env bash
set -euo pipefail
export TAG=latest
export IMG=ghcr.io/automation-development-office/ado-preflight-ui
NAMESPACE="${NAMESPACE:-ado-portal}"
DEPLOYMENT="${DEPLOYMENT:-ado-preflight-ui}"
CONTAINER="${CONTAINER:-preflight}"
OCP_CONTEXT="${OCP_CONTEXT:-ado-portal/api-ocp-prod-rhlab:6443/admin}"
# optional: rebuild local image first
# (cd ado-preflight-ui && ./restart_pod.sh)  # or: podman build -t localhost/ado-preflight-ui:latest -f Containerfile .
podman tag localhost/ado-preflight-ui:latest "${IMG}:${TAG}"
podman push --digestfile /tmp/ghcr-digest.txt "${IMG}:${TAG}" "docker://${IMG}:${TAG}"

