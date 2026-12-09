# O5.2 — Bootstrap Console UI consistency (Install OpenShift)

## Objective

One Bootstrap Console experience for all Preflight Step 6 operations, including Install OpenShift.
Different execution engines are expected. Different console UX is not.

## Inventory — existing Bootstrap Console (source)

Inspected in `src/App.jsx` Step 6 (`ado-console-card` / `ado-console-toolbar` / `ado-logs-console`):

| Area | Existing component / control |
|------|------------------------------|
| Card chrome | Shared `ado-console-card is-workspace` |
| Title | `ADO Bootstrap Console` via `labelWithHelp` |
| Previous | Secondary toolbar button → Step 5 |
| Simulation | Checkbox (Ansible-only) |
| Primary run | `resolveStep6PrimaryAction` button |
| Workflow preview | Secondary button (Ansible-only) |
| Verbosity | Ansible verbosity `<select>` |
| Actions menu | Download JSON, encrypt/push, flush, re-run |
| Font size | A- / size / A+ |
| Raw toggle | Highlighted vs raw output |
| Download log | Toolbar ⇩ |
| Planned Automation | `PlannedAutomationPanel` |
| Execution Summary | `ExecutionSummary` + `buildExecutionSummary` |
| Workflow Progress | `ado-workflow-panel` stage list |
| Extra args | Ansible extra-args collapsible |
| Logs console | `ado-logs-console` (Logs / Events tabs, expand, search, auto-scroll via output ref) |
| Run History | Execution Summary link → support workspace |
| ADO Assistant | `AdoAssistant` + `buildAssistantSessionContext` |

## Reuse vs generalization

| Control | Install OpenShift |
|---------|-------------------|
| Console card, title, Previous | Reused |
| Execution Summary | Reused via `buildInstallOpenShiftExecutionSummary` |
| Logs console (Logs tab, expand, search, font, download) | Reused; install log fed into `preview` / `installConsoleLog` |
| Actions menu shell | Reused; install-specific download items added |
| Run History link | Reused; sanitized install records via `installOpenShiftHistory.mjs` |
| ADO Assistant | Session context extended with `installOpenShift` stage hint |
| Installation progress stages | `InstallIsoConsole` body using shared `ado-workflow-panel` classes |
| Simulation / Workflow preview / Verbosity / Events-Debug / Planned Automation / Ansible extra args | Hidden (cannot meaningfully apply) |
| Stop monitoring | Primary when monitor active; copy states it does **not** stop the cluster install |

## Installation-specific stages

Prepare tools → Generate configuration → Generate ISO → Download ISO / boot machines → Monitor → Verify.

### O5.2.2 — after ISO generation

- Success card: filename, size, architecture, next steps, disk-overwrite warning.
- Node counts in next steps come from the reviewed Agent Installer node list.
- Primary toolbar action: **Download ISO**, then **Start monitoring** after download is initiated (machines are not assumed booted).
- **Regenerate ISO** lives under Actions with confirmation; concurrency lock unchanged.
- Progress rows use lifecycle labels only — no percent bars. Boot machines is **Waiting** until monitoring evidence exists.
- Ephemeral workspace warning appears once (completion card or pre-ISO notice), not also as Execution Summary `message`.

## Security

- Installation workspaces stay under the ISO root.
- Shared Run History receives sanitized metadata and redacted logs only (no kubeconfig/password bodies).
- `/api/openshift-agent/run` remains closed; monitoring uses `/api/openshift-agent/iso/:id/monitor/*`.

## Screenshots (focused harness — not the pod)

Captured at viewport **1440×1100** via `e2e/focused/o52-console-consistency.spec.mjs` (temporary free port; never 8080/8099):

| Shot | Path |
|------|------|
| Bootstrap Step 6 card | `test-results/focused/o52-step6-bootstrap.png` |
| Install OpenShift Step 6 card | `test-results/focused/o52-step6-install-openshift.png` |
| Bootstrap full page | `test-results/focused/o52-step6-bootstrap-full.png` |
| Install OpenShift full page | `test-results/focused/o52-step6-install-openshift-full.png` |

Both show **ADO Bootstrap Console**, Execution Summary, Actions, font controls, and Logs. Install OpenShift replaces Simulation / Workflow preview / verbosity with Generate ISO and Installation progress stages.
