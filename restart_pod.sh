#!/usr/bin/env bash
# Redesign pod only. The original ado-preflight-ui container and port 8080 stay as they are.
# This pod runs on the Fedora host so /workspace exists inside the container.
# No host podman socket. No runtime internet for EE push — only Hub on the lab network.
set -euo pipefail

PORT="${PORT:-8099}"
NAME="${NAME:-ado-preflight-init}"

# Host publish address. Empty publishes on every interface (localhost and the
# machine's other addresses), which is the historical -p PORT:8080 behavior.
# Set BIND_ADDR=127.0.0.1 to publish on localhost only.
# Inside the container the server still listens on 8080.
BIND_ADDR="${BIND_ADDR:-}"

# Run History lives on the host so it survives container replacement (every rebuild replaces
# the container). Default: ~/.local/state/ado-preflight-init/history, outside this repository.
# Set ADO_PREFLIGHT_HISTORY_DIR to another absolute path, or to "none" to keep history inside
# the container only (it is then lost on every rebuild). Only sanitized history is stored there:
# logs, redacted config, result and metadata. Never the working directory, vault files or kubeconfig.
HISTORY_CONTAINER_DIR="/var/lib/ado-preflight/history"

listeners_on_port() {
  local port="$1"
  if ! command -v ss >/dev/null 2>&1; then
    echo "ss is required to check whether port ${port} is free" >&2
    return 2
  fi
  ss -tlnp 2>/dev/null | awk -v p=":${port}" '$4 ~ p"$" {print}'
}

stop_named_container() {
  if podman container exists "${NAME}" >/dev/null 2>&1; then
    podman rm -f "${NAME}"
  fi
}

assert_port_free() {
  local port="$1"
  local lines
  lines="$(listeners_on_port "${port}")" || return $?
  if [[ -n "${lines}" ]]; then
    echo "Port ${port} is already in use. The ${NAME} container was not started." >&2
    echo "Another process owns this port. Preflight will not stop it." >&2
    echo "${lines}" >&2
    return 1
  fi
}

# Empty BIND_ADDR publishes on all host interfaces. A set value publishes on that address only.
publish_spec() {
  if [[ -n "${BIND_ADDR}" ]]; then
    printf '%s\n' "${BIND_ADDR}:${PORT}:8080"
  else
    printf '%s\n' "${PORT}:8080"
  fi
}

# 127.0.0.1 reaches an all-interfaces publish. A specific bind address is probed there.
probe_url() {
  local host="127.0.0.1"
  if [[ -n "${BIND_ADDR}" && "${BIND_ADDR}" != "0.0.0.0" ]]; then
    host="${BIND_ADDR}"
  fi
  printf 'http://%s:%s/\n' "${host}" "${PORT}"
}

# Prints the host history directory, or nothing when persistence is disabled.
history_host_dir() {
  local requested="${ADO_PREFLIGHT_HISTORY_DIR:-}"
  case "${requested}" in
    none|NONE|off|OFF) return 0 ;;
    "") printf '%s\n' "${XDG_STATE_HOME:-${HOME}/.local/state}/ado-preflight-init/history" ;;
    /*) printf '%s\n' "${requested}" ;;
    *)
      echo "ADO_PREFLIGHT_HISTORY_DIR must be an absolute path or \"none\" (got: ${requested})" >&2
      return 2
      ;;
  esac
}

# Rootless podman maps container root to this user and container group 0 to this user's primary
# group. The image user is 1001 in group 0, so a directory owned by this user with group rwx
# (0770) is writable from the container without relabeling or changing ownership. Files the
# container creates are group read/write, so this user can still read and delete them.
# SELinux: this script already runs the container with label=disable on Fedora, so no :Z relabel
# is used (it would relabel a directory the operator owns).
prepare_history_dir() {
  local dir="$1"
  mkdir -p "${dir}"
  chmod 0770 "${dir}"
  # Group access is what lets the container user write here, so say so when the group is shared.
  local group members
  group="$(id -gn 2>/dev/null || true)"
  members="$(getent group "${group}" 2>/dev/null | cut -d: -f4 || true)"
  if [[ -n "${members}" && "${members}" != "$(id -un)" ]]; then
    echo "Note: run history in ${dir} is group-writable and your primary group \"${group}\" has other members (${members})." >&2
    echo "      Contents are redacted. If that is not acceptable, use a private primary group or set ADO_PREFLIGHT_HISTORY_DIR=none." >&2
  fi
}

# Prints "-v host:container -e ..." arguments, one per line, or nothing when disabled.
history_mount_args() {
  local dir
  dir="$(history_host_dir)" || return $?
  [[ -n "${dir}" ]] || return 0
  printf '%s\n' \
    "-v" "${dir}:${HISTORY_CONTAINER_DIR}" \
    "-e" "ADO_PREFLIGHT_HISTORY_ROOT=${HISTORY_CONTAINER_DIR}" \
    "-e" "ADO_PREFLIGHT_HISTORY_PERSISTENT=true" \
    "-e" "ADO_PREFLIGHT_HISTORY_GROUP_ACCESS=true"
}

main() {
  cd "$(dirname "${BASH_SOURCE[0]}")"

  bash ./scripts/prepare-ado-ee-archive.sh

  mkdir -p docs/knowledge-sources
  if [[ -f ../ado/AGENTS.md ]]; then
    cp ../ado/AGENTS.md docs/knowledge-sources/AGENTS.md
  fi
  if [[ -f ../ado/docs/ADO_DEVELOPMENT_MODEL.md ]]; then
    cp ../ado/docs/ADO_DEVELOPMENT_MODEL.md docs/knowledge-sources/ADO_DEVELOPMENT_MODEL.md
  fi

  # Regenerate component docs and the Assistant bundle from this source tree and the
  # collection tarball, then fail on stale docs or broken links. Nothing is left to run by hand.
  if ! bash ./scripts/docs-sync.sh; then
    echo "Documentation check failed. Left the ${NAME} container running." >&2
    exit 1
  fi

  # Build before replacing the running container. A failed build leaves it up.
  # Fedora SELinux: rootless podman needs label=disable or RUN fails with
  # "cannot apply additional memory protection after relocation"
  # Ansible runtime wheels (see docker/ansible-runtime/README.md). Connected builds need nothing;
  # an internal PyPI mirror or a pre-filled vendor/ansible-wheels (disconnected) is opt-in.
  local pip_build_args=()
  if [[ -n "${ADO_PIP_INDEX_URL:-}" ]]; then
    pip_build_args+=(--build-arg "PIP_INDEX_URL=${ADO_PIP_INDEX_URL}")
  fi
  if [[ -n "${ADO_PIP_TRUSTED_HOST:-}" ]]; then
    pip_build_args+=(--build-arg "PIP_TRUSTED_HOST=${ADO_PIP_TRUSTED_HOST}")
  fi
  if [[ "${ADO_ANSIBLE_PIP_OFFLINE:-}" == "true" ]]; then
    pip_build_args+=(--build-arg "ANSIBLE_PIP_OFFLINE=true")
  fi
  if ! podman build --security-opt label=disable --network=host ${pip_build_args[@]+"${pip_build_args[@]}"} -t "${NAME}:latest" -f Containerfile .; then
    echo "Image build failed. Left the ${NAME} container running." >&2
    exit 1
  fi

  local state="missing"
  if podman container exists "${NAME}" >/dev/null 2>&1; then
    state="$(podman inspect --format '{{.State.Status}}' "${NAME}" 2>/dev/null || echo missing)"
  fi
  local listeners=""
  listeners="$(listeners_on_port "${PORT}")" || exit $?
  if [[ -n "${listeners}" && "${state}" != "running" ]]; then
    echo "Port ${PORT} is already in use. The ${NAME} container was not started." >&2
    echo "Another process owns this port. Preflight will not stop it." >&2
    echo "${listeners}" >&2
    exit 1
  fi

  stop_named_container
  assert_port_free "${PORT}"

  PODMAN_MOUNT=()
  if [[ -n "${XDG_RUNTIME_DIR:-}" && -S "${XDG_RUNTIME_DIR}/podman/podman.sock" ]]; then
    PODMAN_MOUNT=(-v "${XDG_RUNTIME_DIR}/podman/podman.sock:${XDG_RUNTIME_DIR}/podman/podman.sock")
  fi

  KUBE_MOUNT=()
  if [[ -f "${HOME}/.kube/config" ]]; then
    KUBE_MOUNT=(-v "${HOME}/.kube/config:/tmp/kube/config:ro" -e "KUBECONFIG=/tmp/kube/config")
  fi

  # Run History is bind-mounted from the host (see history_host_dir) so it survives container
  # replacement. /workspace stays on the container filesystem: it holds working directories,
  # generated repos and per-run scratch files that must not be persisted. `podman rm` / this
  # script's recreate resets /workspace by design.
  HISTORY_MOUNT=()
  history_dir="$(history_host_dir)" || exit $?
  if [[ -n "${history_dir}" ]]; then
    prepare_history_dir "${history_dir}"
    mapfile -t HISTORY_MOUNT < <(history_mount_args)
    echo "Run History: ${history_dir} (persists across container replacement)"
  else
    echo "Run History: container-local (ADO_PREFLIGHT_HISTORY_DIR=none). Lost when the container is replaced."
  fi

  # No --rm: a crash must leave logs we can print. The next run removes this name.
  # Cap-drop + no-new-privileges mirror OpenShift restricted-v2 locally.
  # Image USER 1001 remains; do not hardcode --user (OpenShift uses arbitrary UIDs).
  # label=disable is Fedora rootless SELinux for this host only — not an OCP setting.
  # Contoller Apply live gate (default off). Set ADO_PREFLIGHT_ALLOW_CONTROLLER_APPLY=true
  # only for an approved Apply AAP Configuration test, then restart without it.
  local allow_controller_apply="${ADO_PREFLIGHT_ALLOW_CONTROLLER_APPLY:-}"
  local apply_env=()
  if [[ -n "${allow_controller_apply}" ]]; then
    apply_env=(-e "ADO_PREFLIGHT_ALLOW_CONTROLLER_APPLY=${allow_controller_apply}")
  fi

  # /run/ado-vault is a memory-backed tmpfs: temporary Vault password files live only there
  # (never under /workspace, never on disk) and vanish when the container is replaced.
  # No uid=/gid= option: older podman rejects it. The mount is root:root 0770 and the image
  # user is 1001 in group 0, so the server can create its own 0700 run directories in it.
  podman run -d \
    --name "${NAME}" \
    --cap-drop=ALL \
    --security-opt no-new-privileges \
    --security-opt label=disable \
    --add-host=host.containers.internal:host-gateway \
    --tmpfs /run/ado-vault:rw,noexec,nosuid,nodev,size=1m,mode=0770 \
    -e AIRGAP_ARCHITECT_URL="${AIRGAP_ARCHITECT_URL:-http://host.containers.internal:8081}" \
    -e ADO_PREFLIGHT_DEPLOY_OPENSHIFT_ENABLED="${ADO_PREFLIGHT_DEPLOY_OPENSHIFT_ENABLED:-true}" \
    "${apply_env[@]}" \
    "${HISTORY_MOUNT[@]}" \
    "${PODMAN_MOUNT[@]}" \
    "${KUBE_MOUNT[@]}" \
    -p "$(publish_spec)" \
    "localhost/${NAME}:latest"

  local url
  url="$(probe_url)"
  ready=0
  for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
    state="$(podman inspect --format '{{.State.Status}}' "${NAME}" 2>/dev/null || echo missing)"
    if [[ "${state}" == "running" ]]; then
      if curl -fsS -o /dev/null "${url}"; then
        ready=1
        break
      fi
    elif [[ "${state}" == "exited" || "${state}" == "dead" || "${state}" == "missing" ]]; then
      break
    fi
    sleep 1
  done
  if [[ "${ready}" != "1" ]]; then
    echo "Preflight container ${NAME} did not stay up on port ${PORT}." >&2
    podman inspect --format 'status={{.State.Status}} exit={{.State.ExitCode}} error={{.State.Error}}' "${NAME}" >&2 || true
    echo "----- container logs -----" >&2
    podman logs "${NAME}" >&2 || true
    podman rm -f "${NAME}" >/dev/null 2>&1 || true
    exit 1
  fi

  echo "Preflight UI: ${url}"
  echo "Airgap companion: ${AIRGAP_ARCHITECT_URL:-http://host.containers.internal:8081} (host :8081)"
  echo "Hub EE: baked at /opt/ado-ee/ado-ee.docker.tar — Push EE uses skopeo inside the pod (AAP admin password from the form)."
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
fi
