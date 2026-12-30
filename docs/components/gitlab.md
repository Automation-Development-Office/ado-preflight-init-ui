---
title: GitLab
component: gitlab
keywords: gitlab, gitlab_install, install_gitlab, ocp_routes, openshift, standalone / rhel
---

# GitLab
<!-- help-id: component.gitlab -->

Installs GitLab on OpenShift with the GitLab Operator or on a RHEL host.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** GitLab (`gitlab`)
- **Type:** Catalog component · Step 4 category **Applications**
- **Offered under:** OpenShift, Standalone / RHEL
- **Readiness badge:** **Ready / Attention Needed** — a required-field validator exists. The Step 4 badge shows **Attention Needed** until the required fields below are filled, then **Ready**.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Select **GitLab** to deploy GitLab through ADO. On OpenShift the `gitlab_install` role installs GitLab with the GitLab Operator. The compact form asks for operator and chart versions, hostname, root password, storage class and capacity, object storage, and TLS. PostgreSQL, Redis, and image overrides stay under **Advanced Configuration**. The standalone target uses `install_gitlab`.

**Operator version** defaults to **Latest**. Opening the form reads the catalogs, channels, and versions configured on your cluster, including mirrored catalogs. **Discover Versions** reads them again. Choosing a specific version pins it with manual InstallPlan approval, and ADO approves only the plan for that version. An installed operator is shown read-only and kept. If discovery fails, Preflight shows the reason and you can type a version. An unreachable or starting catalog is reported separately from a catalog that does not offer GitLab.

**Chart version** is a separate choice. One operator can support both 9.x and 10.x charts. Before the operator is installed, the catalog shows at most one example chart. The verified list comes from the installed operator. Automatic selection uses the newest supported chart and never falls back to an older one.

**Install Operator Only** under **Advanced Configuration** stops after the operator is ready and reports its charts. It hides application settings and keeps any values you entered. Return to the same form and select **Continue to GitLab settings** to finish.

The readiness badge shows **Ready for discovery** while the chart is unresolved, **Ready for operator install** in operator-only mode, and **Ready for GitLab install** when the chart is known and its settings are complete. **Ready for discovery** does not block the run.

| Chart | Upstream GitLab | ADO-supported configuration for new installs |
| --- | --- | --- |
| 10.x (GitLab 19) | Requires external dependencies. PostgreSQL 17.x–18.x. | Managed PostgreSQL 18, Redis, and existing S3 storage |
| 9.x (GitLab 18) | Supports bundled PostgreSQL, Redis, and MinIO, or external services. PostgreSQL 16.5–17.x. | External dependencies only: managed PostgreSQL 16, Redis, and existing S3 storage. ADO disables the bundled services because their images are outdated or no longer published. |

PostgreSQL ranges come from the [GitLab installation requirements](https://docs.gitlab.com/install/requirements/#postgresql). For an external database, create database `gitlabhq_production` and user `gitlab` first. ADO checks the server version before creating dependencies. Every rerun checks an existing database again and stops before reconciliation if its version is unsupported. Upgrade or replace that database outside ADO. New managed databases always get a version the resolved chart supports. Existing databases, volumes, and credentials are kept and never upgraded or reset by ADO.

The root password applies only to a new install. Reruns keep the existing credentials.

The 9.x path was validated by rendering charts 9.0.0 and 9.11.4 with Helm and has not been run on a live cluster. Older 9.x installs keep their bundled dependencies. GitLab describes OLM installation as experimental and does not support issues with instances deployed that way.

**Gitaly storage class** holds Git repositories. Choose block storage or another filesystem with reliable POSIX file locking. GitLab does not support Gitaly on NFS, so Preflight warns when discovery finds that the chosen or default class is NFS, and ADO stops before creating dependencies. **Allow NFS for Gitaly** below that field is an opt-in override for testing (see [Known issues](#known-issues)). PostgreSQL and Redis can use a different class, including NFS, under **Advanced Configuration**. An empty field uses the existing Gitaly volume or the cluster default. Existing volumes keep their class. ADO does not provision storage.

**Object storage** is required for a new install and must come from an existing S3-compatible service. A persistent volume StorageClass does not replace S3. GitLab consumes object storage and does not deploy or manage it.

- Enter the endpoint URL, region, access key, and secret key. Bucket names and path-style addressing are under **Buckets and connection options**.
- The S3 fields appear and become required once the chart is known. Until then they are collapsed under **Enter S3 settings now**.
- With an unresolved automatic chart you may leave S3 empty. ADO then checks after resolving the chart and stops before creating dependencies if S3 is needed.
- **Test Connection** is a read-only check of the endpoint, keys, and buckets.
- **Skip TLS certificate verification** below the S3 endpoint is off by default. It keeps HTTPS and skips verification for Test Connection, the bucket check, the registry, and backups. GitLab object storage (Rails and Workhorse) has no supported skip option and still verifies the certificate. It does not affect OpenShift API or GitLab Route TLS.
- **Trusted S3 CA certificate** is the supported way to use a private or self-signed S3 certificate. Test Connection, the bucket check, and all GitLab S3 connections trust it. ADO stores it in ConfigMap `gitlab-s3-ca` and keeps it on reruns.
- Buckets must already exist unless you select **Allow ADO to create missing buckets**.
- GitLab uses any S3-compatible service through the endpoint and keys you enter. The service must be running before GitLab is installed.
- **Configure different object storage** opens the S3 fields for an installed GitLab. **Test Connection** then checks the new endpoint, and you can save the settings even if the old endpoint is down.
  - **Verified unused installation**: GitLab is `Preparing`, has never recorded a deployed version, uses the database created with it, and has no application workloads or repository volumes. Select **Authorize replacing the installed object storage**. ADO validates the new storage, writes new Secrets, and switches GitLab to them. Old Secrets, buckets, and data are kept.
  - **Installation may contain data** or **Data state unknown**: you can test and save settings, but ADO will not apply them. An administrator must migrate the storage outside ADO.
- When discovery finds an installed GitLab, Preflight checks its health, its object storage Secrets, and the S3 connection. Credentials stay on the server.
  - Healthy GitLab with working storage: ADO preserves the configuration by default. Open **Existing connection details** to see the endpoint, Secrets, and buckets, and select **Test Connection** to check again.
  - Missing connection Secret or no storage configured: the S3 fields appear. Enter the settings GitLab used before. ADO creates only the missing Secrets.
  - Unavailable S3 or a broken Secret: Preflight reports **S3 dependency failed**. ADO checks again during the run and stops before changing dependencies if storage still fails.
  - Incomplete or unhealthy GitLab with working storage: Preflight reports **GitLab install incomplete** and the run resumes the install.
  - Cluster-internal endpoints and connections without static keys show **Storage not verified**.
- Without discovery, **Keep the object storage of an already installed GitLab** preserves an existing deployment's endpoint, credentials, buckets, and data, including MinIO resources created by older releases.

GitLab is served through OpenShift Routes. On chart 10, ADO disables the chart's default Gateway API and Envoy and enables Ingress, which OpenShift turns into Routes. No extra ingress controller or Gateway API CRDs are needed. The chart's GitLab Agent Server uses `kas.<domain>`, beside `registry.<domain>`. This was verified by rendering charts 9.x and 10.x with Helm and has not been verified on a live cluster.

**TLS** defaults to the OpenShift ingress certificate. cert-manager, an existing TLS Secret, and a manual certificate are explicit alternatives. **Discover issuers and TLS secrets** lists available issuers. ADO does not select cert-manager just because it is installed.

Managed PostgreSQL and Redis are the defaults. **Chart version** defaults to automatic discovery. An existing GitLab keeps its installed chart version, PVCs, Secrets, and endpoints.

## Prerequisites

- OpenShift API URL and token (Step 3 OpenShift tab), and a cluster catalog that offers the GitLab Operator.
- A root password.
- A StorageClass suitable for Gitaly (see [storage_class](storage_class.md)). NFS classes are rejected for Gitaly unless **Allow NFS for Gitaly** is selected.
- An existing S3-compatible object storage service for new installs.
- For disconnected clusters, mirrored GitLab Operator, chart, and workload images. Configurable image fields do not by themselves provide disconnected support.
- Secrets are encrypted with the vault password from Step 1.

<!-- generated:begin required-fields -->
## Required fields

With the default form values the Step 4 validator reports these fields as missing (**Attention Needed**).
Enabling options can add more; the badge always lists the current gaps.

- Root password
<!-- generated:end required-fields -->

<!-- generated:begin field-reference -->
## Field reference

Labelled inputs on this component's form, with the help text the UI shows next to them and the form default.

| Field | Preflight JSON path | Default | Required now | Help shown in the UI |
| --- | --- | --- | --- | --- |
| Root password | `component_config.gitlab.root_password` | — (secret; never shown) | No | Initial GitLab root (web UI) password written to the gitlab-root-password-secret and vault_gitlab.yml. |
| Storage capacity | `component_config.gitlab.storage_size` | `50Gi` | No | Gitaly persistent volume size. Default: 50Gi. Existing volumes are preserved. |
| S3 endpoint URL | `component_config.gitlab.object_storage_endpoint` | — | No | Full URL of the existing S3-compatible service, including the port when it is not 80 or 443. |
| S3 region | `component_config.gitlab.object_storage_region` | `us-east-1` | No | — |
| S3 access key | `component_config.gitlab.object_storage_access_key` | — (secret; never shown) | No | — |
| S3 secret key | `component_config.gitlab.object_storage_secret_key` | — (secret; never shown) | No | — |
| Artifacts bucket | `component_config.gitlab.object_storage_buckets.artifacts` | — | No | — |
| LFS bucket | `component_config.gitlab.object_storage_buckets.lfs` | — | No | — |
| Uploads bucket | `component_config.gitlab.object_storage_buckets.uploads` | — | No | — |
| Packages bucket | `component_config.gitlab.object_storage_buckets.packages` | — | No | — |
| Registry bucket | `component_config.gitlab.object_storage_buckets.registry` | — | No | — |
| Backups bucket | `component_config.gitlab.object_storage_buckets.backups` | — | No | — |
| Temporary backup bucket | `component_config.gitlab.object_storage_buckets.tmp` | — | No | — |
| Issuer kind | `component_config.gitlab.tls_issuer_kind` | `ClusterIssuer` | No | Issuer or ClusterIssuer. |
| Issuer name | `component_config.gitlab.tls_issuer_name` | — | No | Discover issuers, or type the Issuer or ClusterIssuer name. |
| TLS secret name | `component_config.gitlab.tls_secret_name` | — (secret; never shown) | No | Discover TLS secrets, or type the Secret name. |
| Operator catalog (optional) | `component_config.gitlab.operator_catalog_source` | — | No | CatalogSource name. Empty uses certified-operators, or the only catalog that offers GitLab. |
| Operator channel (optional) | `component_config.gitlab.operator_catalog_channel` | — | No | Empty uses stable, or the catalog default channel. |
| Replicas | `component_config.gitlab.replicas` | `1` | No | — |
| PostgreSQL PVC size | `component_config.gitlab.postgres_storage_size` | `10Gi` | No | — |
| PostgreSQL image (optional) | `component_config.gitlab.postgres_image` | — | No | Empty selects PostgreSQL 16 for chart 9.x or PostgreSQL 18 for chart 10.x. The run stops if an existing database has an unsupported version. ADO does not upgra… |
| PostgreSQL host:port | `component_config.gitlab.postgres_host` | — | No | — |
| PostgreSQL password | `component_config.gitlab.postgres_password` | — (secret; never shown) | No | — |
| Redis host | `component_config.gitlab.redis_host` | — | No | — |
| Redis password (optional) | `component_config.gitlab.redis_password` | — (secret; never shown) | No | — |
| Redis PVC size | `component_config.gitlab.redis_storage_size` | `8Gi` | No | — |
| Redis image (optional) | `component_config.gitlab.redis_image` | — | No | — |
| VM hostname | `component_config.gitlab.standalone_hostname` | — | No | — |
| External URL | `component_config.gitlab.standalone_external_url` | — | No | — |
| IP note (inventory) | `component_config.gitlab.standalone_ip_note` | — | No | — |
| Root password | `component_config.gitlab.standalone_root_password` | — (secret; never shown) | Yes | — |
| HTTP port | `component_config.gitlab.standalone_http_port` | `80` | No | — |
| HTTPS port | `component_config.gitlab.standalone_https_port` | `443` | No | — |
| Airgap RPM path (Contoller) | `component_config.gitlab.standalone_rpm_path` | — | No | — |
| Airgap RPM URL | `component_config.gitlab.standalone_rpm_url` | — | No | — |

**Other form-state keys** (set by checkboxes, selects, lists, or filled in automatically). They are saved in the preflight JSON under the paths shown.

| Preflight JSON path | Default |
| --- | --- |
| `component_config.gitlab.hostname` | — |
| `component_config.gitlab.storage` | — |
| `component_config.gitlab.allow_unsupported_nfs` | `false` |
| `component_config.gitlab.chart_version` | `auto` |
| `component_config.gitlab.operator_version` | `latest` |
| `component_config.gitlab.operator_only` | `false` |
| `component_config.gitlab.object_storage_tls_verify` | `true` |
| `component_config.gitlab.object_storage_ca_cert` | — |
| `component_config.gitlab.object_storage_path_style` | `true` |
| `component_config.gitlab.object_storage_create_buckets` | `false` |
| `component_config.gitlab.object_storage_keep_existing` | `false` |
| `component_config.gitlab.object_storage_replacement` | — |
| `component_config.gitlab.tls_mode` | `edge` |
| `component_config.gitlab.tls_crt` | — (secret; never shown) |
| `component_config.gitlab.tls_key` | — (secret; never shown) |
| `component_config.gitlab.database_provision` | `true` |
| `component_config.gitlab.postgres_storage` | — |
| `component_config.gitlab.redis_provision` | `true` |
| `component_config.gitlab.redis_storage_class` | — |
| `component_config.gitlab.standalone_edition` | `ce` |
| `component_config.gitlab.standalone_tls_crt` | — (secret; never shown) |
| `component_config.gitlab.standalone_tls_key` | — (secret; never shown) |
| `component_config.gitlab.standalone_rhn_org_id` | — |
| `component_config.gitlab.standalone_rhn_activation_key` | — (secret; never shown) |
<!-- generated:end field-reference -->

<!-- generated:begin options -->
## Options

Checkboxes saved under `component_options.gitlab` in the preflight JSON:

- Standalone (RHEL VM install) (`standalone`)
<!-- generated:end options -->

<!-- generated:begin collection-defaults -->
## Collection defaults

Values the bundled collection resolves for `gitlab` (`components_defaults` in the `bootstrap_resolve_component` role) when nothing else sets them. Secrets are never listed.

| Variable | Default |
| --- | --- |
| `chart_version` | `auto` |
| `gitlab_install_admin_user` | `gitlab` |
| `gitlab_install_chart_version` | `auto` |
| `gitlab_install_create_route` | `true` |
| `gitlab_install_database_provision` | `true` |
| `gitlab_install_enable_postgresql` | `false` |
| `gitlab_install_hostname` | `gitlab.{{ bootstrap_resolve_component_app_domain }}` |
| `gitlab_install_object_storage_create_buckets` | `false` |
| `gitlab_install_operator_catalog` | — |
| `gitlab_install_operator_channel` | — |
| `gitlab_install_operator_only` | `false` |
| `gitlab_install_operator_requested_version` | `latest` |
| `gitlab_install_postgres_image` | — |
| `gitlab_install_postgres_storage_size` | `10Gi` |
| `gitlab_install_redis_provision` | `true` |
| `gitlab_install_redis_storage_size` | `8Gi` |
| `gitlab_install_storage_class` | — |
| `gitlab_install_storage_size` | `50Gi` |
| `gitlab_install_tls_mode` | `edge` |
| `host_suffix` | `gitlab` |
| `hostname` | `gitlab.{{ bootstrap_resolve_component_app_domain }}` |
| `ingress_class` | `openshift-default` |
| `install_gitlab_edition` | `ce` |
| `install_gitlab_external_url` | — |
| `install_gitlab_hostname` | — |
| `install_gitlab_http_port` | `80` |
| `install_gitlab_https_port` | `443` |
| `install_gitlab_skip_packages` | `false` |
| `name_space` | `gitlab-system` |
| `operator_channel` | `stable` |

10 more scalar defaults are in `components_defaults.yml` in the collection.
<!-- generated:end collection-defaults -->

<!-- generated:begin connectivity -->
## Connected and disconnected

Step 1 **Deployment Connectivity** (`connected` or `disconnected`) is recorded once for the whole run. In this UI it controls whether public Ansible Galaxy can be selected in Step 3; it does not change this component's form.

This component installs the operator `gitlab-operator-kubernetes` from channel `stable` using catalog source `certified-operators` in `openshift-marketplace`, subscribed in namespace `gitlab-system`.
On a disconnected cluster that catalog source (and the images it references) must already be mirrored and available; ADO does not mirror content for you.
<!-- generated:end connectivity -->

<!-- generated:begin what-runs -->
## What runs

Controller job templates the bundled collection maps to this component. Bootstrap generates the templates whose map key is part of your selection (options can add keys).

| Job template | Playbook seed | Roles |
| --- | --- | --- |
| ADO \| Deploy GitLab | `playbooks/gitlab/ado-deploy-and-configure-bootstrap.yml` | `gitlab_install`, `ocp_routes` |
| ADO \| Install GitLab Standalone | `playbooks/gitlab/ado-install-gitlab-standalone-bootstrap.yml` | `install_gitlab` |
| ADO \| GitLab Manage Issue | `playbooks/gitlab/ado-gitlab-manage-issue-bootstrap.yml` | — |
| ADO \| GitLab Manage Branch | `playbooks/gitlab/ado-gitlab-manage-branch-bootstrap.yml` | — |
| ADO \| GitLab Manage User | `playbooks/gitlab/ado-gitlab-manage-user-bootstrap.yml` | — |
| ADO \| GitLab Manage Project Member | `playbooks/gitlab/ado-gitlab-manage-member-bootstrap.yml` | — |
| ADO \| GitLab Onboard Validate | `playbooks/gitlab/ado-gitlab-onboard-validate-bootstrap.yml` | — |
| ADO \| GitLab Onboard Comment | `playbooks/gitlab/ado-gitlab-onboard-comment-bootstrap.yml` | — |
| ADO \| GitLab Onboard Verify | `playbooks/gitlab/ado-gitlab-onboard-verify-bootstrap.yml` | — |
| ADO \| GitLab Onboard Finalize | `playbooks/gitlab/ado-gitlab-onboard-finalize-bootstrap.yml` | — |
| ADO \| GitLab Onboard Failed | `playbooks/gitlab/ado-gitlab-onboard-failed-bootstrap.yml` | — |

Roles used (collection 2.1.4): `gitlab_install`, `install_gitlab`, `ocp_routes`. Each role's README is in the bundle: search the role name in **Documentation**.
<!-- generated:end what-runs -->

## What happens on run

**Run Bootstrap** generates the **Deploy GitLab** (OpenShift) and **Install GitLab Standalone** job templates. GitLab is deployed when the job or generated playbook runs.

### PostgreSQL tuning

ADO tunes the PostgreSQL it manages to meet [GitLab's required settings](https://docs.gitlab.com/administration/postgresql/tune/). No form input is needed.

| Setting | ADO value | GitLab requirement |
| --- | --- | --- |
| `max_connections` | `400` | At least 400 from GitLab 18.4 |
| `max_locks_per_transaction` | `256` or higher | Not documented. Sized by ADO so the initial schema load has enough locks |
| `shared_buffers` | 25% of container memory, at least `2GB` | At least 2GB |
| `work_mem` | `8MB` | At least 8MB |
| `maintenance_work_mem` | `64MB` | At least 64MB |
| `statement_timeout` | `60000` ms | At most 60000 ms, and 15000 to 60000 ms from GitLab 18.6 |

- The PostgreSQL container requests 4Gi of memory by default. `shared_buffers` and `max_connections` follow the memory limit, or the request when there is no limit. Below 4Gi ADO reduces them and reports which minimums are not met. Below 1Gi ADO stops.
- Rerunning on an existing ADO-managed database applies any missing tuning and restarts PostgreSQL once. The volume, database, credentials, and Secrets are kept. Unchanged settings cause no restart.
- ADO reads the effective settings with `SHOW` queries and fails if they differ.
- External PostgreSQL is never tuned. Your database administrator applies these settings.
- Optional overrides are Ansible variables: `gitlab_install_postgres_memory_request`, `gitlab_install_postgres_memory_limit`, and `gitlab_install_postgres_settings`. The `gitlab_install` role README describes them.

### Installation wait and migrations

ADO waits up to 90 minutes for GitLab. It reports success only when the database migration succeeded and the webservice, sidekiq, and gitaly workloads are ready. A migration that is still running is left alone. After three failed migration attempts, or when the migration Job fails, ADO stops and reports the error from the migration log with a likely fix. ADO never deletes migration Jobs or database data.

## Verify

- Step 4 badge reads **Ready** after the root password is present, along with S3 settings when a chart is chosen explicitly.
- The job output shows `Verified PostgreSQL settings` for managed PostgreSQL.
- After the job runs: the GitLab Route answers with TLS termination and the root user can sign in.

## Troubleshooting

- **Attention Needed** — root password or object storage missing.
- S3 settings incomplete, or required buckets missing — [GitLab object storage required](../troubleshooting/gitlab-object-storage-required.md).
- Gitaly storage unsupported, NFS rejected, or allowing NFS for testing — [Gitaly storage](../troubleshooting/gitlab-gitaly-storage.md).
- Changing object storage on an installed GitLab — [GitLab S3 replacement](../troubleshooting/gitlab-s3-replacement.md).
- Private or self-signed S3 certificate — [GitLab S3 TLS](../troubleshooting/gitlab-s3-tls.md).
- Envoy or Gateway API errors, or Route TLS does not match the selected certificate mode — [GitLab Route TLS](../troubleshooting/gitlab-route-tls.md).
- Pods stuck on NotReady or unreachable nodes — [GitLab pods on unhealthy nodes](../troubleshooting/gitlab-unhealthy-nodes.md).
- SAML username problems — [GitLab SAML username](../troubleshooting/gitlab-saml-username.md); unused Keycloak client — [GitLab unused Keycloak client](../troubleshooting/gitlab-unused-keycloak-client.md).
- PostgreSQL version rejected or root password unknown — [GitLab installation checks](../troubleshooting/gitlab-install-checks.md).
- Database migration failed, `out of shared memory`, or PostgreSQL tuning — [GitLab migrations and PostgreSQL tuning](../troubleshooting/gitlab-postgres-tuning-migrations.md).
- Operator version unavailable or InstallPlan refused — [GitLab Operator version](../troubleshooting/gitlab-operator-version.md).
- Chart version rejected by the operator — [GitLab chart version unsupported](../troubleshooting/gitlab-chart-version-unsupported.md).

## Known issues

### Gitaly on NFS is unsupported

- **Limitation:** GitLab does [not support NFS for repository storage](https://docs.gitlab.com/administration/nfs/). By default Preflight reports **Gitaly storage unsupported** and ADO stops before creating dependencies.
- **Override:** Select **Allow NFS for Gitaly** directly below **Gitaly storage class**. The **?** icon beside it explains the risk. It is off by default. The setting is saved as `component_config.gitlab.allow_unsupported_nfs` and maps to `gitlab_install_allow_unsupported_nfs`.
- **Behavior:** ADO uses the selected NFS class, notes the choice in the job output, and continues. Gitaly keeps a persistent `ReadWriteOnce` volume. Using AAP and Without AAP behave the same. All other validation still applies, and reruns need the override selected again.
- **Risks:** Repository operations may be slow, file locking may be unreliable, and repository data may be damaged or lost. Use this only for non-critical testing.
- **Supported alternatives:** Use a block-backed StorageClass, such as OpenShift Data Foundation Ceph RBD, LVM Storage, or your cloud provider's block storage. ADO does not provision this storage.

The override was validated by rendering charts 9.x and 10.x with Helm and has not been verified on a live cluster.

### Database migration fails with out of shared memory

- **Symptom:** The migration Job fails while loading `db/structure.sql` with `ERROR: out of shared memory` and a hint to increase `max_locks_per_transaction`. GitLab stays in phase `Preparing`. Older ADO releases reported only a readiness timeout.
- **Cause:** Earlier ADO releases ran managed PostgreSQL with the image defaults. GitLab loads its schema in one transaction and needs more locks than those defaults provide.
- **Fix:** ADO now applies [PostgreSQL tuning](#postgresql-tuning) to new and existing managed databases. This was validated with local PostgreSQL 16 and 18 servers and has not been verified on a live cluster.
- **Recovery:** Rerun Deploy GitLab so ADO tunes the existing database. Then delete only the failed Job with `oc delete job <migration-job> -n gitlab-system` and rerun. The GitLab Operator does not retry a failed Job by itself. Keep the namespace, the database, and its volume.
- **External PostgreSQL:** ADO does not change it. Ask your database administrator to raise `max_locks_per_transaction` and apply the GitLab settings.

See [GitLab migrations and PostgreSQL tuning](../troubleshooting/gitlab-postgres-tuning-migrations.md) for commands and other migration errors.

<!-- generated:begin status -->
## Implementation status

**Ready / Attention Needed** — a required-field validator exists. The Step 4 badge shows **Attention Needed** until the required fields below are filled, then **Ready**.
<!-- generated:end status -->
