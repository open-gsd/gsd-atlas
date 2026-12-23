---
phase: 04
review: 04-REVIEW.md
titles: json
findings:
  - id: WR-05
    severity: warning
    disposition: fixed
    title: "An outage note is taken for a reply that nobody receives"
  - id: WR-06
    severity: warning
    disposition: fixed
    title: "A link that another user can replace is registered to run at every session start"
  - id: WR-07
    severity: warning
    disposition: fixed
    title: "The repository and temporary-folder refusals are bypassed by letter case"
  - id: CR-01
    severity: critical
    disposition: fixed
    title: "A verdict is reused across repositories, sessions and event kinds that share an id"
  - id: CR-02
    severity: critical
    disposition: fixed
    title: "`atlas_tell` publishes a top-level `oneOf` input schema"
  - id: WR-01
    severity: warning
    disposition: fixed
    title: "Hook calls the host refuses leave no trace, and edits go unchecked"
  - id: WR-02
    severity: warning
    disposition: fixed
    title: "Draining a host with a request in flight records the exit as `idle`"
  - id: WR-03
    severity: warning
    disposition: fixed
    title: "`ask how` and `ask impact` always report `tier: \"grammar\"`"
  - id: WR-04
    severity: warning
    disposition: fixed
    title: "A request to the host has no time limit"
  - id: IN-01
    severity: info
    disposition: fixed
    title: "Every kind of request is sent again after a lost connection"
  - id: IN-02
    severity: info
    disposition: fixed
    title: "A newer client gives up while an older host finishes a long drain"
  - id: IN-03
    severity: info
    disposition: fixed
    title: "A damaged token file is never repaired"
  - id: IN-04
    severity: info
    disposition: fixed
    title: "An old host that lost its files can remove its successor's socket"
open: 0
total: 13
recorded: 2026-12-23T14:47:04.537Z
---

# Phase 04: Code Review Disposition

| Finding | Severity | Disposition | Source |
|---------|----------|-------------|--------|
| WR-05 | warning | fixed | 04-REVIEW-FIX.md |
| WR-06 | warning | fixed | 04-REVIEW-FIX.md |
| WR-07 | warning | fixed | 04-REVIEW-FIX.md |
| CR-01 | critical | fixed | 04-REVIEW-FIX.md (not in the current review) |
| CR-02 | critical | fixed | 04-REVIEW-FIX.md (not in the current review) |
| WR-01 | warning | fixed | 04-REVIEW-FIX.md (not in the current review) |
| WR-02 | warning | fixed | 04-REVIEW-FIX.md (not in the current review) |
| WR-03 | warning | fixed | 04-REVIEW-FIX.md (not in the current review) |
| WR-04 | warning | fixed | 04-REVIEW-FIX.md (not in the current review) |
| IN-01 | info | fixed | 04-REVIEW-FIX.md (not in the current review) |
| IN-02 | info | fixed | 04-REVIEW-FIX.md (not in the current review) |
| IN-03 | info | fixed | 04-REVIEW-FIX.md (not in the current review) |
| IN-04 | info | fixed | 04-REVIEW-FIX.md (not in the current review) |

Dispositions: `open` (recorded, not yet triaged), `fixed`, `skipped`, `deferred`.
Set `deferred` by hand and put the reason in the Source cell; both are preserved. A `|` in the reason is kept as prose and escaped on the next run.
Re-running the gate keeps every row it can. A row the current review no longer reports is kept and its Source cell flagged, so a finding does not leave this record silently. ONE exception: when a finding id is REUSED by a different finding, the earlier decision cannot keep a row — the id is taken — and it is dropped. A RECORDED decision (anything but `open`) is named on the console when that happens; a row still at `open` is replaced silently, because `open` records no decision to lose.
