---
type: Rule Exception
status: stable
title: The store is permitted to use `node:sqlite`
generated:
  by: agent:claude-code
  at: 2026-12-30T11:49:01Z
x-atlas-exception:
  rule: atlas/experimental-api
  api: node:sqlite
  in: src/sqlite
verified:
  - by: human:open-gsd-team
    at: 2026-12-25T20:25:07.023Z
  - by: human:open-gsd-team
    at: 2026-12-30T13:30:20.868Z
x-atlas-approval:
  content-sha256: 0f9a732eec7fc3c7dfb87906bbec3740168c2e4e5cd250d0e3301841550f8a9e
  atlas: 0.1.0-alpha.1
---
Atlas keeps its stores in SQLite with the `node:sqlite` module, which is a part of Node. Atlas uses this module to make
sure that it is not necessary to compile native code for the package to operate.
[ADR 8](https://github.com/open-gsd/gsd-atlas/blob/main/docs/adr/8-sqlite-store.md) (Proposed) records that decision.

In `src`, only the adapter in `src/sqlite` uses the module. When the adapter opens a database, it does a test of the
driver. Atlas also makes sure that a second driver with the same interface, `better-sqlite3`, continues to operate. Thus,
if the module changes, it is sufficient to change the code in one folder. This exception is applicable only to
`src/sqlite`.
