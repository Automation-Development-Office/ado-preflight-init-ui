#!/usr/bin/env bash
set -euo pipefail

TAG="${TAG:-latest}"
IMG="ghcr.io/automation-development-office/ado-preflight-ui"
LOCAL_IMG="localhost/ado-preflight-init:latest"

echo "=== Verifying local redesign image ==="
podman image exists "${LOCAL_IMG}"
podman image inspect "${LOCAL_IMG}" \
    --format 'Image: {{.Id}} Created: {{.Created}}'

echo "=== Tagging redesign image ==="
podman tag "${LOCAL_IMG}" "${IMG}:${TAG}"

echo "=== Pushing redesign to GHCR ==="
podman push --digestfile /tmp/ghcr-digest.txt \
    "${IMG}:${TAG}" "docker://${IMG}:${TAG}"

echo "=== Published successfully ==="
echo "Image: ${IMG}:${TAG}"
echo "Digest: $(cat /tmp/ghcr-digest.txt)"
