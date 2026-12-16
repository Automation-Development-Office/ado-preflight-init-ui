---
id: tls-layers
component: TLS trust layers
status: resolved
keywords: TLS layers, independent TLS, certificate trust, skip TLS, disconnected TLS, Preflight TLS, Contoller TLS, Galaxy TLS, OpenShift registry TLS, GIT_SSL_NO_VERIFY, GALAXY_IGNORE_CERTS, additionalTrustedCA, insecureRegistries, How do I trust my internal Automation Hub certificate, Where do I configure Controller Git SSL
---

# Independent TLS verification layers

ADO Preflight, AAP Contoller, Galaxy/Hub, and OpenShift each verify TLS in their own layer. Disabling verification in one layer does **not** necessarily affect the others.

Disconnected environments do **not** inherently require disabling TLS verification. Prefer installing trusted internal CA certificates.

## Connection matrix

| Connection | Configuration |
|------------|---------------|
| Preflight → AAP API | Configure AAP → General → **Skip TLS certificate verification for self-signed certificates** (`aap.skip_tls_verify`) |
| Preflight → Git | Step 2 → Advanced Git Settings → **Skip Preflight Git TLS certificate verification** (`git.skip_tls_verify`) |
| Contoller → Git (project sync) | Trusted CA on Contoller, or lab opt-in **Allow Controller-wide Git TLS bypass** / `AWX_TASK_ENV.GIT_SSL_NO_VERIFY` — see [TLS-001](git-tls.md) |
| Contoller → Galaxy / Hub collections | Trusted CA, or lab **Ignore Ansible Galaxy SSL Certificate Verification** / `GALAXY_IGNORE_CERTS` / Preflight `aap.ignore_galaxy_cert` — see [TLS-002](tls-002-galaxy-ssl.md) |
| Preflight / Skopeo → Hub registry | Registry credential `verify_ssl` and related Hub EE settings |
| OpenShift CRI-O → Hub registry (EE pull) | `image.config.openshift.io` `additionalTrustedCA` or lab `insecureRegistries` — see [TLS-003](tls-003-ee-imagepull.md) |

## Common misconceptions

- Preflight Git skip TLS does not fix Contoller project sync Git failures.
- AAP API skip TLS does not fix Git, Galaxy, or EE image pulls.
- Successful Preflight Hub publication does not prove Contoller can download collections or that OpenShift can pull EE images.
- Successful Skopeo push does not prove OpenShift CRI-O trusts the registry.
- `ImagePullBackOff` alone is not proof of a certificate problem — read the underlying event (`x509`, `unauthorized`, `manifest unknown`, and so on).

## Security

Prefer CA-based trust for production and regulated environments. Lab TLS bypasses (`GIT_SSL_NO_VERIFY`, `GALAXY_IGNORE_CERTS`, `insecureRegistries`) must be explicit, reviewed, and not applied automatically from a Preflight checkbox intended for a different layer.

The ADO Assistant indexes these entries for offline search. It does not execute Contoller or OpenShift security configuration changes.

## Related entries

- [TLS-001 — Contoller Git project sync](git-tls.md)
- [TLS-002 — Galaxy collection download TLS](tls-002-galaxy-ssl.md)
- [TLS-003 — EE ImagePullBackOff / OpenShift registry trust](tls-003-ee-imagepull.md)
