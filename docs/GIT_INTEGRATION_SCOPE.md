# ADO Preflight Init — Git Integration Scope

**Audience:** maintainers and agents working in `ado-preflight-redesign`.  
**User-facing guide:** [preflight-user-guide/git-integration.md](preflight-user-guide/git-integration.md)

## Product boundary

Preflight Init is an **automation initialization and bootstrap** application.

Git is a **supporting integration** used to publish and validate ADO-generated automation for Contoller (and standalone clones). Preflight must **not** become a general-purpose Git client, repository manager, or GitOps platform.

Advanced controls are welcome when they help humans **safely publish generated automation**. They are not a license to expose every Git feature.

## Pipeline

```text
Configure → Generate → Validate → Review → Publish → Bootstrap
```

| Integration | Role |
|---|---|
| Git | Publish/verify generated artifacts on the project SCM |
| AAP Contoller | Sync project; bootstrap objects (separate approval) |
| `infra.ado` | Collection source of truth for automation behavior |

## In scope

- Configure repository, branch, credentials
- Test connectivity and permissions (read-only)
- Generate and inspect automation changes
- Detect secrets, conflicts, destructive changes
- Approve and publish generated artifacts (explicit approval; no force-push)
- Verify published playbooks and Contoller project sync (sync ≠ apply ≠ launch jobs)

## Limited

- Technical diffs and in-session publication candidate details
- Diagnostics (commands, hashes, redacted settings) for advanced users

## Optional later (only if still subordinate to publish-automation)

- Create branch / open pull request helpers

## Out of scope

- General repository browsing/editing
- Merge conflicts, rebasing, cherry-picking
- Manage Git users, permissions, or repositories
- Full GitOps lifecycle management
- Agent/Cursor hand-staging as a substitute for Review & Publish

## Documentation rule

Document **what the application actually does**. Label planned items clearly. Do not invent features in docs.

Rebuild the Documentation/Assistant bundle after guide changes:

```bash
python3 scripts/build-assistant-knowledge.py
```

Do not expand Git scope solely because Git supports an operation.
