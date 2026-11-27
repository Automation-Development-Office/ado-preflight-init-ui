---
keywords: ado assistant, local search, show me, walkthrough, documentation search, help, session context, current selection, execution plan
---

# ADO Assistant

## ADO Assistant
<!-- help-id: toolbar.ado_assistant -->

### What is it?
Local documentation search drawer (**not** a language model). Bundled from `scripts/build-assistant-knowledge.py` into `assistant-knowledge.json`.

### What does it do?
`answerQuestion()` ranks role READMEs, troubleshooting entries, the root README, the Preflight user-guide docs, and the per-component guides in `docs/components/`. When you click **Ask Assistant** on a component (or ask about the current selection), answers are grounded in three layers:

1. **What is selected** — live Step 4 selection, environment, readiness (secrets redacted).
2. **What Bootstrap will do** — Step 5 execution plan flags plus known ADO role/playbook seeds.
3. **How it works** — local role README / user-guide citations.

Answers list their **Sources**. A source from a guide opens the exact section in **Documentation**, and a question that names a component is answered from that component's guide (for example its Required fields, Connected and disconnected, or Troubleshooting section). If nothing in the bundle matches, the Assistant says so instead of inventing an answer. Walkthroughs (“Show me”) jump to form sections of the six-step wizard. Follow-ups reuse the previous troubleshooting topic. Selected-component docs outrank generic wizard/Step 6 guides.

### When should I use it?
Ask what a selected component will do in this environment, how Generate Only differs from Controller apply, Git redacted imports, or why an error matches a documented issue — especially disconnected.

### What does it change?
Nothing in the form unless you use Show me navigation helpers. Tokens and passwords are never sent into Assistant context.

### What does it require?
Built knowledge bundle in the image/pod (`python3 scripts/build-assistant-knowledge.py` then UI build/restart). The bundle is generated from the README and the guides; it is not edited by hand.

### How do I verify it worked?
Select **Configure Default Ingress Certificate**, click Ask Assistant, and get `ocp_default_ingress_cert` / current DEV selection — not a generic Bootstrap Step 6 flush/workspace article.
