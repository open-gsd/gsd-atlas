---
type: Rule Exception
status: draft
title: The store may use node:sqlite
generated:
  by: agent:claude-code
  at: 2026-12-24T03:18:30Z
x-atlas-exception:
  rule: atlas/experimental-api
  api: node:sqlite
  in: src/sqlite
---
Atlas keeps its stores in SQLite through the `node:sqlite` module that comes with Node, so that the package needs no
native build to work. [ADR 8](https://github.com/open-gsd/gsd-atlas/blob/main/docs/adr/8-sqlite-store.md) (Proposed)
records that choice.

The module is used behind one adapter in `src/sqlite`, which tests the driver when it opens a database. A second driver,
`better-sqlite3`, is kept working behind the same interface. A change in the module is therefore met in one folder, and
the exception asks for nothing outside it.
