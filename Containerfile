FROM registry.access.redhat.com/ubi9/nodejs-20 AS build
WORKDIR /opt/app-root/src
# This stage runs as UID 1001. COPY --chown so that user owns the tree (mode 0600
# host files would be unreadable if left root-owned). Do not chmod here: 1001 cannot
# change permissions on root-owned COPY layers.
COPY --chown=1001:0 package.json index.html README.md known-bugs.md ./
COPY --chown=1001:0 ado-logo-redhat.png ./
COPY --chown=1001:0 public ./public
# App.jsx imports ../git-tls.js, ../git-providers.js, and ../component-selection.js.
# In this stage the project root is /opt/app-root/src, and src/ is copied
# underneath it, so those files must sit next to package.json for relative imports.
COPY --chown=1001:0 git-tls.js ./git-tls.js
COPY --chown=1001:0 git-providers.js ./git-providers.js
COPY --chown=1001:0 component-selection.js ./component-selection.js
COPY --chown=1001:0 src ./src
# npm 10.8.2 in this image crashes on peer resolution (edgesOut). npm 11 does not.
# hash -r drops the shell's cached /usr/bin/npm from the line above.
RUN npm install -g npm@11 && hash -r && npm install && npm run build

# Runtime image: skopeo pushes a *baked-in* ADO EE archive to Hub (no host podman, no runtime internet).
# Contoller bootstrap logic lives in the infra-automation_development_office collection tarball — do not overlay
# bootstrap_controller tasks here. Only patch infra.aap_configuration for AAP 2.7 async.
FROM registry.access.redhat.com/ubi9/nodejs-20

USER 0

# sshpass: password SSH from the pod to standalone RHEL AAP install hosts
# (ansible.builtin + aap_setup_* with aap_setup_ssh_password).
#
# iputils: optional Node Connectivity Check (ICMP). Install from UBI/AppStream only
# (works for connected and disconnected image builds that already use those repos).
# Strip SUID/SGID and file capabilities so the binary stays unprivileged — ICMP then
# works only when the runtime policy already allows it (no NET_RAW / privileged / SCC changes).
#
# The system Python (python3 = 3.9) stays untouched: dnf and the build tools use it. Ansible runs in
# its own virtual environment on Python 3.12 (python3.12 and python3.12-pip come from UBI9 AppStream);
# see the "Ansible control-node runtime" block below.
RUN dnf install -y git python3 python3-pip python3.12 python3.12-pip skopeo gcc-c++ make python3-devel tar sshpass iputils libcap && \
    curl -fsSL https://mirror.openshift.com/pub/openshift-v4/x86_64/clients/ocp/stable/openshift-client-linux.tar.gz \
      | tar -xz -C /usr/local/bin oc kubectl && \
    curl -fsSL -o /usr/local/bin/helm \
      https://mirror.openshift.com/pub/openshift-v4/clients/helm/latest/helm-linux-amd64 && \
    chmod 0755 /usr/local/bin/helm && \
    helm version --short && \
    ping_bin="$(command -v ping)"; \
    test -n "$ping_bin" && test -x "$ping_bin"; \
    chmod a-s "$ping_bin"; \
    setcap -r "$ping_bin" 2>/dev/null || true; \
    python3 -c "import os,stat,sys; m=os.stat(sys.argv[1]).st_mode; \
      sys.exit(1 if (m & (stat.S_ISUID|stat.S_ISGID)) else 0)" "$ping_bin"; \
    caps="$(getcap "$ping_bin" 2>/dev/null || true)"; \
    test -z "$caps"; \
    dnf clean all

# --- Ansible control-node runtime -------------------------------------------------------------
# One dedicated virtual environment holds ansible-core and the Python modules the bundled
# collections import (kubernetes, jsonpatch, requests-oauthlib). Everything is pinned and hash-locked
# in docker/ansible-runtime/requirements.txt (see docker/ansible-runtime/README.md for how it was
# chosen and how to refresh it). Wheels only: nothing is compiled during the build.
#
# Connected build : pip downloads the locked wheels from PyPI, or from PIP_INDEX_URL when set
#                   (an internal mirror such as Nexus or Artifactory).
# Disconnected    : --build-arg ANSIBLE_PIP_OFFLINE=true installs only from vendor/ansible-wheels,
#                   filled once on a connected host by scripts/prepare-ansible-wheelhouse.sh.
ARG ANSIBLE_PIP_OFFLINE=false
ARG PIP_INDEX_URL=
ARG PIP_TRUSTED_HOST=
ENV ANSIBLE_VENV=/opt/ansible-venv

COPY docker/ansible-runtime/requirements.txt /opt/ansible-runtime/requirements.txt
COPY vendor/ansible-wheels /opt/ansible-wheels
RUN set -eux; \
    python3.12 -m venv "${ANSIBLE_VENV}"; \
    pip_args="--require-hashes --no-deps --only-binary=:all: --disable-pip-version-check --find-links /opt/ansible-wheels"; \
    if [ "${ANSIBLE_PIP_OFFLINE}" = "true" ]; then \
      pip_args="${pip_args} --no-index"; \
    else \
      if [ -n "${PIP_INDEX_URL}" ]; then pip_args="${pip_args} --index-url ${PIP_INDEX_URL}"; fi; \
      if [ -n "${PIP_TRUSTED_HOST}" ]; then pip_args="${pip_args} --trusted-host ${PIP_TRUSTED_HOST}"; fi; \
    fi; \
    "${ANSIBLE_VENV}/bin/pip" install ${pip_args} -r /opt/ansible-runtime/requirements.txt; \
    "${ANSIBLE_VENV}/bin/pip" check; \
    rm -rf /opt/ansible-wheels /root/.cache/pip

WORKDIR /opt/app-root/src

COPY package.json README.md known-bugs.md ./
COPY docs ./docs
COPY scripts/build-assistant-knowledge.py ./scripts/build-assistant-knowledge.py
COPY public/assistant-knowledge.json ./public/assistant-knowledge.json
RUN npm install -g npm@11 && hash -r && npm install --omit=dev

# From here on, ansible*, python3 and everything the server spawns resolve to the venv first. This is
# set after npm install so node-gyp keeps building with the system Python. ANSIBLE_COLLECTIONS_PATH,
# TLS settings and every other Ansible setting are unchanged.
ENV PATH="${ANSIBLE_VENV}/bin:${PATH}"

COPY server.js ./
COPY git-username.js git-tls.js git-providers.js collection-archive.js doc-paths.js verify-ssl.js log-redact.js simulation-workspace.js component-selection.js git-publish-review.js ./
# Full src/ tree for every server.js dynamic import and transitive ESM dependency
# (runHistoryStore, bootstrapRunStore, preflightVaultJson, …). Whitelisting a subset
# left history/vault APIs returning MODULE_NOT_FOUND while the frontend still shipped.
COPY src ./src
COPY scripts/check-server-modules.js ./scripts/check-server-modules.js
COPY scripts/check-docs-fresh.mjs ./scripts/check-docs-fresh.mjs
COPY scripts/verify-ansible-runtime.sh ./scripts/verify-ansible-runtime.sh
COPY scripts/preflight-admin.mjs ./scripts/preflight-admin.mjs
COPY docker/ansible-runtime/requirements.txt ./docker/ansible-runtime/requirements.txt
COPY deploy ./deploy
COPY --from=build /opt/app-root/src/dist ./dist
COPY examples ./examples

# Bust layer cache whenever baked infra-ado (or sibling) tarballs change. Same
# filename + podman cache previously kept shipping a stale collection after
# collections/infra-ado-*.tar.gz was replaced on the host.
ARG ADO_COLLECTIONS_SHA=unknown
RUN mkdir -p /opt/ado-collections && printf '%s\n' "${ADO_COLLECTIONS_SHA}" > /opt/ado-collections/.ado-collections.sha
COPY collections/ /opt/ado-collections/
# Pin file is committed (tarballs are gitignored). Fail the image if 4.0.0 is missing
# or a stale 3.5.0 archive is still present. Does not git-add binaries.
COPY collections/pinned-versions.json ./collections/pinned-versions.json
COPY scripts/verify-bundled-collections.mjs ./scripts/verify-bundled-collections.mjs

# Disconnected Hub EE source (prepared by restart_pod.sh / scripts/prepare-ado-ee-archive.sh).
COPY vendor/ado-ee.docker.tar /opt/ado-ee/ado-ee.docker.tar

# Only non-ado overlays: ansible.platform 2.7 rejects async on gateway authenticator roles.
COPY docker/gateway_authenticators_main.yml /opt/ado-ee/gateway_authenticators_main.yml
COPY docker/gateway_authenticator_maps_main.yml /opt/ado-ee/gateway_authenticator_maps_main.yml

RUN set -eux; \
    node scripts/check-server-modules.js; \
    ADO_COLLECTIONS_DIR=/opt/ado-collections node scripts/verify-bundled-collections.mjs; \
    bash scripts/verify-ansible-runtime.sh; \
    mkdir -p /workspace /var/lib/ado-preflight/history /opt/ado-collections/extracted /opt/ado-ee; \
    ado_archive="$(find /opt/ado-collections -maxdepth 1 -name 'infra-automation_development_office-*.tar.gz' | sort -V | tail -n 1)"; \
    if [ -n "$ado_archive" ]; then \
      tar -xzf "$ado_archive" -C /opt/ado-collections/extracted \
        roles docs meta plugins README.md 2>/dev/null \
        || tar -xzf "$ado_archive" -C /opt/ado-collections/extracted; \
    fi; \
    ADO_ASSISTANT_COLLECTIONS=/opt/ado-collections python3 scripts/build-assistant-knowledge.py; \
    ADO_ASSISTANT_COLLECTIONS=/opt/ado-collections node scripts/check-docs-fresh.mjs --image; \
    cp public/assistant-knowledge.json dist/assistant-knowledge.json; \
    test -s /opt/ado-ee/ado-ee.docker.tar; \
    test -s /opt/ado-ee/gateway_authenticators_main.yml; \
    test -s /opt/ado-ee/gateway_authenticator_maps_main.yml; \
    chown -R 1001:0 /workspace /var/lib/ado-preflight /opt/app-root/src /opt/ado-collections /opt/ado-ee; \
    chmod -R g+rwX /workspace /var/lib/ado-preflight /opt/app-root/src /opt/ado-collections /opt/ado-ee

USER 1001

EXPOSE 8080

ENV ADO_EE_DOCKER_ARCHIVE=/opt/ado-ee/ado-ee.docker.tar

CMD ["node", "server.js"]
