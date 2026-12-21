# ADR: Deployments

- **Status:** Proposed (2026-12-21). Atlas is alpha; this record is an open proposal.
- **Issue:** [#39](https://github.com/open-gsd/gsd-atlas/issues/39)
- **Amends (proposed):** [16-host-process-model](16-host-process-model.md)
- **Part of:** [30-atlas-module-map](30-atlas-module-map.md)
- **Built on:** [PRD](../PRD.md) section 10
- **Checked against:** `main` at 417b812

## Context

"Flexibility is the key, could be an enterprise Azure AKS application, could be one person using it... make the subsystem modular so anyone can build their own deployment but we should deploy on a kubernetes or docker compose." Apple work that needs Xcode needs a Mac.

## Decision

1. **Deployments are compositions of the same modules,** not a seam of their own. They differ only in which adapters fill the Guide transport, the memory port, the SDK providers and the Swift index transport ([30](30-atlas-module-map.md)).
2. **Solo:** a local install, CLI and MCP over stdio or a local socket, with the host process model of [16](16-host-process-model.md); MemPalace installed beside it as a Python tool or run as a container.
3. **Reference deployments:** Docker Compose and Kubernetes, with Azure AKS as the enterprise case. The Guide is reached over socket or HTTP; MemPalace runs as its own container.
4. **Apple work on a server** uses a Mac runner: it builds Apple SDK facts for the SDK Catalog ([33](33-sdk-catalog.md)) and answers precise Swift questions for the Code Map ([34](34-code-map-routing.md)) at a commit.
5. **Build your own:** every module is deployable on its own, with documented configuration.
6. **The team store stays open.** Whether team deployments keep SQLite per repository or use a server database is evaluated for the Docker Compose and Kubernetes deployments (PRD section 14.2).

## Consequences

- Session state in the Guide needs sticky routing across replicas until a shared ledger exists.
- Hooks still need Atlas running where the code is edited, because a server cannot see a developer's uncommitted edits.

Sources: PRD sections 10 and 14.2; the Open GSD team's answers of 2026-12-21.
