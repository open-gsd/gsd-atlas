---
created: 2026-12-23T02:16:35.366Z
title: Add an allowed range setting for the hook port
area: host/hooks
severity: minor
files:
  - src/cli/init.ts
  - src/cli/init-hooks.ts
  - src/host/config.ts
---

## Problem

Plan 04-13 (Phase 4) makes `gsd-atlas init` pick a free port for each user and save it as `host.hookPort`, instead of the fixed 46375. Some people need to limit which ports a program may use, for example because of a firewall or a company policy. Until this exists, the only control is one exact port with `--hook-port <n>`.

Decision by the Open GSD team, 2026-12-22: "pick a port, but also after MVP create an 'allowed range' if someone wants to limit what ports are used."

After the MVP. Not part of Phase 4.

## Solution

TBD. A user config setting that limits what init may pick and what `--hook-port` accepts. Still to decide: what happens when a saved port is outside a range set later, and when no port in the range is free.
