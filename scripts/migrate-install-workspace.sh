#!/usr/bin/env bash
# One-shot migration: copy installation workspaces and managed tools from a running
# Preflight Init container onto the host persistence directories used by restart_pod.sh.
#
# Leaves the container running. Does not rebuild, restart, generate an ISO, or start monitoring.
# Does not overwrite an existing installation id on the host.
#
# Usage:
#   ./scripts/migrate-install-workspace.sh
#   NAME=ado-preflight-init ./scripts/migrate-install-workspace.sh
#
set -euo pipefail

NAME="${NAME:-ado-preflight-init}"
PORT="${PORT:-8099}"
STATE_ROOT="${XDG_STATE_HOME:-${HOME}/.local/state}/ado-preflight-init"
HOST_ISO="${ADO_PREFLIGHT_INSTALLATIONS_DIR:-${STATE_ROOT}/installations}"
HOST_TOOLS="${ADO_PREFLIGHT_INSTALL_TOOLS_DIR:-${STATE_ROOT}/install-tools}"
# Free space required on the host filesystem that holds HOST_ISO (bytes). Default 8 GiB.
MIN_FREE_BYTES="${ADO_PREFLIGHT_MIGRATE_MIN_FREE_BYTES:-$((8 * 1024 * 1024 * 1024))}"

die() { echo "ERROR: $*" >&2; exit 1; }
log() { printf '==> %s\n' "$*"; }

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || die "$1 is required"
}

container_path_for_installations() {
  if podman exec "${NAME}" test -d /var/lib/ado-preflight/installations 2>/dev/null \
    && podman exec "${NAME}" sh -c 'ls -A /var/lib/ado-preflight/installations 2>/dev/null | grep -q .' 2>/dev/null; then
    printf '%s\n' /var/lib/ado-preflight/installations
    return 0
  fi
  if podman exec "${NAME}" test -d /workspace/installations 2>/dev/null; then
    printf '%s\n' /workspace/installations
    return 0
  fi
  return 1
}

container_path_for_tools() {
  if podman exec "${NAME}" test -d /var/lib/ado-preflight/install-tools 2>/dev/null \
    && podman exec "${NAME}" sh -c 'ls -A /var/lib/ado-preflight/install-tools 2>/dev/null | grep -q .' 2>/dev/null; then
    printf '%s\n' /var/lib/ado-preflight/install-tools
    return 0
  fi
  if podman exec "${NAME}" test -d /workspace/install-tools 2>/dev/null; then
    printf '%s\n' /workspace/install-tools
    return 0
  fi
  return 1
}

confirm_idle() {
  local base="http://127.0.0.1:${PORT}"
  if ! curl -fsS -o /dev/null "${base}/api/ui-version" 2>/dev/null; then
    log "UI on :${PORT} not reachable — skipping active-job API check (container filesystem copy still proceeds)."
    return 0
  fi
  local body
  body="$(curl -fsS "${base}/api/openshift-agent/iso/installations" 2>/dev/null || true)"
  if [[ -z "${body}" ]]; then
    log "Installations API unavailable — continuing with filesystem-only checks."
    return 0
  fi
  if printf '%s' "${body}" | grep -Eq '"state"[[:space:]]*:[[:space:]]*"(generating|queued)"'; then
    die "An ISO generation is still active. Wait for it to finish or cancel it, then re-run this script."
  fi
  if printf '%s' "${body}" | grep -Eq '"active"[[:space:]]*:[[:space:]]*true'; then
    die "Monitoring is active. Stop monitoring in the UI first, then re-run this script."
  fi
  log "No active ISO generation or monitoring reported by the API."
}

check_host_space() {
  local target="$1"
  mkdir -p "$(dirname "${target}")"
  local avail
  avail="$(df -B1 --output=avail "$(dirname "${target}")" | tail -1 | tr -d ' ')"
  [[ -n "${avail}" ]] || die "Could not read free space for ${target}"
  if (( avail < MIN_FREE_BYTES )); then
    die "Need at least ${MIN_FREE_BYTES} free bytes near ${target}; df reports ${avail}"
  fi
  log "Host free space near ${target}: ${avail} bytes (minimum ${MIN_FREE_BYTES})"
}

prepare_dest() {
  local dir="$1"
  mkdir -p "${dir}"
  chmod 0770 "${dir}"
  # Do not chmod -R: preserve modes from the container copy for nested files.
}

sha256_file() {
  sha256sum "$1" | awk '{print $1}'
}

copy_installation() {
  local src_root="$1"
  local id="$2"
  local dest="${HOST_ISO}/${id}"
  local src_tmp

  if [[ -e "${dest}" ]]; then
    die "Refusing to overwrite existing host installation ${dest}. Remove or rename it first."
  fi

  src_tmp="$(mktemp -d "${HOST_ISO}/.migrate-${id}.XXXXXX")"
  # podman cp copies the directory itself when the source ends without /.; use /. for contents.
  if ! podman cp "${NAME}:${src_root}/${id}/." "${src_tmp}/"; then
    rm -rf "${src_tmp}"
    die "podman cp failed for ${id}"
  fi

  [[ -f "${src_tmp}/meta.json" ]] || { rm -rf "${src_tmp}"; die "${id}: meta.json missing after copy"; }

  local iso_rel iso_src meta_bytes meta_sha host_sha host_bytes
  iso_rel="$(META_JSON="${src_tmp}/meta.json" python3 -c "import json,os; print(json.load(open(os.environ['META_JSON'])).get('iso',{}).get('relativePath') or '')")"
  if [[ -n "${iso_rel}" ]]; then
    iso_src="${src_tmp}/${iso_rel}"
    [[ -f "${iso_src}" ]] || { rm -rf "${src_tmp}"; die "${id}: ISO path from meta missing (${iso_rel})"; }
    meta_bytes="$(META_JSON="${src_tmp}/meta.json" python3 -c "import json,os; print(json.load(open(os.environ['META_JSON'])).get('iso',{}).get('bytes') or 0)")"
    meta_sha="$(META_JSON="${src_tmp}/meta.json" python3 -c "import json,os; print(json.load(open(os.environ['META_JSON'])).get('iso',{}).get('sha256') or '')")"
    host_bytes="$(stat -c '%s' "${iso_src}")"
    host_sha="$(sha256_file "${iso_src}")"
    if [[ "${meta_bytes}" != "0" && "${meta_bytes}" != "${host_bytes}" ]]; then
      rm -rf "${src_tmp}"
      die "${id}: ISO size mismatch meta=${meta_bytes} host=${host_bytes}"
    fi
    if [[ -n "${meta_sha}" && "${meta_sha}" != "${host_sha}" ]]; then
      rm -rf "${src_tmp}"
      die "${id}: ISO sha256 mismatch meta=${meta_sha} host=${host_sha}"
    fi
    log "${id}: ISO verified (${host_bytes} bytes, sha256=${host_sha})"
  else
    log "${id}: no ISO relativePath in meta (generation may be incomplete) — meta.json still copied"
  fi

  # Atomic publish
  mv "${src_tmp}" "${dest}"
  log "${id}: published to ${dest}"
}

copy_tools() {
  local src_root="$1"
  local staging
  if [[ -d "${HOST_TOOLS}/managed" ]] && [[ -n "$(find "${HOST_TOOLS}/managed" -type f 2>/dev/null | head -1)" ]]; then
    die "Host tools already present at ${HOST_TOOLS}/managed. Refusing to overwrite. Move them aside first."
  fi
  staging="$(mktemp -d "${HOST_TOOLS}/.migrate-tools.XXXXXX")"
  if ! podman cp "${NAME}:${src_root}/." "${staging}/"; then
    rm -rf "${staging}"
    die "podman cp failed for install-tools"
  fi
  local src_count host_count
  src_count="$(podman exec "${NAME}" sh -c "find '${src_root}' -type f 2>/dev/null | wc -l" | tr -d ' ')"
  host_count="$(find "${staging}" -type f 2>/dev/null | wc -l | tr -d ' ')"
  if [[ "${src_count}" != "${host_count}" ]]; then
    rm -rf "${staging}"
    die "Tools file count mismatch container=${src_count} host=${host_count}"
  fi
  # Merge into HOST_TOOLS without wiping unrelated empty dirs we created.
  shopt -s dotglob nullglob
  for item in "${staging}"/*; do
    local base
    base="$(basename "${item}")"
    if [[ -e "${HOST_TOOLS}/${base}" ]]; then
      rm -rf "${staging}"
      die "Refusing to overwrite ${HOST_TOOLS}/${base}"
    fi
    mv "${item}" "${HOST_TOOLS}/${base}"
  done
  shopt -u dotglob nullglob
  rm -rf "${staging}"
  log "Tools copied (${host_count} files) to ${HOST_TOOLS}"
}

verify_rootless_access() {
  # Confirm the image user (1001:0) can read the migrated trees via the same mapping
  # restart_pod.sh uses — without starting Preflight or touching ports 8080/8099.
  local img="localhost/${NAME}:latest"
  if ! podman image exists "${img}" >/dev/null 2>&1; then
    img="${NAME}:latest"
  fi
  if ! podman image exists "${img}" >/dev/null 2>&1; then
    log "Skipping rootless access probe (image ${NAME}:latest not found). restart_pod.sh will validate on start."
    return 0
  fi

  local iso_c="/var/lib/ado-preflight/installations"
  local tools_c="/var/lib/ado-preflight/install-tools"
  if ! podman run --rm \
    --user 1001:0 \
    --cap-drop=ALL \
    --security-opt no-new-privileges \
    --security-opt label=disable \
    -v "${HOST_ISO}:${iso_c}:ro" \
    -v "${HOST_TOOLS}:${tools_c}:ro" \
    "${img}" \
    sh -c '
      set -e
      id -u | grep -qx 1001
      for d in /var/lib/ado-preflight/installations/iso-*; do
        [ -d "$d" ] || continue
        test -r "$d/meta.json"
        if [ -d "$d/artifacts" ]; then
          for f in "$d"/artifacts/*.iso; do
            [ -e "$f" ] || continue
            test -r "$f"
          done
        fi
      done
      if [ -d /var/lib/ado-preflight/install-tools/managed ]; then
        find /var/lib/ado-preflight/install-tools/managed -type f | head -1 | grep -q .
      fi
      echo rootless-read-ok
    '; then
    die "Rootless UID 1001 could not read the migrated directories. Check ownership (host user) and mode 0770 on ${HOST_ISO} and ${HOST_TOOLS}."
  fi
  log "Rootless container UID 1001 can read migrated installations and tools."
}

main() {
  require_cmd podman
  require_cmd curl
  require_cmd python3
  require_cmd sha256sum
  require_cmd df
  require_cmd find

  case "${HOST_ISO}" in
    /*) ;;
    *) die "ADO_PREFLIGHT_INSTALLATIONS_DIR must be absolute (got ${HOST_ISO})" ;;
  esac
  case "${HOST_TOOLS}" in
    /*) ;;
    *) die "ADO_PREFLIGHT_INSTALL_TOOLS_DIR must be absolute (got ${HOST_TOOLS})" ;;
  esac

  podman container exists "${NAME}" >/dev/null 2>&1 || die "Container ${NAME} does not exist"
  local status
  status="$(podman inspect --format '{{.State.Status}}' "${NAME}")"
  [[ "${status}" == "running" ]] || die "Container ${NAME} is ${status}; start it before migrating"

  confirm_idle
  check_host_space "${HOST_ISO}"
  prepare_dest "${HOST_ISO}"
  prepare_dest "${HOST_TOOLS}"

  local src_iso src_tools
  src_iso="$(container_path_for_installations)" || die "No installations directory found in ${NAME}"
  src_tools="$(container_path_for_tools)" || log "No install-tools directory found — skipping tools copy"

  log "Source installations: ${NAME}:${src_iso}"
  local -a ids=()
  local id
  while IFS= read -r id; do
    [[ -n "${id}" ]] || continue
    ids+=("${id}")
  done < <(podman exec "${NAME}" find "${src_iso}" -mindepth 1 -maxdepth 1 -type d -name 'iso-*' -printf '%f\n' | sort)

  [[ "${#ids[@]}" -gt 0 ]] || die "No iso-* installation directories under ${src_iso}"

  log "Installation IDs to migrate (no credentials printed): ${ids[*]}"
  for id in "${ids[@]}"; do
    copy_installation "${src_iso}" "${id}"
  done

  if [[ -n "${src_tools:-}" ]]; then
    log "Source tools: ${NAME}:${src_tools}"
    copy_tools "${src_tools}"
  fi

  verify_rootless_access

  cat <<EOF

Migration complete. Container ${NAME} is still running.

Host installations: ${HOST_ISO}
Host tools:         ${HOST_TOOLS}

Next (operator-controlled):
  1. Git checkpoint when ready (you control staging/commits).
  2. ./restart_pod.sh
     — will mount these directories and set PREFLIGHT_ISO_PERSISTENT=true
  3. Post-restart verification:

curl -sS http://127.0.0.1:${PORT}/api/openshift-agent/iso/contract \\
  | python3 -c "import sys,json; d=json.load(sys.stdin); c=d.get('contract') or d; print('persistent=', c.get('persistent'))"

curl -sS http://127.0.0.1:${PORT}/api/openshift-agent/iso/installations \\
  | python3 -m json.tool | head -80

# Expect persistent true, your installation id(s), iso.ready true.
# Start monitoring only when you are ready — it does not auto-start after restart.

EOF
}

# Allow tests to source helpers without running main.
if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
fi
