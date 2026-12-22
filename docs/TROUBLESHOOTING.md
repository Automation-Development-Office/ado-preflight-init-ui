# Troubleshooting index

Structured entries under `docs/troubleshooting/` are what ADO Assistant
searches first. Each file has an id, component, status, and keywords.
Status is `proposed`, `source-fixed`, `runtime-verified`, or `resolved`.
`resolved` is only used when the entry itself is the documented procedure,
or when a runtime check was actually recorded.

Documentation and ADO Assistant share this folder and
`public/assistant-knowledge.json` (built by `scripts/build-assistant-knowledge.py`).
Regenerate the Ansible `no_log` audit with `scripts/audit-collection-no-log.py`
before rebuilding the knowledge bundle when the sibling `ado` collection changes.

## By category

### Bootstrap Execution

| Entry | Status | Subject |
| --- | --- | --- |
| `preflight-collection-restart.md` | resolved | Pod runs the baked collection tarball |
| `preflight-controller-playbook-scm.md` | source-fixed | Controller playbook missing until Git publish / SCM sync |
| `preflight-openshift-virt-pruned.md` | source-fixed | Virt playbooks pruned from Bootstrap selection |

### AAP Controller / Gateway

| Entry | Status | Subject |
| --- | --- | --- |
| `aap-inventory-timeout.md` | source-fixed | Inventory organization lookup waited 10 seconds |
| `aap-galaxy-api-cache-stale.md` | source-fixed | Galaxy API cache stale dependency map |
| `controller-scm-credential.md` | source-fixed | Controller Source Control username matches Git |
| `scm-inventory-sync-vault.md` | source-fixed | Project inventory sync skips vaulted group_vars |

### OpenShift

| Entry | Status | Subject |
| --- | --- | --- |
| `ocp-wait-operator-namespace.md` | source-fixed | Jinja `namespace()` shadowed by a string variable |
| `ocp-namespace-csv-cleanup.md` | source-fixed | Namespace / CSV cleanup after absent |
| `openshift-oidc-keycloak-read.md` | source-fixed | OpenShift OIDC Keycloak TLS, realm, client, Configure OpenShift only TLS settings |
| `openshift-oidc-could-not-create-user.md` | source-fixed | Could not create user after Keycloak login |

### RHBK / Keycloak

| Entry | Status | Subject |
| --- | --- | --- |
| `rhbk-oauth-inherit-fields.md` | source-fixed | OAuth hostname leftover inherit |
| `rhbk-client-only-playbooks.md` | source-fixed | Client-only selection still generated playbooks |
| `rhbk-ldap-federation-blank-url.md` | source-fixed | LDAP federation blank URL |
| `ansible-no-log-overrides.md` | resolved | Collection-wide `no_log` diagnostic overrides |

### MinIO / OIDC

| Entry | Status | Subject |
| --- | --- | --- |
| `minio-oidc-keycloak-client.md` | resolved | MinIO OIDC fails creating Keycloak client (`rhbk_no_log`) |
| `minio-oidc-deployment-merge-patch.md` | source-fixed | MinIO OIDC JSON merge patch invalidates Deployment containers |
| `minio-oidc-empty-config-url.md` | source-fixed | Empty `MINIO_IDENTITY_OPENID_CONFIG_URL` / unexpected scheme found |

### TLS / certificate trust

| Entry | Status | Subject |
| --- | --- | --- |
| `tls-layers.md` | resolved | Independent TLS verification layers (matrix) |
| `git-tls.md` (TLS-001) | resolved | Contoller Git project sync vs Preflight Git TLS |
| `tls-002-galaxy-ssl.md` (TLS-002) | resolved | Galaxy / Hub SSL during Contoller project sync |
| `tls-003-ee-imagepull.md` (TLS-003) | resolved | EE ImagePullBackOff / OpenShift registry trust |

### Storage / Git / other apps

| Entry | Status | Subject |
| --- | --- | --- |
| `git-credential-clean-remote.md` | source-fixed | Remote URL without a token; credential file |
| `gitlab-saml-username.md` | source-fixed | GitLab account name plus a personal access token |
| `gitlab-unused-keycloak-client.md` | source-fixed | Unused GitLab Keycloak client |
| `grafana-postgres.md` | source-fixed | SQLite default, PostgreSQL, and data reset |
| `grafana-absent-namespace-stuck.md` | source-fixed | Grafana absent Terminating namespace |
| `grafana-oidc-inherit-fields.md` | source-fixed | Grafana OIDC Keycloak connection was locked or incomplete |
| `grafana-vars-plaintext-secrets.md` | source-fixed | Grafana generate credential gate on vars_grafana.yml |
| `bookstack-oidc-empty-secret.md` | source-fixed | BookStack OIDC empty secret |
| `devspaces-samples-dashboard.md` | source-fixed | Dashboard samples and GitOps export limits |

Do not store passwords, tokens, private keys, or live environment values in
these files. Commands in an entry are the ones that were documented with the
fix. The assistant copies those commands. It does not invent new ones.

Pod terminal, in the bootstrap clone, when a remote URL contains a token:

```text
git status
git remote -v
git remote set-url origin https://<host>/<group>/<repo>.git
```

Use the real host, group, and repo. Do not put the token in the URL.
