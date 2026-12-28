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

Select **GitLab** to deploy GitLab through ADO. On OpenShift the `gitlab_install` role creates the TLS, root-password, and Postgres secrets, provisions a dedicated in-cluster PostgreSQL, and deploys the GitLab Operator custom resource. The standalone target uses `install_gitlab`.

**Chart version** on the OpenShift install form defaults to automatic discovery. After the GitLab Operator is ready, ADO asks that operator which chart versions it supports and uses the newest one for a new installation. An existing GitLab keeps its installed chart version. **Discover Versions** uses the configured OpenShift connection and does not require public internet access. You can also select a discovered version or enter one manually.

## Prerequisites

- OpenShift API URL and token (Step 3 OpenShift tab), and the GitLab Operator installed with its CRDs available.
- A root / admin password.
- A StorageClass for the GitLab persistent volumes (see [storage_class](storage_class.md)).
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
| Replicas | `component_config.gitlab.replicas` | `1` | No | — |
| PostgreSQL PVC size | `component_config.gitlab.postgres_storage_size` | `10Gi` | No | — |
| PostgreSQL image (optional) | `component_config.gitlab.postgres_image` | — | No | — |
| PostgreSQL host:port | `component_config.gitlab.postgres_host` | — | No | — |
| PostgreSQL password | `component_config.gitlab.postgres_password` | — (secret; never shown) | No | — |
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
| `component_config.gitlab.chart_version` | `auto` |
| `component_config.gitlab.database_provision` | `true` |
| `component_config.gitlab.postgres_storage` | — |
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
| `chart_version` | `10.3.2` |
| `gitlab_install_admin_user` | `gitlab` |
| `gitlab_install_chart_version` | `10.3.2` |
| `gitlab_install_create_route` | `true` |
| `gitlab_install_database_provision` | `true` |
| `gitlab_install_enable_postgresql` | `false` |
| `gitlab_install_hostname` | `gitlab.{{ bootstrap_resolve_component_app_domain }}` |
| `gitlab_install_postgres_image` | `registry.redhat.io/rhel9/postgresql-15:latest` |
| `gitlab_install_storage_class` | — |
| `gitlab_install_storage_size` | `20Gi` |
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
| `operator_csv_contains` | `gitlab-operator-kubernetes` |
| `operator_deployment_pattern` | `gitlab-controller-manager` |
| `operator_name` | `gitlab-operator-kubernetes` |
| `operator_name_substring` | `gitlab-operator-kubernetes` |
| `operator_namespace` | `gitlab-system` |
| `operator_source` | `certified-operators` |
| `operator_source_namespace` | `openshift-marketplace` |
| `operator_subscription_namespace` | `gitlab-system` |
| `operatorgroup` | `gitlab-operators` |

1 more scalar defaults are in `components_defaults.yml` in the collection.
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

## Verify

- Step 4 badge reads **Ready** (root password present).
- After the job runs: the GitLab route answers and the root user can sign in.

## Troubleshooting

- **Attention Needed** — root password missing.
- Pods stuck terminating on unreachable nodes — the role force-deletes those pods on `state=present` so PostgreSQL and the web service can reschedule.
- SAML username problems — [GitLab SAML username](../troubleshooting/gitlab-saml-username.md); unused Keycloak client — [GitLab unused Keycloak client](../troubleshooting/gitlab-unused-keycloak-client.md).
- Chart version rejected by the operator — [GitLab chart version unsupported](../troubleshooting/gitlab-chart-version-unsupported.md).

<!-- generated:begin status -->
## Implementation status

**Ready / Attention Needed** — a required-field validator exists. The Step 4 badge shows **Attention Needed** until the required fields below are filled, then **Ready**.
<!-- generated:end status -->
