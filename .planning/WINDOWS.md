---
schema_version: 1
open_count: 1
waived_count: 0
fixed_count: 4
total_count: 5
last_updated: 2026-12-30T19:19:33.124Z
---

# Broken Windows Ledger

> Cross-phase defect register. With `workflow.windows_enforce` enabled, `/gsd-ship` blocks while `open_count > 0`.
> Waive with `gsd-tools windows waive <id> "<reason>"` (reason required).
> Mark fixed with `gsd-tools windows fixed <id>`.

| id | phase | kind | file | line | description | status | reason | recorded_at | resolved_at |
|----|-------|------|------|------|-------------|--------|--------|-------------|-------------|
| 1 | 02 | stub | src/fact-store/store.ts |  | collect, compact, check and maintain return an empty successful result until plan 02-18 | fixed |  | 2026-10-16T19:14:47.479Z | 2026-12-23T16:34:54.868Z |
| 2 | 04 | unrun-verify | src/cli/init-targets.ts |  | plan 04-14 human check not run: gsd-atlas init --agent xcode-claude has not been tried with a real Xcode | fixed |  | 2026-12-23T02:54:54.301Z | 2026-12-23T16:34:54.938Z |
| 3 | 04 | unmet-truth | src/host-transport/hook-route.ts |  | plan 04-25: a host stuck in its own work for more than 5 seconds records nothing for a hook call sent on a kept-alive connection, because Node closes the connection as idle before reading the call; named as a limit in docs/reference/cli.md | fixed |  | 2026-12-23T13:37:04.730Z | 2026-12-23T13:40:54.275Z |
| 4 | 05 | unrun-verify | docs/how-to/check-commits-and-pull-requests.md |  | plan 05-43: the GitHub Actions example of the guide has never run on GitHub, and its clone and build steps were not run | open |  | 2026-12-24T02:55:36.783Z |  |
| 5 | 06 | skipped-test | scripts/code-map-e2e.test.ts | 697 | todo case: before the watcher reports a new file, an answer of the old state carries no mark (indexer and tenant state, plan 06-41) | fixed |  | 2026-12-30T18:36:47.846Z | 2026-12-30T19:19:33.124Z |

````json
[
  {
    "id": 1,
    "kind": "stub",
    "phase": "02",
    "file": "src/fact-store/store.ts",
    "line": null,
    "description": "collect, compact, check and maintain return an empty successful result until plan 02-18",
    "status": "fixed",
    "reason": "",
    "recorded_at": "2026-10-16T19:14:47.479Z",
    "resolved_at": "2026-12-23T16:34:54.868Z",
    "milestone": null
  },
  {
    "id": 2,
    "kind": "unrun-verify",
    "phase": "04",
    "file": "src/cli/init-targets.ts",
    "line": null,
    "description": "plan 04-14 human check not run: gsd-atlas init --agent xcode-claude has not been tried with a real Xcode",
    "status": "fixed",
    "reason": "",
    "recorded_at": "2026-12-23T02:54:54.301Z",
    "resolved_at": "2026-12-23T16:34:54.938Z",
    "milestone": "v0.2"
  },
  {
    "id": 3,
    "kind": "unmet-truth",
    "phase": "04",
    "file": "src/host-transport/hook-route.ts",
    "line": null,
    "description": "plan 04-25: a host stuck in its own work for more than 5 seconds records nothing for a hook call sent on a kept-alive connection, because Node closes the connection as idle before reading the call; named as a limit in docs/reference/cli.md",
    "status": "fixed",
    "reason": "",
    "recorded_at": "2026-12-23T13:37:04.730Z",
    "resolved_at": "2026-12-23T13:40:54.275Z",
    "milestone": "v0.2"
  },
  {
    "id": 4,
    "kind": "unrun-verify",
    "phase": "05",
    "file": "docs/how-to/check-commits-and-pull-requests.md",
    "line": null,
    "description": "plan 05-43: the GitHub Actions example of the guide has never run on GitHub, and its clone and build steps were not run",
    "status": "open",
    "reason": "",
    "recorded_at": "2026-12-24T02:55:36.783Z",
    "resolved_at": null,
    "milestone": "v0.2"
  },
  {
    "id": 5,
    "kind": "skipped-test",
    "phase": "06",
    "file": "scripts/code-map-e2e.test.ts",
    "line": 697,
    "description": "todo case: before the watcher reports a new file, an answer of the old state carries no mark (indexer and tenant state, plan 06-41)",
    "status": "fixed",
    "reason": "",
    "recorded_at": "2026-12-30T18:36:47.846Z",
    "resolved_at": "2026-12-30T19:19:33.124Z",
    "milestone": "v0.2"
  }
]
````
