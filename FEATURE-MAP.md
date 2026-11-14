# Preflight feature map

This is the preservation checklist for a visual redesign. It inventories the live `ado-preflight-ui` controls and names where each one sits in the workspace prototype.

The prototype does not replace the app. JSON shape, `/api/bootstrap`, the Ansible collection, and the RHBK inheritance fixes stay where they are.

## Layout choice

Installs & Configuration is a **selection catalog**. ADO's existing dependencies still decide order. It is not a free-form workflow builder.

Bootstrap execution state stays on the server in the real app. The prototype only simulates that: run `pf-1842` survives section changes in the page, and field edits do not rewrite that run.

## Global toolbar

| Current control | Live location | New home |
| --- | --- | --- |
| ADO Assistant | Masthead | Top bar, every section |
| Light / dark theme | Masthead | Top bar |
| ADO Collection Documentation | `?` menu | Book menu and Documentation |
| ADO Preflight UI Documentation | `?` menu | Book menu and Documentation |
| Show known bugs | `?` menu | Book menu and Documentation |
| Show Collections | `?` menu | Automation & Tools |
| Upload JSON | Core Environment header | Import JSON |
| Download JSON | Actions | Export JSON and Actions |
| Download scrubbed JSON | Actions | Export JSON and Actions |
| Upload encrypted JSON to Git | Actions | Export JSON and Actions |

## Environment & Git

Replaces the Core, Git, and AAP wizard steps. Navigation is not locked. Required fields stay marked. The live wizard is still Core → Components → Git → AAP, or Core → AAP → Git when Install AAP is on.

| Current control | New home |
| --- | --- |
| Environment type, base domain, additional environments | Environment & Git |
| OpenShift API host, token, skip TLS | Environment & Git |
| Apps-domain hostname fill | Same rule, noted on the apps domain field |
| Git SCM, URL, branch, token, auto-push | Environment & Git |
| Using AAP / Not using AAP | Environment & Git |
| Vault password, Show/Hide, 30 second remask | Environment & Git |
| AAP tabs: General, Install AAP, License, Hub, AAP tools, Galaxy, Add authentication, Onboard, Credentials | Tab strip on Environment & Git |

## Installs & Configuration

| Current control | New home |
| --- | --- |
| Platform catalogs (OpenShift, RHEL, Satellite, Patching, AWS, Provisioning) | Install cards |
| Component checkboxes | Chips on the OpenShift card |
| Platform picker when a component has more than one target | Stays with the install card in the live form |
| OpenShift Tools tab itself | Moves to Onboarding, not here |

## Components & Configuration

| Current control | New home |
| --- | --- |
| Per-component forms | Shown only for selected workflows |
| RHBK install / realm / client status | Identity card |
| Keycloak hostname, realm, client | One shared connection |
| OpenShift OAuth copy of those values | Reads the shared connection |
| Secret Show/Hide | Same pattern on secret fields |

## Automation & Tools

| Current control | New home |
| --- | --- |
| Collections and local Ansible tools | Tool card |
| Run generated playbooks, per-step Options, `?` explain | Tool card; explain still opens ADO Assistant |
| Workflow preview | Button on Bootstrap Execution and a tool card |
| Deploy to OpenShift | Tool card |
| Flush pod workspace, flush + collections | Actions menu |
| Reset form | Actions menu |
| Verbosity | Bootstrap Execution toolbar |

## Onboarding Tools

| Current control | New home |
| --- | --- |
| OpenShift agent / install configure | Onboarding |
| install-config, agent-config, imageset, field manual, kernel arguments | Named on that card |
| Catalog operator lookup and selection | Onboarding |

## Bootstrap console

| Current control | New home |
| --- | --- |
| Run Bootstrap | Primary button. Disabled while a run is active |
| A- / size / A+ | Console zoom cluster, including the persistent drawer |
| Raw or highlighted output | Console toolbar |
| Download log | Console toolbar. Uses the stored run, not only the cleared display |
| Search and Clear | Console toolbar |
| Logs | Debug tab |
| Events, Summary, Preflight JSON, Extra Vars, Repo Tree, Generated Configs, Runtime | Debug tabs |
| Pod Terminal, reconnect by switching tabs | Reconnect control. No shell in the prototype |
| Running / complete / failed banners and runtime | Run pill, history, drawer |

## New console behavior

| Control | Behavior in the prototype |
| --- | --- |
| Workflow / Console / Split | Three layouts of the same run |
| Click a stage | Filters the console to that stage |
| Copy | Copies visible lines |
| Clear display | Hides lines on screen and keeps them for download |
| Auto-scroll | Can be paused |
| Full screen | Execution view fills the window. Escape leaves it |
| Persistent drawer | Visible on every section except Bootstrap Execution |
| Run identity | `pf-1842` stays put while you change sections |
| Edit lock | Changing a field tells you the current run is unchanged |

## Left on the server

These stay in `ado-preflight-ui` and the collection. The prototype does not call them.

- `POST /api/bootstrap` and `GET /api/bootstrap/result`
- Log polling and the recap
- Pod terminal WebSocket `/api/terminal/ws`
- Vault encrypt and git push
- PackageManifest lookup
- Preflight JSON schema and component registry
- Controller workflow preview data
- RHBK inheritance and the other open form bugs
