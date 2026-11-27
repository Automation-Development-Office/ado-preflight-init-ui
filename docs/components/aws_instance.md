---
title: AWS Instance
component: aws_instance
keywords: aws instance, aws_instance, aws, provisioning
---

# AWS Instance
<!-- help-id: component.aws_instance -->

Provision AWS instances.

<!-- generated:begin at-a-glance -->
## At a glance

- **Catalog name:** AWS Instance (`aws_instance`)
- **Type:** Catalog component · Step 4 category **Provisioning**
- **Offered under:** Provisioning
- **Readiness badge:** **Not validated** — the UI has no required-field validator for this component yet. Selection and Bootstrap still work; the badge cannot certify readiness.
- **Bundled collection:** `infra.automation_development_office 2.1.4` (the collection Preflight Init executes)
<!-- generated:end at-a-glance -->

## Purpose

Use this page to understand what selecting **AWS Instance** does in Preflight Init and what you must provide. The facts below are generated from the UI source and the bundled collection; the text between them is maintained by hand.

## Prerequisites

- Step 1 complete (environment, platform, vault password) and Step 2 Git settings if you generate a repository.
- Connection details for the platform this component targets are set in Step 3 (for example the OpenShift API URL and token).

<!-- generated:begin required-fields -->
## Required fields

The UI has no required-field validator for this component, so it cannot tell you which fields are required.
Use the **Field reference** below and the collection role README listed under **What runs**.
<!-- generated:end required-fields -->

<!-- generated:begin field-reference -->
## Field reference

No labelled text inputs for this component were found in the form source.

**Other form-state keys** (set by checkboxes, selects, lists, or filled in automatically). They are saved in the preflight JSON under the paths shown.

| Preflight JSON path | Default |
| --- | --- |
| `component_config.aws_instance.hostname` | — |
| `component_config.aws_instance.storage` | — |
| `component_config.aws_instance.replicas` | `1` |
<!-- generated:end field-reference -->

<!-- generated:begin collection-defaults -->
## Collection defaults

Values the bundled collection resolves for `ec2_instance` (`components_defaults` in the `bootstrap_resolve_component` role) when nothing else sets them. Secrets are never listed.

| Variable | Default |
| --- | --- |
| `component` | `ec2_instance` |
| `ec2_instance_assign_public_ip` | `false` |
| `ec2_instance_image_id` | — |
| `ec2_instance_key_name` | — |
| `ec2_instance_name` | — |
| `ec2_instance_region` | — |
| `ec2_instance_security_group` | — |
| `ec2_instance_state` | — |
| `ec2_instance_subnet_id` | — |
| `ec2_instance_type` | `t3.small` |
| `ec2_instance_wait` | `true` |
| `ec2_instance_wait_timeout` | `600` |

Structured defaults (lists/maps): `ec2_instance_filters`, `ec2_instance_ids`, `ec2_instance_include_attributes`, `ec2_instance_security_groups`, `ec2_instance_tags`, `ec2_instance_volumes`.
<!-- generated:end collection-defaults -->

<!-- generated:begin connectivity -->
## Connected and disconnected

Step 1 **Deployment Connectivity** (`connected` or `disconnected`) is recorded once for the whole run. In this UI it controls whether public Ansible Galaxy can be selected in Step 3; it does not change this component's form.

The collection defaults for this component do not name an operator subscription. Check the role README for any image or package sources it needs.
<!-- generated:end connectivity -->

<!-- generated:begin what-runs -->
## What runs

Controller job templates the bundled collection maps to this component. Bootstrap generates the templates whose map key is part of your selection (options can add keys).

| Job template | Playbook seed | Roles |
| --- | --- | --- |
| ADO \| Create EC2 instance | `playbooks/aws/ec2/ado-ec2-instance-create-bootstrap.yml` | `aws` |
| ADO \| Delete EC2 instance | `playbooks/aws/ec2/ado-ec2-instance-delete-bootstrap.yml` | `aws` |
| ADO \| Modify EC2 instance | `playbooks/aws/ec2/ado-ec2-instance-modify-bootstrap.yml` | `aws` |
| ADO \| EC2 instance info | `playbooks/aws/ec2/ado-ec2-instance-info-bootstrap.yml` | `aws` |

Called but not shipped in this collection (no README is bundled for them): `aws`. The playbook seed calls them, but this collection's `roles/` folder does not contain them, so the Controller job needs them from the execution environment or another collection.
<!-- generated:end what-runs -->

## What happens on run

Run from Step 6 (**Run Bootstrap**). Bootstrap writes `group_vars`, playbook seeds, and — when you are Using AAP — the Controller objects for the job templates under **What runs**. It does **not** launch those job templates; you run them from Controller (or, with Not using AAP, from the generated playbooks in Step 6).

## Verify

- Step 6: Bootstrap status is complete and the PLAY RECAP shows no failures.
- Using AAP: after the Git push and a Controller project sync, the job templates listed under **What runs** exist in Controller.
- The component itself is verified only after you run its job template or playbook; Bootstrap generation alone does not install it.

## Troubleshooting

- Step 4 badge shows **Attention Needed**: open the missing field from the badge list.
- Bootstrap failed: see [Bootstrap execution](../preflight-user-guide/bootstrap-execution.md) and [Troubleshooting](../preflight-user-guide/troubleshooting.md), or ask the Assistant with the error line.

<!-- generated:begin status -->
## Implementation status

**Not validated** — the UI has no required-field validator for this component yet. Selection and Bootstrap still work; the badge cannot certify readiness.
<!-- generated:end status -->
