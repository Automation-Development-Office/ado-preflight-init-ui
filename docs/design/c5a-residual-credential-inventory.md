# C5A — Residual credential-bearing installer artifacts

**Scope:** Synthetic / documented OpenShift agent installer layouts. No live credential inspection.

## Removed by C4 allowlist (authorized workspace)

| Relative path | Notes |
|---------------|--------|
| `work/auth/kubeconfig` | Primary cluster admin kubeconfig |
| `work/auth/kubeadmin-password` | Initial kubeadmin password file |
| `work/auth/*` temp archives matching auth-bundle / `*.zip` patterns | Generated download temps only |

## Reported, not deleted (C4 `reportExtraCredentialArtifacts`)

Any regular file named `kubeconfig` or `kubeadmin-password` outside `work/auth/` under the installation job directory (bounded walk). Operators must decide recovery implications before manual deletion.

## Known residual locations (do not blindly delete)

| Location | Credential risk | Why C4 leaves it |
|----------|-----------------|------------------|
| `work/.openshift_install_state.json` | May embed installer secrets / prior auth references depending on installer version | Opaque installer state; deleting breaks resume/debug and may not fully scrub secrets |
| `work/auth/.gitignore` or other non-secret auth siblings | Low | Not credential files |
| `work/.kube/config` | Possible if tools honor `HOME=work` and write a kubeconfig copy | Not observed as a standard agent-create output in Preflight fixtures; report if basename matches |
| Bootstrap / history sanitized exports | Should already redact | History path never stores kubeconfig contents by design |
| Host operator Downloads / browser download folder | Encrypted ZIP after C3 | Outside Preflight; operator-controlled |
| Cluster itself (`kubeadmin`, OAuth) | Live cluster identity | C4 must not revoke or rotate cluster credentials |

## Implications before claiming “cleanup complete”

1. Preflight no longer retains the **standard** agent auth pair under `work/auth/` after confirmed removal.
2. Installer state JSON and any unexpected credential-named copies may still exist — treat the workspace as **sensitive** until the entire installation directory is destroyed or audited.
3. Encrypted ZIP downloads remain valid until the operator destroys them offline.
4. Physical media, PV snapshots, and backups are out of scope (no secure-erase claim).

## Synthetic fixture check

Unit coverage walks a synthetic job tree with an extra `work/extra/kubeconfig` and asserts it is **reported** and that `work/install-config.yaml` is preserved.
