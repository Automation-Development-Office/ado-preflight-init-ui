---
keywords: configure aap, hub, galaxy, authentication, keycloak, credentials, license, aap tools, difference install configure
---

# Configure AAP

Sidebar **CONFIGURE & TOOLS → Configure AAP**. Day-2 Contoller/Hub configuration forms.

## Configure AAP workspace
<!-- help-id: qa.configure_aap -->

### What is it?
Isolated draft with tabs: General, License, Hub, AAP tools, Galaxy, Add authentication, Credentials. **Install AAP** and **Onboard** tabs are omitted here (still present on wizard Step 3).

### What does it do?
Edits existing `aap.*` / Hub / Galaxy / auth / credential fields with the same handlers as the wizard. Apply copies eligible fields; does not change `aap.enabled` or install flags.

### Install AAP vs Configure AAP
Install creates a new platform. Configure assumes Contoller/Hub already exist (or will after a separate install). See [Install AAP](install-aap.md).

### When should I use it?
Attach license, Hub EE/collections, Galaxy credentials, Keycloak OIDC, vault/machine credentials without opening Install.
