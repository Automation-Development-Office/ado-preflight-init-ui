#!/usr/bin/env bash
# Fill vendor/ansible-wheels with the exact wheels the Ansible runtime lock pins, for a disconnected
# image build. Run it once on a host that can reach PyPI (or an internal mirror), then build with:
#
#   ADO_ANSIBLE_PIP_OFFLINE=true ./restart_pod.sh
#   # or: podman build --build-arg ANSIBLE_PIP_OFFLINE=true -f Containerfile .
#
# Every download is checked against the SHA-256 hashes in docker/ansible-runtime/requirements.txt, so
# the wheelhouse is byte-for-byte what a connected build would install. Wheels are for the image's
# Python (3.12) and glibc baseline (UBI9, manylinux_2_28 or older) on the chosen architecture.
#
#   ADO_WHEELHOUSE_ARCH=x86_64|aarch64   target architecture (default: this machine's)
#   PIP_INDEX_URL=https://mirror/simple  download from an internal PyPI mirror
#   ADO_WHEELHOUSE_PYTHON=python3        any Python with pip >= 22 (it only downloads)
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
ARCH="${ADO_WHEELHOUSE_ARCH:-$(uname -m)}"
case "${ARCH}" in
  x86_64|aarch64) ;;
  arm64) ARCH=aarch64 ;;
  *) echo "Unsupported architecture '${ARCH}' (use x86_64 or aarch64)." >&2; exit 1 ;;
esac
PY="${ADO_WHEELHOUSE_PYTHON:-python3}"
LOCK=docker/ansible-runtime/requirements.txt
OUT=vendor/ansible-wheels

[[ -s "${LOCK}" ]] || { echo "Missing ${LOCK}" >&2; exit 1; }
"${PY}" -m pip --version >/dev/null 2>&1 || { echo "${PY} has no pip." >&2; exit 1; }

mkdir -p "${OUT}"
find "${OUT}" -maxdepth 1 -type f -name '*.whl' -delete

platforms=()
for tag in manylinux_2_34 manylinux_2_28 manylinux_2_17 manylinux2014 manylinux_2_5 manylinux1; do
  platforms+=(--platform "${tag}_${ARCH}")
done

index_args=()
[[ -n "${PIP_INDEX_URL:-}" ]] && index_args=(--index-url "${PIP_INDEX_URL}")

echo "Downloading hash-checked wheels for CPython 3.12 / ${ARCH} into ${OUT} ..."
"${PY}" -m pip download \
  --require-hashes --no-deps --only-binary=:all: \
  --python-version 3.12 --implementation cp --abi cp312 \
  "${platforms[@]}" ${index_args[@]+"${index_args[@]}"} \
  -r "${LOCK}" -d "${OUT}"

count="$(find "${OUT}" -maxdepth 1 -type f -name '*.whl' | wc -l)"
pinned="$(grep -c '^[A-Za-z0-9_.-]*==' "${LOCK}")"
if [[ "${count}" -ne "${pinned}" ]]; then
  echo "Expected ${pinned} wheels from the lock, found ${count}." >&2
  exit 1
fi
echo "OK: ${count} wheels in ${OUT} ($(du -sh "${OUT}" | cut -f1)). Build with ADO_ANSIBLE_PIP_OFFLINE=true."
