---
created: 2026-12-23T18:20:00.000Z
title: Move the precise tier to TypeScript 7
area: precise-resolver
severity: major
files:
  - src/precise-resolver/typescript/worker.ts
  - src/precise-resolver/typescript/relations.ts
  - src/precise-resolver/typescript/compiler.ts
  - src/project-model/install.ts
---

## Problem

Atlas ships TypeScript 6.0.3, the newest 6.x. The newest TypeScript is 7.1.2. Its package root exports only the version; the programming interface is at `typescript/sync` and `typescript/async`, and it is not the classic one that the compiler worker is written for. A project with TypeScript 7 therefore gets its precise answers from the bundled 6.0.3, with the diagnostic `compiler_fallback`.

Decision by the Open GSD team, 2026-12-23: keep 6.0.3 for 0.1.0-alpha.0 and plan the move as its own work right after the alpha.

## Solution

TBD. ADR 5 proposes one adapter for 6.x and one for 7.x. Its amendment has to record that 7.1 moved the interface from `typescript/unstable/sync` to `typescript/sync`. Atlas already recognizes both layouts (`project-7-unstable`, `project-7-sync`). Still to decide: whether 7.x becomes the bundled compiler, and what happens to projects that use 6.x.
