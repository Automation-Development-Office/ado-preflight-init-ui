---
id: acm-readiness-hub-not-verified
component: ado-preflight-redesign Install OpenShift (ACM readiness for Agent-Based Installer + AutoShift and AutoShift provisioning)
status: source-fixed
keywords: ACM readiness, AutoShift readiness, hub not verified, Not read Press Check hub, hub evidence stale, hub check expired, hub check older than 15 minutes, credentials changed since the last check, evidence basis verified derived attested not checked, Needs external action, handoff publish values, only AutoShift values can be Ready, acm-method acm-hub acm-values acm-enrollment acm-provisioning acm-handoff, enrollment disconnected Step 1, BMC address not reachable, mirror not verified
---

# ACM readiness: hub facts say "Not read", the hub check is stale, or nothing reaches Ready

## Problem

You use Agent-Based Installer + AutoShift (Option B) or AutoShift bare-metal provisioning (Option C). The ACM readiness result (`POST /api/openshift-agent/acm-readiness`) shows hub rows as **Not checked**, says the hub check is stale, or shows only the AutoShift values as Ready and everything else as Not verified or Needs external action. You want to know why, and what to do.

## Symptoms

- "Not read. Press Check hub." on every hub row.
- "The last check is older than 15 minutes. Press Check hub again." (state `stale`, reason `expired`).
- "The credentials changed since the last check. Press Check hub again." (state `stale`, reason `connection_changed`). The same happens for the hub URL, the TLS verification setting or the GitOps namespace.
- State `partial`, `unavailable` or `permission_denied` on the hub check, with facts shown as "Not read" rather than missing.
- The hub capability never says Ready, even after a good check. The handoff capability says Needs external action. Only **AutoShift values** can say Ready.
- Rows labelled **Attested** that stay Not checked after you ticked the confirmation.
- Option B, Step 1 set to Disconnected: the images row asks for a confirmation (before this fix it said "Connected. No mirror is needed.").

## Error text

```text
Not read. Press Check hub.
The last check is older than 15 minutes. Press Check hub again.
The credentials changed since the last check. Press Check hub again.
The last check read some facts but not all of them. A fact that was not read is not reported as absent.
The hub refused the credential on the last check. Nothing is known about it.
```

## Root cause

This is by design, not a failure. The ACM readiness is calculated by the Preflight server. It never contacts the hub when it calculates readiness. A hub fact is **Verified** only when the server's own **Check hub** read it, for the same hub URL, credential, TLS setting and GitOps namespace, within the freshness period (15 minutes by default; `PREFLIGHT_HUB_EVIDENCE_MAX_AGE_SECONDS`, kept between 60 and 3600). Nothing a browser sends can become evidence, so a result, a compatibility claim or a discovery finding in the request is ignored. The evidence is held in server memory only: it is lost when the container restarts, and it holds no token.

Each row carries an evidence basis: **Verified** (the server read it), **Derived** (worked out from the form, shared validators or bundled documentation), **Attested** (you said so, Preflight cannot see it, and it is never a pass) and **Not checked**. Some things are never checked: whether a BMC is reachable, whether the Secrets exist on the hub, whether the mirror holds the content, whether the hub identity may create the resources. A generated values file is not an applied configuration, a configured repository is not a published one, and a successful enrollment simulation is not an enrolled cluster, so the handoff stays Needs external action.

A defect was fixed in the same change: enrollment prerequisites read only the per-installation Disconnected choice and ignored Step 1, so a Disconnected installation reported "Connected. No mirror is needed." when nothing had been chosen for the installation.

## Resolution

1. Press **Check hub** (with **Check enrollment prerequisites** for Option B) using the connection you want to use. Readiness then reads that result with no further request.
2. After you change the hub URL, credential, TLS setting or GitOps namespace, press **Check hub** again. A changed target release does not need a new check: compatibility is recalculated from the same hub facts.
3. A `permission_denied` or `partial` check: give the token read access to the resources it names, or accept that those rows stay Not checked.
4. A `stale` check after a container restart or 15 minutes: press **Check hub**.
5. Nothing needs to be done for BMC, Secret, mirror and permission rows. Check them yourself outside Preflight. Ticking an attestation records that you did, and keeps the row Not checked.
6. To get from Needs external action to a running cluster, publish the generated values to your values repository and enroll or provision the cluster yourself. Preflight never pushes, enrolls or provisions.

## Discovery commands

```bash
# Static identifiers and the freshness rules. No form state, no evidence.
curl -s http://127.0.0.1:8099/api/openshift-agent/acm-readiness/contract | python3 -c "import json,sys; d=json.load(sys.stdin); print(d['contract']['capabilities'], d['evidence']['freshness'])"

# The hub evidence state for a form (use your own saved form JSON; the request carries form state only).
curl -s -X POST http://127.0.0.1:8099/api/openshift-agent/acm-readiness \
  -H 'Content-Type: application/json' -d @form.json \
  | python3 -c "import json,sys; r=json.load(sys.stdin)['readiness']; print(r['hubEvidence']['state'], r['hubEvidence']['reason'])"
```

## Verification

Source level only. Unit tests cover fresh, stale (expired and connection-changed), missing, partial, permission-denied and unavailable evidence, forged claims in the request, attested versus verified rows, an offline run with every network call trapped, and canary secrets in the response, the evidence store and the server log. Server-level tests run the real server against a fake HTTPS hub and count its requests: the readiness endpoint makes none. Runtime verification on a rebuilt container, and against a real hub, was **not** done.

## Simpler

The readiness page only trusts what the Preflight server itself read from your hub a few minutes ago, with the login and address you are using now. If it has not read the hub, it says "not read" instead of guessing. Press Check hub to read it. Even a perfect check cannot make the cluster "ready": you still publish the values and enroll or provision the cluster yourself.
