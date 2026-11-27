---
keywords: onboard, onboarding, tenant, keycloak groups, authenticator maps, onboard aap, onboard openshift, onboard satellite
---

# Onboarding

Sidebar **ONBOARDING**. One sidebar click opens one platform card. No cross-platform tabs and no inner multi-stage wizard.

## Onboard to AAP
<!-- help-id: qa.onboard_aap -->

### What is it?
One-page tenant onboarding for organizations and Keycloak group → AAP role maps (`aap.onboard`).

### What does it do?
Identity & access + AAP resources write the first `aap.onboard.tenants[]` entry and set `aap.onboard.enabled`. Optional Additional setup updates shared project/inventory/EE defaults. Test Connection reuses the Controller ping. Preview summarizes readiness. Apply to Wizard, then Run Bootstrap from Step 6.

### When should I use it?
After AAP exists and Keycloak OIDC is configured under Configure AAP → Authentication.

### What does it require?
Keycloak OIDC enabled; AAP connection; at least one tenant organization when enabled.

### Implemented vs conceptual
Implemented: organizations, Keycloak groups, authenticator maps, team Execute. Not in this contract yet: inventories/projects/JTs as onboard steps (those belong under Additional setup / Configure AAP).

## Onboard to OpenShift
<!-- help-id: qa.onboard_openshift -->

### What is it?
One-page draft form for subject → namespace → RoleBinding intent (plus optional quotas / LimitRange / SA / NetworkPolicy).

### What does it do?
Stores UI draft under `onboard_intent.openshift` (stripped from bootstrap payload). Forms and Preview are usable. **Generate Automation** is **Under Construction** until a collection-backed contract exists. Test Connection uses OpenShift ping from Configure OpenShift.

## Onboard to Satellite
<!-- help-id: qa.onboard_satellite -->

### What is it?
One-page draft form for user/group → organization → location → permissions (plus optional host group / activation key / content view / lifecycle).

### What does it do?
Stores UI draft under `onboard_intent.satellite` (stripped from bootstrap payload). Forms and Preview are usable. **Generate Automation** is **Under Construction** until a Satellite onboard contract exists.
