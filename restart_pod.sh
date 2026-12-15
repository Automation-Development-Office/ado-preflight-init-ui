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

# Installation workspaces (ISO, installer state, auth files under work/auth/) and managed tools
# survive replacement the same way. Defaults under ~/.local/state/ado-preflight-init/. Overrides:
#   ADO_PREFLIGHT_INSTALLATIONS_DIR  absolute path, or "none" to keep installations container-local
#   ADO_PREFLIGHT_INSTALL_TOOLS_DIR  absolute path, or "none" to keep tools container-local
#   ADO_PREFLIGHT_AUTH_DIR           absolute path, or "none" to keep credential-protection container-local
INSTALLATIONS_CONTAINER_DIR="/var/lib/ado-preflight/installations"
INSTALL_TOOLS_CONTAINER_DIR="/var/lib/ado-preflight/install-tools"
AUTH_CONTAINER_DIR="/var/lib/ado-preflight/auth"

# Emergency only: allow replacing a container that still has unpersisted installation data.
# Prefer scripts/migrate-install-workspace.sh first.
ADO_PREFLIGHT_ALLOW_DESTROY_INSTALL_WORKSPACE="${ADO_PREFLIGHT_ALLOW_DESTROY_INSTALL_WORKSPACE:-}"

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

print_build_identity() {
  local branch sha dirty
  if ! command -v git >/dev/null 2>&1 || ! git rev-parse --git-dir >/dev/null 2>&1; then
    echo "Build identity: (not a git checkout)"
    return 0
  fi
  branch="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo unknown)"
  sha="$(git rev-parse --short=12 HEAD 2>/dev/null || echo unknown)"
  if [[ -n "$(git status --porcelain 2>/dev/null || true)" ]]; then
    dirty="dirty"
  else
    dirty="clean"
  fi
  echo "Build identity: branch=${branch} commit=${sha} tree=${dirty}"
  echo "  (Git staging and commits stay under operator control — this script does not mutate Git.)"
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

installations_host_dir() {
  local requested="${ADO_PREFLIGHT_INSTALLATIONS_DIR:-}"
  case "${requested}" in
    none|NONE|off|OFF) return 0 ;;
    "") printf '%s\n' "${XDG_STATE_HOME:-${HOME}/.local/state}/ado-preflight-init/installations" ;;
    /*) printf '%s\n' "${requested}" ;;
    *)
      echo "ADO_PREFLIGHT_INSTALLATIONS_DIR must be an absolute path or \"none\" (got: ${requested})" >&2
      return 2
      ;;
  esac
}

install_tools_host_dir() {
  local requested="${ADO_PREFLIGHT_INSTALL_TOOLS_DIR:-}"
  case "${requested}" in
    none|NONE|off|OFF) return 0 ;;
    "") printf '%s\n' "${XDG_STATE_HOME:-${HOME}/.local/state}/ado-preflight-init/install-tools" ;;
    /*) printf '%s\n' "${requested}" ;;
    *)
      echo "ADO_PREFLIGHT_INSTALL_TOOLS_DIR must be an absolute path or \"none\" (got: ${requested})" >&2
      return 2
      ;;
  esac
}

# Credential-protection bind state (scrypt hash + adoptions). Never contains Vault plaintext.
auth_host_dir() {
  local requested="${ADO_PREFLIGHT_AUTH_DIR:-}"
  case "${requested}" in
    none|NONE|off|OFF) return 0 ;;
    "") printf '%s\n' "${XDG_STATE_HOME:-${HOME}/.local/state}/ado-preflight-init/auth" ;;
    /*) printf '%s\n' "${requested}" ;;
    *)
      echo "ADO_PREFLIGHT_AUTH_DIR must be an absolute path or \"none\" (got: ${requested})" >&2
      return 2
      ;;
  esac
}

# Rootless podman maps container root to this user and container group 0 to this user's primary
# group. The image user is 1001 in group 0, so a directory owned by this user with group rwx
# (0770) is writable from the container without relabeling or changing ownership. Owner-only
# 0700 is not compatible with that mapping: the container process runs as a different host UID.
# SELinux: this script already runs the container with label=disable on Fedora, so no :Z relabel
# is used (it would relabel a directory the operator owns).
prepare_history_dir() {
  local dir="$1"
  mkdir -p "${dir}"
  chmod 0770 "${dir}"
  local group members
  group="$(id -gn 2>/dev/null || true)"
  members="$(getent group "${group}" 2>/dev/null | cut -d: -f4 || true)"
  if [[ -n "${members}" && "${members}" != "$(id -un)" ]]; then
    echo "Note: run history in ${dir} is group-writable and your primary group \"${group}\" has other members (${members})." >&2
    echo "      Contents are redacted. If that is not acceptable, use a private primary group or set ADO_PREFLIGHT_HISTORY_DIR=none." >&2
  fi
}

# Same rootless mapping as history. Installation trees hold ISO, installer state and credentials —
# keep the shared-group warning louder. Do not chmod -R (would broaden modes on existing files).
prepare_install_state_dir() {
  local dir="$1"
  local label="$2"
  mkdir -p "${dir}"
  chmod 0770 "${dir}"
  local group members
  group="$(id -gn 2>/dev/null || true)"
  members="$(getent group "${group}" 2>/dev/null | cut -d: -f4 || true)"
  if [[ -n "${members}" && "${members}" != "$(id -un)" ]]; then
    echo "Warning: ${label} in ${dir} is group-writable (0770) for rootless Podman UID mapping." >&2
    echo "         Primary group \"${group}\" has other members (${members}). Prefer a private primary group." >&2
    echo "         Owner-only 0700 is not writable by container UID 1001 under rootless mapping." >&2
  fi
}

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

installations_mount_args() {
  local dir
  dir="$(installations_host_dir)" || return $?
  [[ -n "${dir}" ]] || return 0
  printf '%s\n' \
    "-v" "${dir}:${INSTALLATIONS_CONTAINER_DIR}" \
    "-e" "PREFLIGHT_ISO_DIR=${INSTALLATIONS_CONTAINER_DIR}" \
    "-e" "PREFLIGHT_ISO_PERSISTENT=true"
}

install_tools_mount_args() {
  local dir
  dir="$(install_tools_host_dir)" || return $?
  [[ -n "${dir}" ]] || return 0
  printf '%s\n' \
    "-v" "${dir}:${INSTALL_TOOLS_CONTAINER_DIR}" \
    "-e" "PREFLIGHT_TOOLS_DIR=${INSTALL_TOOLS_CONTAINER_DIR}"
}

# Restrictive host dir for credential-protection store. Same rootless 0770 mapping as other state.
# Application accepts 0700/0750/0770 (not world-writable) and writes store files as 0600.
# Do not chmod 0700 here — container UID 1001 (GID 0) needs group write under rootless mapping.
# Never prints hashes or tokens.
prepare_auth_dir() {
  local dir="$1"
  mkdir -p "${dir}"
  chmod 0770 "${dir}"
  local mode
  mode="$(stat -c '%a' "${dir}" 2>/dev/null || true)"
  if [[ "${mode}" != "770" ]]; then
    echo "Error: credential-protection auth dir ${dir} mode is ${mode:-unknown}; expected 770." >&2
    echo "       Rootless Podman (UID 1001 / GID 0) requires group-writable auth without world write." >&2
    return 1
  fi
  if [[ ! -r "${dir}" || ! -w "${dir}" || ! -x "${dir}" ]]; then
    echo "Error: credential-protection auth dir ${dir} is not readable/writable/executable by this user." >&2
    return 1
  fi
  # Reject symlink roots (application also refuses them).
  if [[ -L "${dir}" ]]; then
    echo "Error: credential-protection auth dir must not be a symbolic link: ${dir}" >&2
    return 1
  fi
  local group members
  group="$(id -gn 2>/dev/null || true)"
  members="$(getent group "${group}" 2>/dev/null | cut -d: -f4 || true)"
  if [[ -n "${members}" && "${members}" != "$(id -un)" ]]; then
    echo "Warning: credential-protection state in ${dir} is group-writable (0770) for rootless Podman." >&2
    echo "         Primary group \"${group}\" has other members (${members}). Prefer a private primary group." >&2
  fi
}

auth_mount_args() {
  local dir
  dir="$(auth_host_dir)" || return $?
  [[ -n "${dir}" ]] || return 0
  printf '%s\n' \
    "-v" "${dir}:${AUTH_CONTAINER_DIR}" \
    "-e" "PREFLIGHT_AUTH_DIR=${AUTH_CONTAINER_DIR}" \
    "-e" "ADO_PREFLIGHT_AUTH_DIR=${AUTH_CONTAINER_DIR}" \
    "-e" "PREFLIGHT_AUTH_PERSISTENT=true"
}

# True when a credential-protection.json exists (presence only — never reads contents).
host_has_credential_protection_store() {
  local dir="$1"
  [[ -n "${dir}" && -f "${dir}/credential-protection.json" ]]
}

container_credential_protection_paths() {
  podman exec "${NAME}" sh -c '
    for f in \
      /var/lib/ado-preflight/auth/credential-protection.json \
      /workspace/preflight-auth/credential-protection.json \
      /workspace/ado-preflight-auth/credential-protection.json
    do
      if [ -f "$f" ]; then printf "%s\n" "$f"; fi
    done
  ' 2>/dev/null || true
}

# Copy container-local protection state onto the host mount once. Never overwrite an existing host store.
migrate_container_auth_to_host() {
  local host_dir="$1"
  [[ -n "${host_dir}" ]] || return 0
  if ! podman container exists "${NAME}" >/dev/null 2>&1; then
    return 0
  fi
  if host_has_credential_protection_store "${host_dir}"; then
    return 0
  fi
  local src
  src="$(container_credential_protection_paths | head -1 || true)"
  [[ -n "${src}" ]] || return 0
  if container_mount_covers "${AUTH_CONTAINER_DIR}"; then
    # Already on a persistent mount; nothing to migrate from ephemeral paths.
    return 0
  fi
  echo "Migrating credential-protection store from container ${src} → ${host_dir} (presence only; contents not printed)."
  mkdir -p "${host_dir}"
  chmod 0770 "${host_dir}"
  local src_dir
  src_dir="$(dirname "${src}")"
  # Copy whole auth directory entries without clobbering newer host files.
  podman cp "${NAME}:${src_dir}/." "${host_dir}/" >/dev/null
  if ! host_has_credential_protection_store "${host_dir}"; then
    echo "Warning: credential-protection migration did not produce ${host_dir}/credential-protection.json." >&2
    echo "         Activate protection again after restart, or copy the store manually before replacing the container." >&2
    return 1
  fi
  echo "Credential-protection store migrated to host persistence (hashes/tokens not displayed)."
}

# True when the named container already bind-mounts destination path from the host.
container_mount_covers() {
  local dest="$1"
  podman inspect --format '{{range .Mounts}}{{.Destination}}{{"\n"}}{{end}}' "${NAME}" 2>/dev/null \
    | grep -qx "${dest}"
}

# Installation ids (iso-*) present under a host or container path. Names only — no secrets.
list_installation_ids_in() {
  local root="$1"
  [[ -d "${root}" ]] || return 0
  find "${root}" -mindepth 1 -maxdepth 1 -type d -name 'iso-*' -printf '%f\n' 2>/dev/null | sort
}

container_list_installation_ids() {
  podman exec "${NAME}" sh -c '
    for d in /var/lib/ado-preflight/installations /workspace/installations; do
      if [ -d "$d" ]; then find "$d" -mindepth 1 -maxdepth 1 -type d -name "iso-*" -printf "%f\n" 2>/dev/null; fi
    done
  ' 2>/dev/null | sort -u
}

container_has_managed_tools() {
  podman exec "${NAME}" sh -c '
    for d in /var/lib/ado-preflight/install-tools/managed /workspace/install-tools/managed; do
      if [ -d "$d" ] && [ -n "$(find "$d" -type f 2>/dev/null | head -1)" ]; then exit 0; fi
    done
    exit 1
  ' >/dev/null 2>&1
}

host_has_managed_tools() {
  local dir="$1"
  [[ -d "${dir}/managed" ]] || return 1
  [[ -n "$(find "${dir}/managed" -type f 2>/dev/null | head -1)" ]]
}

# Refuse to destroy a container that still holds installation workspaces, managed tools,
# or credential-protection state that are not already covered by host persistence mounts.
guard_unpersisted_install_workspace() {
  if ! podman container exists "${NAME}" >/dev/null 2>&1; then
    return 0
  fi
  if [[ "${ADO_PREFLIGHT_ALLOW_DESTROY_INSTALL_WORKSPACE}" == "true" ]]; then
    echo "Warning: ADO_PREFLIGHT_ALLOW_DESTROY_INSTALL_WORKSPACE=true — skipping unpersisted install guard." >&2
    return 0
  fi

  local host_iso host_tools host_auth
  host_iso="$(installations_host_dir)" || return $?
  host_tools="$(install_tools_host_dir)" || return $?
  host_auth="$(auth_host_dir)" || return $?

  local iso_mounted=0 tools_mounted=0 auth_mounted=0
  if container_mount_covers "${INSTALLATIONS_CONTAINER_DIR}"; then iso_mounted=1; fi
  if container_mount_covers "${INSTALL_TOOLS_CONTAINER_DIR}"; then tools_mounted=1; fi
  if container_mount_covers "${AUTH_CONTAINER_DIR}"; then auth_mounted=1; fi
  # Legacy /workspace bind for whole tree would also persist both; rare for this script.
  if container_mount_covers "/workspace"; then iso_mounted=1; tools_mounted=1; fi

  local -a container_ids=()
  local id
  while IFS= read -r id; do
    [[ -n "${id}" ]] || continue
    container_ids+=("${id}")
  done < <(container_list_installation_ids)

  local missing_ids=()
  if [[ "${#container_ids[@]}" -gt 0 && "${iso_mounted}" -eq 0 ]]; then
    if [[ -z "${host_iso}" ]]; then
      missing_ids=("${container_ids[@]}")
    else
      for id in "${container_ids[@]}"; do
        if [[ ! -f "${host_iso}/${id}/meta.json" ]]; then
          missing_ids+=("${id}")
        fi
      done
    fi
  fi

  local tools_at_risk=0
  if container_has_managed_tools && [[ "${tools_mounted}" -eq 0 ]]; then
    if [[ -z "${host_tools}" ]] || ! host_has_managed_tools "${host_tools}"; then
      tools_at_risk=1
    fi
  fi

  local auth_at_risk=0
  local container_auth_paths
  container_auth_paths="$(container_credential_protection_paths || true)"
  if [[ -n "${container_auth_paths}" && "${auth_mounted}" -eq 0 ]]; then
    if [[ -z "${host_auth}" ]]; then
      auth_at_risk=1
    elif ! host_has_credential_protection_store "${host_auth}"; then
      # Attempt one-time migration onto the host dir we are about to mount.
      if ! migrate_container_auth_to_host "${host_auth}"; then
        auth_at_risk=1
      fi
    fi
  fi

  if [[ "${#missing_ids[@]}" -eq 0 && "${tools_at_risk}" -eq 0 && "${auth_at_risk}" -eq 0 ]]; then
    if [[ "${#container_ids[@]}" -gt 0 && "${iso_mounted}" -eq 0 ]]; then
      echo "Install workspaces: host persistence already holds ${container_ids[*]} (container-local copy will be replaced)."
    fi
    return 0
  fi

  echo "Refusing to replace ${NAME}: unpersisted installation data would be lost." >&2
  echo >&2
  if [[ "${#missing_ids[@]}" -gt 0 ]]; then
    echo "Installation IDs still only inside the container (credentials not listed):" >&2
    for id in "${missing_ids[@]}"; do
      echo "  - ${id}" >&2
    done
  fi
  if [[ "${tools_at_risk}" -eq 1 ]]; then
    echo "Managed installation tools under the container are not on the host persistence directory." >&2
  fi
  if [[ "${auth_at_risk}" -eq 1 ]]; then
    echo "Credential-protection store exists only inside the container and is not on the host auth directory." >&2
    echo "Set ADO_PREFLIGHT_AUTH_DIR (default under ~/.local/state/ado-preflight-init/auth) and migrate," >&2
    echo "or copy credential-protection.json without overwriting an existing host store." >&2
    echo "(Hashes, passwords, and setup tokens are never printed by this script.)" >&2
  fi
  echo >&2
  echo "Migrate first (leaves the container running):" >&2
  echo "  ./scripts/migrate-install-workspace.sh" >&2
  echo "Then re-run ./restart_pod.sh." >&2
  echo "Emergency override only: ADO_PREFLIGHT_ALLOW_DESTROY_INSTALL_WORKSPACE=true ./restart_pod.sh" >&2
  return 1
}

# Post-start: confirm mounts and whether credential protection is active (no secrets).
validate_persistent_mounts_and_protection() {
  local url="$1"
  echo "---- Persistent mount check ----"
  podman inspect --format '{{range .Mounts}}{{.Destination}} <- {{.Source}}{{"\n"}}{{end}}' "${NAME}" \
    | sed -n '\#/var/lib/ado-preflight/#p'
  local auth_env
  auth_env="$(podman exec "${NAME}" printenv PREFLIGHT_AUTH_DIR 2>/dev/null || true)"
  if [[ -z "${auth_env}" ]]; then
    echo "Warning: PREFLIGHT_AUTH_DIR is unset inside the container — protection state may be ephemeral." >&2
  else
    echo "PREFLIGHT_AUTH_DIR=${auth_env}"
  fi
  local iso_env
  iso_env="$(podman exec "${NAME}" printenv PREFLIGHT_ISO_DIR 2>/dev/null || true)"
  if [[ -n "${iso_env}" ]]; then
    echo "PREFLIGHT_ISO_DIR=${iso_env}"
  fi
  local status_json
  status_json="$(curl -fsS "${url%/}/api/credential-protection/status" 2>/dev/null || true)"
  if [[ -z "${status_json}" ]]; then
    echo "Credential protection: status endpoint unreachable (server may still be starting)."
    return 0
  fi
  # Parse bound/state only — never print passwordHash or tokens.
  python3 - "${status_json}" <<'PY' 2>/dev/null || echo "Credential protection: status received (could not parse; secrets not printed)."
import json, sys
raw = sys.argv[1]
try:
    d = json.loads(raw)
except Exception:
    print("Credential protection: non-JSON status (secrets not printed).")
    raise SystemExit(0)
state = d.get("state") or ("bound" if d.get("bound") else "unknown")
bound = bool(d.get("bound"))
print(f"Credential protection: state={state} bound={str(bound).lower()}")
if not bound:
    print("  Action: issue a setup token (podman exec … node scripts/preflight-admin.mjs setup-token)")
    print("  then configure credential protection under Installation Security in Install OpenShift. Do not paste tokens into shared logs.")
else:
    print("  Protection is active; container replacement should retain the bind (host auth mount).")
PY
}

main() {
  cd "$(dirname "${BASH_SOURCE[0]}")"

  print_build_identity

  # Fail fast: never rebuild then discover we cannot replace the container safely.
  guard_unpersisted_install_workspace || exit $?

  # Catch frontend regressions (e.g. setIncludeSecrets) before tearing down a working container.
  if ! node ./scripts/check-retired-identifiers.mjs; then
    echo "Retired identifier check failed. Left the ${NAME} container running." >&2
    exit 1
  fi

  # Core Bootstrap execution gates (NFS chart readiness framework, Step 5/6 Continue/Run,
  # active-run sync, duplicate execution prevention). Mocked only — never starts Ansible.
  if ! node ./scripts/check-bootstrap-execution-gates.mjs; then
    echo "Bootstrap execution gate failed. Left the ${NAME} container running." >&2
    exit 1
  fi

  # Gitignored tarballs must still match collections/pinned-versions.json.
  # Downloaded pins: fetch-pinned-collections.sh. Local ADO rebuild pin: sync-local-collection-pins.mjs
  # (restart_pod.sh does not rebuild the ADO collection — a post-pin rebuild without sync fails here).
  if ! node ./scripts/verify-bundled-collections.mjs; then
    echo "Pinned collection check failed." >&2
    echo "  Downloaded artifacts: ./scripts/fetch-pinned-collections.sh (do not git add tar.gz)." >&2
    echo "  Local ADO rebuild: node ./scripts/sync-local-collection-pins.mjs (or ./scripts/rebuild-local-ado-collection.sh)." >&2
    echo "  Do not fetch an older published ADO tarball to 'fix' a local_rebuild pin mismatch." >&2
    exit 1
  fi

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

  # Re-check after a long build in case a new ISO appeared while we built.
  guard_unpersisted_install_workspace || exit $?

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
    # Mount for tools that pass an explicit path. Do NOT export KUBECONFIG —
    # under rootless Podman the bind-mount is often unreadable, and Helm then
    # fails on /tmp/kube/config before using OpenShift host/token from Ansible.
    KUBE_MOUNT=(-v "${HOME}/.kube/config:/tmp/kube/config:ro")
  fi

  # Run History — sanitized only. Installations and tools are separate mounts (sensitive).
  # /workspace stays container-local for Bootstrap scratch; ISO/tools use dedicated dirs.
  HISTORY_MOUNT=()
  history_dir="$(history_host_dir)" || exit $?
  if [[ -n "${history_dir}" ]]; then
    prepare_history_dir "${history_dir}"
    mapfile -t HISTORY_MOUNT < <(history_mount_args)
    echo "Run History: ${history_dir} (persists across container replacement)"
  else
    echo "Run History: container-local (ADO_PREFLIGHT_HISTORY_DIR=none). Lost when the container is replaced."
  fi

  INSTALLATIONS_MOUNT=()
  installations_dir="$(installations_host_dir)" || exit $?
  if [[ -n "${installations_dir}" ]]; then
    prepare_install_state_dir "${installations_dir}" "installation workspaces"
    mapfile -t INSTALLATIONS_MOUNT < <(installations_mount_args)
    echo "Installations: ${installations_dir} → ${INSTALLATIONS_CONTAINER_DIR} (PREFLIGHT_ISO_PERSISTENT=true)"
  else
    echo "Installations: container-local (ADO_PREFLIGHT_INSTALLATIONS_DIR=none). Lost when the container is replaced."
  fi

  INSTALL_TOOLS_MOUNT=()
  install_tools_dir="$(install_tools_host_dir)" || exit $?
  if [[ -n "${install_tools_dir}" ]]; then
    prepare_install_state_dir "${install_tools_dir}" "installation tools"
    mapfile -t INSTALL_TOOLS_MOUNT < <(install_tools_mount_args)
    echo "Install tools: ${install_tools_dir} → ${INSTALL_TOOLS_CONTAINER_DIR}"
  else
    echo "Install tools: container-local (ADO_PREFLIGHT_INSTALL_TOOLS_DIR=none). Lost when the container is replaced."
  fi

  AUTH_MOUNT=()
  auth_dir="$(auth_host_dir)" || exit $?
  if [[ -n "${auth_dir}" ]]; then
    prepare_auth_dir "${auth_dir}"
    mapfile -t AUTH_MOUNT < <(auth_mount_args)
    if host_has_credential_protection_store "${auth_dir}"; then
      echo "Credential protection: ${auth_dir} → ${AUTH_CONTAINER_DIR} (existing store retained; contents not printed)"
    else
      echo "Credential protection: ${auth_dir} → ${AUTH_CONTAINER_DIR} (empty — activate after start via setup-token + Step 1)"
    fi
  else
    echo "Credential protection: container-local (ADO_PREFLIGHT_AUTH_DIR=none). Lost when the container is replaced."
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
    -e AIRGAP_ARCHITECT_UI_URL="${AIRGAP_ARCHITECT_UI_URL:-}" \
    -e AIRGAP_ARCHITECT_SKIP_TLS_VERIFY="${AIRGAP_ARCHITECT_SKIP_TLS_VERIFY:-}" \
    -e ADO_PREFLIGHT_DEPLOY_OPENSHIFT_ENABLED="${ADO_PREFLIGHT_DEPLOY_OPENSHIFT_ENABLED:-true}" \
    "${apply_env[@]}" \
    "${HISTORY_MOUNT[@]}" \
    "${INSTALLATIONS_MOUNT[@]}" \
    "${INSTALL_TOOLS_MOUNT[@]}" \
    "${AUTH_MOUNT[@]}" \
    "${PODMAN_MOUNT[@]}" \
    "${KUBE_MOUNT[@]}" \
    -p "$(publish_spec)" \
    "localhost/${NAME}:latest"

  local url
  url="$(probe_url)"
  # Bounded readiness: tolerate connection-reset while Node is binding; require a successful
  # /api/ui-version JSON response before declaring ready (distinct from frontend render health).
  local ready=0
  local attempt
  local max_attempts="${ADO_PREFLIGHT_READY_ATTEMPTS:-60}"
  local ready_url="${url%/}/api/ui-version"
  for attempt in $(seq 1 "${max_attempts}"); do
    state="$(podman inspect --format '{{.State.Status}}' "${NAME}" 2>/dev/null || echo missing)"
    if [[ "${state}" == "exited" || "${state}" == "dead" || "${state}" == "missing" ]]; then
      echo "Container left ${state} during readiness (attempt ${attempt}/${max_attempts})." >&2
      break
    fi
    if [[ "${state}" == "running" ]]; then
      if curl -fsS -o /tmp/ado-preflight-ready.json --connect-timeout 2 --max-time 5 "${ready_url}" 2>/dev/null; then
        if python3 -c 'import json,sys; json.load(open("/tmp/ado-preflight-ready.json"))' 2>/dev/null; then
          ready=1
          break
        fi
      fi
    fi
    sleep 1
  done
  rm -f /tmp/ado-preflight-ready.json 2>/dev/null || true
  if [[ "${ready}" != "1" ]]; then
    echo "Preflight container ${NAME} did not become ready on port ${PORT} within ${max_attempts}s." >&2
    echo "Server readiness failed (connection reset / timeout is not success)." >&2
    podman inspect --format 'status={{.State.Status}} exit={{.State.ExitCode}} error={{.State.Error}}' "${NAME}" >&2 || true
    echo "----- container logs -----" >&2
    podman logs "${NAME}" >&2 || true
    podman rm -f "${NAME}" >/dev/null 2>&1 || true
    exit 1
  fi

  echo "Preflight UI: ${url} (server ready via /api/ui-version)"
  echo "Airgap Architect backend (AIRGAP_ARCHITECT_URL): ${AIRGAP_ARCHITECT_URL:-http://host.containers.internal:8081}"
  echo "Airgap Architect UI (AIRGAP_ARCHITECT_UI_URL): ${AIRGAP_ARCHITECT_UI_URL:-unset — Open Architect disabled until set}"
  echo "Note: backend and UI URLs are independent (different host/port is supported). Default lab backend publish is only a convenience, not the only supported layout."
  echo "Hub EE: baked at /opt/ado-ee/ado-ee.docker.tar — Push EE uses skopeo inside the pod (AAP admin password from the form)."
  echo "Note: server readiness ≠ React render health. Run production-app-smoke before relying on the UI."
  validate_persistent_mounts_and_protection "${url}"
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
fi
