---
keywords: install aap, install ansible automation platform, openShift aap, standalone rhel, aap operator, scaffold, install aap vs configure aap
---

# Install AAP

Sidebar **INSTALL → Install AAP**. Guided Target → Configure → Review → Install & Monitor. Distinct from **Configure AAP**.

## Install AAP workspace
<!-- help-id: qa.install_aap -->

### What is it?
Greenfield AAP install on OpenShift (operator + platform CR) or Standalone (RHEL / `aap_setup_*`). Sets `pre_installs.install_aap` and related `component_config.aap` / `pre_installs.aap` fields.

### What does it do?
Collects target, version (2.5–2.7 in install mode), license, admin/vault credentials, and OpenShift or RHEL connection fields. On OpenShift, Configure includes **Components to install** (Controller, Private Automation Hub, EDA) separate from **Minimal footprint** (sizing flag only), plus General / Controller / Hub / EDA tabs. Hub can override the General Default Storage Class (`nfs-csi` by default) when file storage needs a different class. Stage 4 documents scaffold vs playbook outcomes. **Direct Install execution from this workspace is deferred** until the draft→`/api/bootstrap` + `/api/components/run` path is approved — the Install button stays disabled with that message.

### When should I use it?
New AAP only. Do not use for day-2 Hub/Galaxy/auth (use Configure AAP). Checking Install AAP must not select the AAP platform component.

### Install AAP vs Configure AAP
| | Install AAP | Configure AAP |
|---|---|---|
| Goal | Create a new AAP | Day-2 Hub, Galaxy, auth, credentials |
| Flag | `pre_installs.install_aap` | Existing Contoller/Hub |
| Onboard tenants | No (unless you later enable onboard) | Onboard is its own workspace |

### What does it require?
Vault password; OpenShift API or RHEL SSH fields depending on target; license mode as selected.

### How do I verify it worked?
After wiring is approved: bootstrap scaffolding completes, then install playbooks succeed, then AAP route answers. Until then, treat Stage 4 as explanatory only.
