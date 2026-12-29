---
id: gitlab-install-checks
component: infra.automation_development_office.gitlab_install
status: source-fixed
keywords: gitlab postgresql, external postgresql, ado does not upgrade or migrate databases, gitlab root password, gitlab-root-password-secret, gitlab-gitlab-initial-root-password, gitlab_install_postgres_image, existing postgresql, upgrade or replace the database outside ado
---

# GitLab PostgreSQL and root password checks

## Problem

A GitLab install stopped on a PostgreSQL check, or you need the root password of an installed GitLab.

## Symptoms

- The job fails with `ADO does not upgrade or migrate databases.` or reports that a PostgreSQL image is not compatible.
- The job fails with `Existing PostgreSQL ... is version 15` and asks you to upgrade or replace the database outside ADO.
- The job fails with `Could not connect to external PostgreSQL`.
- The root password entered in Preflight does not work for an older GitLab install.

## Root cause

GitLab supports PostgreSQL 16.5 through 17.x for chart 9.x and 17.x through 18.x for chart 10.x. ADO checks an existing database on every rerun and stops before reconciliation when its version is unsupported. Earlier releases only warned. Earlier ADO releases also did not pass the root password to chart 10, so GitLab generated its own.

## Resolution

1. For managed PostgreSQL, leave **PostgreSQL image** empty. ADO selects PostgreSQL 16 for chart 9.x and PostgreSQL 18 for chart 10.x. The old `postgresql-15:latest` default in saved configurations is replaced by this choice.
2. For external PostgreSQL, create database `gitlabhq_production` and user `gitlab` on a supported server that the cluster can reach.
3. For an existing database with an unsupported version, upgrade or replace it outside ADO, then rerun. ADO leaves the database, its credentials, and its volumes unchanged and has no option to reset them. If the check cannot connect, confirm the database is running and that the Secret named in the error exists.
4. For a GitLab installed by an earlier release, read the generated password from Secret `gitlab-gitlab-initial-root-password`. Rerunning ADO does not change it.

## Discovery

```bash
oc get deployment gitlab-postgresql -n gitlab-system -o jsonpath='{.spec.template.spec.containers[0].image}'
oc get secret gitlab-gitlab-initial-root-password -n gitlab-system -o jsonpath='{.data.password}' | base64 -d
```

## Verification

The job output names the PostgreSQL version it created or checked.

Source tests cover generated installs, rendered Helm charts, and a simulated cluster. Runtime verification needs a collection rebuild and an operator restart of Preflight Init.

## Sources

- `ado/plugins/filter/gitlab_install.py`
- `ado/roles/gitlab_install/tasks/resolve-gitlab-postgres.yml`
- `ado/roles/gitlab_install/tasks/check-gitlab-external-postgres.yml`
