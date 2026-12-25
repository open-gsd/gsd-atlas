---
created: 2026-12-25T20:40:54.000Z
title: Check around shell commands only in projects with a confirmed profile
area: host/hooks
severity: major
files:
  - src/host/diff-check.ts
  - src/host-transport/hook-route.ts
  - docs/reference/what-atlas-checks.md
---

## Problem

`gsd-atlas init` installs the hooks for the user, so they run in every project on the machine. The check around shell commands also looks at projects where nobody confirmed a profile. It can only advise there, and it costs time: before plans 05-68 and 05-69 it slowed another project down badly.

Decision by the Open GSD team, 2026-12-25: in a project without a confirmed profile the check around shell commands stays quiet. Advice before an edit stays as it is.

## Solution

Before and after a shell command and at Stop, take no look when the profile is not confirmed. Still to decide while planning: what `status` says there, and what happens when a profile is confirmed in the middle of a session. The reference page and the tests that expect advice after a command have to change with it.
