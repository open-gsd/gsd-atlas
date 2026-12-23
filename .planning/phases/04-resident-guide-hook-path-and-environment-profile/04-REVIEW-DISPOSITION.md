---
phase: 04
review: 04-REVIEW.md
titles: json
findings:
  - id: CR-01
    severity: critical
    disposition: open
    title: "A verdict is reused across repositories, sessions and event kinds that share an id"
  - id: CR-02
    severity: critical
    disposition: open
    title: "`atlas_tell` publishes a top-level `oneOf` input schema"
  - id: WR-01
    severity: warning
    disposition: open
    title: "Hook calls the host refuses leave no trace, and edits go unchecked"
  - id: WR-02
    severity: warning
    disposition: open
    title: "Draining a host with a request in flight records the exit as `idle`"
  - id: WR-03
    severity: warning
    disposition: open
    title: "`ask how` and `ask impact` always report `tier: \"grammar\"`"
  - id: WR-04
    severity: warning
    disposition: open
    title: "A request to the host has no time limit"
  - id: IN-01
    severity: info
    disposition: open
    title: "Every kind of request is sent again after a lost connection"
  - id: IN-02
    severity: info
    disposition: open
    title: "A newer client gives up while an older host finishes a long drain"
  - id: IN-03
    severity: info
    disposition: open
    title: "A damaged token file is never repaired"
  - id: IN-04
    severity: info
    disposition: open
    title: "An old host that lost its files can remove its successor's socket"
open: 10
total: 10
recorded: 2026-12-23T04:23:23.309Z
---

# Phase 04: Code Review Disposition

| Finding | Severity | Disposition | Source |
|---------|----------|-------------|--------|
| CR-01 | critical | open | - |
| CR-02 | critical | open | - |
| WR-01 | warning | open | - |
| WR-02 | warning | open | - |
| WR-03 | warning | open | - |
| WR-04 | warning | open | - |
| IN-01 | info | open | - |
| IN-02 | info | open | - |
| IN-03 | info | open | - |
| IN-04 | info | open | - |

Dispositions: `open` (recorded, not yet triaged), `fixed`, `skipped`, `deferred`.
Set `deferred` by hand and put the reason in the Source cell; both are preserved. A `|` in the reason is kept as prose and escaped on the next run.
Re-running the gate keeps every row it can. A row the current review no longer reports is kept and its Source cell flagged, so a finding does not leave this record silently. ONE exception: when a finding id is REUSED by a different finding, the earlier decision cannot keep a row — the id is taken — and it is dropped. A RECORDED decision (anything but `open`) is named on the console when that happens; a row still at `open` is replaced silently, because `open` records no decision to lose.
