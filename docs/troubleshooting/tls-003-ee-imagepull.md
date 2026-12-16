---
id: tls-003
component: AAP execution environment / OpenShift registry TLS
status: resolved
keywords: TLS-003, ImagePullBackOff, ErrImagePull, Receptor detail, Error creating pod, container failed to start, x509 certificate signed by unknown authority, x509: certificate signed by unknown authority, CRI-O registry certificate, OpenShift registry trust, additionalTrustedCA, insecureRegistries, Automation Hub image pull, ADO EE image pull, Skopeo push succeeds but AAP job fails, execution environment registry certificate, Back-off pulling image, Failed to pull image, pinging container registry, ado-ee, Hub registry
---

# TLS-003 — AAP execution environment fails with ImagePullBackOff on OpenShift

## Problem

An AAP job template fails before Ansible execution begins.

The execution environment has been successfully published to Automation Hub and registered in Contoller, but OpenShift cannot pull the image when creating the automation job pod.

## Symptoms

- Contoller job shows Receptor detail: Error creating pod / ImagePullBackOff
- OpenShift events: Failed to pull image, ErrImagePull, Back-off pulling image
- Underlying pull error may be certificate-related (`x509: certificate signed by unknown authority`) or a different cause (unauthorized, manifest unknown, DNS, timeout)
- Skopeo / Preflight Hub EE push succeeded, but Contoller jobs still fail to start

## Error text

```text
Receptor detail:
Error creating pod: container failed to start, ImagePullBackOff

Failed to pull image
"aap.apps.cluster.example.com/ado-ee:latest":
unable to pull image:
initializing source docker://aap.apps.cluster.example.com/ado-ee:latest:
pinging container registry:
Get "https://aap.apps.cluster.example.com/v2/":
tls: failed to verify certificate:
x509: certificate signed by unknown authority

ErrImagePull
Back-off pulling image
ImagePullBackOff
```

## Root cause

OpenShift's container runtime (CRI-O) does not trust the certificate authority used by the Automation Hub container registry.

The execution environment is pulled by the **OpenShift node**, not by the Preflight application.

Disabling TLS verification in Preflight, Skopeo, or the AAP registry credential does **not** automatically change OpenShift node-level registry trust.

A successful Skopeo upload does **not** prove OpenShift can pull the uploaded image.

See also [Independent TLS verification layers](tls-layers.md).

## Affected environments

- AAP on OpenShift that pulls EE images from Private Automation Hub
- Hub registries with internal or self-signed certificates
- Disconnected labs where Hub and Contoller share a cluster apps domain with a private CA

## Discovery

**ImagePullBackOff is a general symptom.** Do not assume it is a certificate issue until the underlying event text is known.

| Underlying error | Likely cause |
|------------------|--------------|
| `x509: certificate signed by unknown authority` | Registry CA not trusted |
| `unauthorized` | Invalid or missing registry credentials |
| `authentication required` | Registry authentication problem |
| `manifest unknown` | Image repository or tag does not exist |
| `no such host` | DNS resolution failure |
| `connection refused` | Registry endpoint or network problem |
| `i/o timeout` | Network, firewall, or registry availability |

Run against the OpenShift cluster that hosts the AAP execution pods:

```bash
oc get events -A --sort-by=.lastTimestamp \
  | grep -Ei 'Failed|BackOff|pull image|unauthorized|x509' \
  | tail -40
```

Inspect the affected execution pod if it still exists:

```bash
oc -n aap get pods
oc -n aap describe pod <automation-job-pod>
```

Check cluster image configuration and machine config pools:

```bash
oc get image.config.openshift.io cluster -o yaml
oc get mcp
```

In AAP: **Automation Execution → Infrastructure → Execution Environments** — confirm:

- Correct execution environment selected
- Correct registry hostname
- Correct image repository and tag
- Correct registry credential association
- Appropriate image pull policy

Verify the image exists in Automation Hub.

## Resolution

### Recommended secure resolution — OpenShift additional trusted CA

Configure OpenShift to trust the CA that signed the Automation Hub registry certificate.

OpenShift supports registry-specific CA trust through `image.config.openshift.io/cluster` → `spec.additionalTrustedCA`.

The referenced ConfigMap must exist in the `openshift-config` namespace.

**Before applying:** inspect whether `additionalTrustedCA` already references a ConfigMap. If one already exists, **merge** the new registry CA into that ConfigMap. Do not replace the reference and remove trust for other registries.

Back up the current image configuration and any existing CA ConfigMap before modification.

Use a trusted CA certificate chain from an authorized source. Do not blindly trust certificates retrieved from an unverified endpoint.

Example when no `additionalTrustedCA` ConfigMap exists yet (replace the registry hostname and CA path):

```bash
REGISTRY="aap.apps.cluster.example.com"
CA_FILE="/path/to/internal-ca-chain.pem"

oc create configmap ado-registry-ca \
  -n openshift-config \
  --from-file="${REGISTRY}=${CA_FILE}"

oc patch image.config.openshift.io cluster \
  --type=merge \
  -p '{"spec":{"additionalTrustedCA":{"name":"ado-registry-ca"}}}'
```

For registries that use a nonstandard port, OpenShift ConfigMap keys use two dots in place of the hostname/port colon (for example `registry.example.com..5000`).

### Alternative resolution — DEV and disconnected labs (insecure registry)

For **explicitly authorized** lab environments only, configure the Automation Hub registry as an insecure registry. This is a cluster-level change and requires appropriate administrative permissions.

Preserve existing registry entries. Confirm the target cluster before applying changes.

```bash
REGISTRY="aap.apps.cluster.example.com"
BACKUP="$HOME/image-config-backup-$(date +%Y%m%d-%H%M%S).yaml"

echo "=== Current cluster ==="
oc whoami --show-server || exit 1

echo "=== Backup image configuration ==="
oc get image.config.openshift.io cluster -o yaml > "$BACKUP" || exit 1

echo "=== Add registry exception ==="
PATCH=$(oc get image.config.openshift.io cluster -o json |
  jq -c --arg registry "$REGISTRY" '
  {
    spec: {
      registrySources: {
        insecureRegistries:
          ((.spec.registrySources.insecureRegistries // [])
          + [$registry] | unique)
      }
    }
  }')
[ -n "$PATCH" ] || exit 1
oc patch image.config.openshift.io cluster --type=merge -p "$PATCH" || exit 1

echo "=== Verify configuration ==="
oc get image.config.openshift.io cluster \
  -o jsonpath='{.spec.registrySources.insecureRegistries}'
echo
echo "=== Machine config pools ==="
oc get mcp
echo "Backup: $BACKUP"
```

Do **not** automatically configure insecure registries based solely on a Preflight Skip TLS checkbox.

### If the underlying error is not x509

| Error | Direction |
|-------|-----------|
| `unauthorized` / `authentication required` | Fix Contoller registry credential username/password/token and EE credential association |
| `manifest unknown` | Confirm Hub image name/tag (for example `ado-ee:latest`) and that the push succeeded |
| DNS / connection / timeout | Fix network, DNS, routes, and registry availability — not CA trust |

## Preflight configuration

| Setting | UI location | Field | Effect |
|---------|-------------|-------|--------|
| Push ADO EE image to AAP Hub | Configure AAP → Hub → Execution Environment | `aap.hub_push_ee` | Publishes the image; does not configure OpenShift node trust |
| Registry authentication / verify SSL | Hub EE registry credential | `aap.container_registry_credential.verify_ssl` | Contoller/Skopeo credential TLS — not CRI-O trust |
| Skip TLS for AAP API | Configure AAP → General | `aap.skip_tls_verify` | Contoller API only |

OpenShift registry trust is configured on the **cluster**, not by Preflight TLS checkboxes.

## Verification

Monitor machine configuration convergence:

```bash
oc get mcp -w
```

Wait for affected pools to finish updating and confirm they are not degraded. Registry changes can trigger node configuration updates, draining, or service disruption depending on OpenShift version and configuration.

Then:

1. Relaunch the failed AAP job.
2. Confirm the automation job pod starts.
3. Confirm the execution environment image pulls successfully.
4. Confirm Ansible execution begins.
5. Confirm the expected ADO collection and roles are available.
6. Confirm the job completes successfully.

## Security considerations

An insecure registry exception weakens container image transport security and may permit unencrypted registry communication. Production, regulated, and disconnected environments should use trusted internal CA certificates wherever possible.

Disconnected environments do **not** inherently require disabling TLS verification.

The ADO Assistant documents diagnosis and resolution. It does **not** patch OpenShift image configuration or execute `oc` changes.

## Simpler

Hub has the EE image, but the OpenShift node cannot pull it. Read the pull event: if it says `x509`, trust the Hub registry CA on the cluster (or, lab only, mark that registry insecure). Preflight Skip TLS does not fix node pulls.

## Related

- [Independent TLS verification layers](tls-layers.md)
- [TLS-002 — Galaxy / Hub SSL during project sync](tls-002-galaxy-ssl.md)
