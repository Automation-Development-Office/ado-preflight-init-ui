---
keywords: troubleshooting, errors, recovery, safe actions, diagnostics
---

# Troubleshooting (Preflight Init)

For collection/runtime failures, prefer `docs/troubleshooting/*.md` entries (structured Problem / Root cause / Resolution). This page covers Init-UI recovery.

## Safe actions

| Action | Safe? | Notes |
|---|---|---|
| Download scrubbed JSON | Yes | Redacts secrets |
| Download JSON | Local only | Contains secrets — do not share |
| Flush pod workspace | Destructive to pod clone | Form kept; remote Git untouched |
| Flush + collections | More destructive | Slower next bootstrap |
| Deploy preflight UI | Changes cluster | Explicit click |
| Run Bootstrap | Writes pod (+ optional push) | Needs vault password |

## Common UI questions

- Download vs scrubbed → [toolbar-and-json.md](toolbar-and-json.md)
- Flush scope → [bootstrap-execution.md](bootstrap-execution.md)
- Install vs Configure AAP → [install-aap.md](install-aap.md) / [configure-aap.md](configure-aap.md)
- Git tools gated → [git-configuration.md](git-configuration.md)
