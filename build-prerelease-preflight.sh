set -euo pipefail

TAG=5.0.3-prerelease
IMG=ghcr.io/automation-development-office/ado-preflight-ui
SOURCE=localhost/ado-preflight-init:latest

echo "===== VERIFY REDESIGN IMAGE ====="
podman image exists "$SOURCE"

echo "===== TAG PRERELEASE ====="
podman tag "$SOURCE" "${IMG}:${TAG}"

echo "===== PUSH TO GHCR ====="
podman push \
  --digestfile /tmp/ado-preflight-prerelease-digest.txt \
  "${IMG}:${TAG}" \
  "docker://${IMG}:${TAG}"

echo "===== VERIFY ====="
cat /tmp/ado-preflight-prerelease-digest.txt

echo "Published: ${IMG}:${TAG}"
echo "Original OpenShift Preflight untouched."
echo "Local redesign container untouched."
