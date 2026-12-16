# Deferred — broader component selection-contract audit

**Status:** deferred (not part of the RHBK execution-scope P0)

## Context

RHBK Install was incorrectly treated as authorizing realm, federation, and
mapper execution. That defect is fixed for RHBK only (Install vs Day-2
playbooks, explicit `component_options.rhbk`, overlay federation gate, vault
seed cleanup).

## Deferred work

Audit the same selection-contract rules for other components (do **not**
implement in the RHBK P0):

- Satellite
- IdM
- Quay
- Grafana
- Other OpenShift apps with Install + Day-2 options

## Acceptance criteria when resumed

1. Explicit option selections authorize operations; missing options ≠ Select All.
2. Populated config / vault values do not authorize unselected operations.
3. Using AAP and Without AAP share the same selection contract.
4. Review shows selected vs unselected operations without hidden work.
