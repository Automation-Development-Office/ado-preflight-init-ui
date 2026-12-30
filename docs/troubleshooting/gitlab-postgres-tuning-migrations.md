---
id: gitlab-postgres-tuning-migrations
component: infra.automation_development_office.gitlab_install
status: source-fixed
keywords: gitlab database migration failed, migration job, gitlab migration, gitlab migrations, gitlab-migrations, out of shared memory, max_locks_per_transaction, ran out of lock space, postgresql tuning, tune postgresql, gitlab_install_postgres_settings, gitlab_install_postgres_memory_request, gitlab_install_postgres_memory_limit, gitlab_install_migration_max_failures, gitlab_install_ready_retries, shared_buffers, max_connections, statement_timeout, running with unexpected settings, gitlab-postgres-check, workloads not ready, migration is still active
---

# GitLab database migration failed or PostgreSQL needs tuning

## Problem

A GitLab installation on OpenShift stopped because the database migration failed, GitLab did not become ready in time, or ADO could not apply or verify PostgreSQL tuning.

## Symptoms

- The job fails with `GitLab database migration failed` and names a `gitlab-migrations-*` Job.
- The migration log shows `ERROR: out of shared memory` and `HINT: You might need to increase "max_locks_per_transaction".` while loading `db/structure.sql`.
- Older ADO releases fail with a generic readiness timeout while GitLab stays in phase `Preparing`.
- The job reports `The migration is still active and ADO left it running.` or lists `Workloads not ready`.
- The job fails with `is running with unexpected settings`, `Could not read the settings of PostgreSQL`, or `ADO needs at least 1Gi to tune it for GitLab`.

## Root cause

GitLab loads its initial schema in one transaction that holds about 24000 to 28000 locks. Earlier ADO releases started managed PostgreSQL with the image defaults (`max_connections` 100, `max_locks_per_transaction` 64, `shared_buffers` 32MB), so the lock table could fill up. Those defaults were also below GitLab's required settings.

The GitLab Operator starts webservice and sidekiq only after migrations succeed. The migration Job retries failed attempts and then stops. The operator does not start a new Job on its own.

## Resolution

1. Read the error in the job output. ADO includes the error lines from the migration log and a likely fix.
2. For `out of shared memory` on ADO-managed PostgreSQL, rerun the Deploy GitLab job or playbook with the updated collection. ADO applies tuning to the existing Deployment and restarts PostgreSQL once. The volume, database, credentials, and Secret are kept.
3. For external PostgreSQL, ask the database administrator to apply the settings below and restart the server. ADO does not change external databases.
4. For other errors, follow the advice in the job output. Common causes are rejected credentials, missing database permissions or extensions, an unreachable dependency, and full storage.
5. After correcting the cause, delete only the failed migration Job with `oc delete job <migration-job> -n gitlab-system`. The GitLab Operator starts a new one. ADO never deletes migration Jobs. Keep the namespace, the database, and its volume.
6. Rerun the Deploy GitLab job or playbook.
7. If the migration is still active, wait and rerun. To wait longer, raise `gitlab_install_ready_retries`.
8. If the effective settings differ from the configured ones, check for `ALTER DATABASE` or `ALTER ROLE` overrides. If the PostgreSQL pod cannot be scheduled, lower `gitlab_install_postgres_memory_request`.

ADO applies these settings to managed PostgreSQL:

| Setting | ADO value | GitLab requirement |
| --- | --- | --- |
| `max_connections` | `400` | At least 400 from GitLab 18.4 |
| `max_locks_per_transaction` | `256` or higher | Not documented. Sized by ADO for schema initialization |
| `shared_buffers` | 25% of container memory, at least `2GB` | At least 2GB |
| `work_mem` | `8MB` | At least 8MB |
| `maintenance_work_mem` | `64MB` | At least 64MB |
| `statement_timeout` | `60000` ms | At most 60000 ms, and 15000 to 60000 ms from GitLab 18.6 |

The container requests 4Gi of memory by default. `shared_buffers` and `max_connections` follow the memory limit, or the request when there is no limit. Below 4Gi ADO reduces them and reports which GitLab minimums are not met.

The Preflight form has no fields for these. Set the Ansible variables `gitlab_install_postgres_memory_request`, `gitlab_install_postgres_memory_limit`, and `gitlab_install_postgres_settings` in `group_vars/all/<env>/vars_gitlab.yml`, or pass them as extra variables. Keep `gitlab_install_postgres_settings` on every run, because a run without it returns to the calculated settings.

## Discovery

```bash
oc get jobs -n gitlab-system -l app=migrations
oc logs -n gitlab-system -l app=migrations -c migrations --previous --tail=100
oc exec deployment/gitlab-postgresql -n gitlab-system -c postgres -- sh -c "grep -h -A1 ERROR /var/lib/pgsql/data/userdata/log/* | tail -20"
oc exec deployment/gitlab-postgresql -n gitlab-system -c postgres -- psql -c 'SHOW max_connections' -c 'SHOW max_locks_per_transaction' -c 'SHOW shared_buffers'
```

Use `--previous` while the Job is retrying. Kubernetes removes the pod when the Job fails. In that case read the PostgreSQL log with the third command.

## Verification

The job output shows `Verified PostgreSQL settings` with the values read by `SHOW` queries. A rerun with unchanged settings reports `No restart is needed.` The new migration Job completes, `oc get gitlab gitlab -n gitlab-system` shows phase `Running`, and the job output reports success only after webservice, sidekiq, and gitaly are ready.

Source tests cover a simulated cluster for Using AAP and Without AAP, and local PostgreSQL 16 and 18 servers. This has not been verified on a live cluster. Runtime verification needs a collection rebuild.

## Sources

- `ado/plugins/filter/gitlab_install.py`
- `ado/plugins/module_utils/gitlab_readiness.py`
- `ado/roles/gitlab_install/tasks/tune-gitlab-postgres.yml`
- `ado/roles/gitlab_install/tasks/verify-gitlab-postgres.yml`
- `ado/roles/gitlab_install/tasks/wait-gitlab-ready.yml`
- https://docs.gitlab.com/administration/postgresql/tune/
