# ADO Assistant preview

The drawer is offline local search over ADO + Preflight documentation. It does
**not** run a language model and must not depend on cloud AI.

## Session-aware answers (three information kinds)

When **Ask Assistant** is used from a component (or a question names the current
selection), answers prefer live Preflight session context over generic wizard
docs. Each contextual answer separates:

| Kind | Source |
|------|--------|
| **What is selected** | Live form state (environment, step, components, redacted config, readiness) |
| **What Bootstrap will do** | Step 5 execution plan + curated ADO role/playbook/JT facts |
| **How it works** | Local role READMEs and Preflight user-guide docs |

Secrets (tokens, passwords, PEMs) are never included in Assistant context — only
`(set)` / `(empty)` markers. Selection uses live `component_apps` /
`component_options`, not stale `selected_component_apps`.

Generate Only / Simulation answers must not claim Controller apply runs in that
mode. Cluster changes happen when Controller JTs (or local playbooks) run after
publish/sync — not merely because scaffolding finished.

Guided workflows still cover:

- **Install AAP on OpenShift**
- **Not using AAP** (generate the playbook repo in the pod, then run generated playbooks)

Ask / search also covers curated topics such as ACM Fleet Management, **OpenShift OIDC / Keycloak read
failures**, **RHBK Client-only playbook selection**, **MinIO OIDC / Keycloak
client failures**, the collection-wide **Ansible `no_log` overrides** audit,
and **TLS / certificate trust** entries (**TLS-001** Contoller Git sync,
**TLS-002** Galaxy/Hub SSL, **TLS-003** EE ImagePullBackOff / OpenShift registry
trust, plus the independent TLS layers matrix) via `docs/troubleshooting/`.
Paste exact error lines (for example `ImagePullBackOff`, `GIT_SSL_NO_VERIFY`,
`GALAXY_IGNORE_CERTS`, `CERTIFICATE_VERIFY_FAILED`) for offline retrieval.
Secure CA-based resolutions are documented first; lab TLS bypasses are labelled
as alternatives. The Assistant does not apply Contoller or OpenShift security
changes. Questions about **Configure Default Ingress Certificate** and **NFS CSI
/ NFS StorageClass** are answered from the matching component guides in
`docs/components/` and cite the role README as a second source, so the wording
always matches the form.

### Sources open the cited section

Each answer from the Preflight documentation lists its sources. A source taken
from a guide carries the section it came from, and clicking it opens that
section in the **Documentation** workspace (not just the top of the file).
Section ids are the same ones the documentation viewer builds from headings
(`src/docSlug.mjs`). Questions that name a component (for example “What are the
required fields for RHEL?” or “How does STIG work in a disconnected
environment?”) are routed to that component's guide and to the section that
matches the wording: Purpose, Prerequisites, Required fields, Field reference,
Options, Connected and disconnected, What runs, What happens on run, Verify,
Troubleshooting, or Implementation status. Roadmap pages answer only questions
that mention the roadmap, a phase, or a plan.

Bootstrap Console **Ask Assistant** beside a failed run seeds the drawer with
the failed playbook name, task, exit code, and sanitized reason so the offline
search can match those guides without retyping the failure.

### Keeping troubleshooting in sync with the collection

1. `scripts/audit-collection-no-log.py` scans the sibling `ado` checkout and
   writes `docs/troubleshooting/ansible-no-log-overrides.md` (source-backed
   overrides only; no invented flags).
2. `scripts/build-assistant-knowledge.py` refreshes that audit when `../ado`
   exists, then indexes all `docs/troubleshooting/*.md` into
   `public/assistant-knowledge.json`.
3. Documentation workspace and ADO Assistant use the same bundle — do not
   duplicate troubleshooting text elsewhere.

Do not recommend `-e no_log=false`; only role-specific variables listed in the
audit (for example `-e rhbk_no_log=false` for `rhbk_client`) are supported.

All bundled role READMEs are available for lookup, including their examples.
Unknown role names do not produce fabricated examples. The historical/misspelled
`install_keycloak` / `install_keyclaok` names are explicitly identified as
unavailable and mapped to the actual `install_rhbk` README if it is present in
the selected collection.

## Offline knowledge

`scripts/build-assistant-knowledge.py` reads READMEs and `docs/**/*.md` from the
same `infra-automation_development_office-*.tar.gz` Preflight executes (`sort -V` / numeric version order),
plus the root `README.md`, preflight docs, `docs/troubleshooting/*.md`,
**`docs/preflight-user-guide/**`** (the six-step guide), and
**`docs/components/*.md`** (one guide per catalog component). These are the
single maintained source; the Assistant keeps no separate copy of their text.
When the ado checkout is
next to preflight, it also indexes `AGENTS.md`. The image build runs this
script after the tarball is copied and writes `dist/assistant-knowledge.json`.
Stable UI help IDs live in `src/uiHelpRegistry.mjs`; coverage is asserted by
`tests/ui-help-coverage.test.mjs`.
The generated JSON records
the archive name and SHA-256. Nothing is fetched from the network. The container
regenerates this bundle from its baked archive during image build. Source builds
must refresh it before `npm run build`. The UI renders documentation as plain
text, never as executable HTML. No model or deployment action is inferred from
README instructions. Questions and answers are kept only in browser memory.

## Proposed same-pod inference, pending assets

The eventual inference runtime belongs in a container in the Preflight pod and
must use a model already in the offline delivery or preloaded storage. Preflight
must not download models at startup or depend on another host. UI walkthrough
controls remain allowlisted and independent of generated model text. Do not send
form passwords, API tokens, or raw preflight exports into model context.

No model weights, runtime image, or third-party AI documentation have been
redistributed as part of this preview. Hardware requirements and model quality
have not been benchmarked. The following are candidates, not installed components
or assertions of commercial support:

- Red Hat's RHEL 10 disconnected command-line assistant is documented as a
  **Developer Preview**, intended for a single system. Its installer is not a
  drop-in Preflight pod sidecar. See the official [disconnected assistant
  documentation](https://docs.redhat.com/en/documentation/red_hat_enterprise_linux/10/html/interacting_with_the_command-line_assistant/containerized-command-line-assistant-for-disconnected-environments).
- Red Hat AI Inference is a containerized serving option. Choose its exact image,
  model format, and resource requirements against the [supported configurations](https://docs.redhat.com/en/documentation/red_hat_ai/3/html/supported_product_and_hardware_configurations/about-supported-configurations_supported-configurations).
- IBM Granite is a candidate for a locally served model. The official
  [Granite 4.0 micro model card](https://huggingface.co/ibm-granite/granite-4.0-micro)
  identifies Apache-2.0 licensing. This is not a determination that every runtime,
  quantization, image, or model variant has the same terms or Red Hat support.

Before adding binary assets, pin the model revision, runtime digest, and checksums;
retain the applicable LICENSE/NOTICE files; and review runtime/subscription and
redistribution terms separately. Red Hat's [validated-model documentation](https://docs.redhat.com/en/documentation/red_hat_ai/3/html-single/validated_models/validated_models)
explicitly notes that third-party models retain their original provider licenses.
No blanket license clearance is claimed here.

## Verification

- `python3 scripts/build-assistant-knowledge.py`
- `node --test tests/assistant-knowledge.test.mjs tests/assistant-session-context.test.mjs`
- `npm run build`
- Browser (:8099): Ask Assistant on **Configure Default Ingress Certificate** in
  DEV returns the three-section answer with `ocp_default_ingress_cert` — not a
  generic Step 6 flush/workspace article; Show me still navigates Install AAP /
  Not using AAP without changing values.

Full model inference and disconnected container deployment remain untested until
model/runtime assets are supplied and built. The preview does not change the
preflight JSON contract, ADO role behavior, or bootstrap execution.
