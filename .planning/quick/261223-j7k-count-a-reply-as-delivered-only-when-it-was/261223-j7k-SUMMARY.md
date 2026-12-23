---
phase: quick-261223-j7k
plan: 01
status: complete
completed: 2026-12-23
commits: [22e5bda]
---

# Quick task 261223-j7k: count a reply as delivered only when it was

## Cause

When a client goes, Node first closes the server's side of the connection and tells the response a moment later. A reply written in between is dropped. Node 24.16 then says that the response is finished and that the connection has no error, which was the whole check in `src/host-transport/server.ts` and `src/host-transport/hook-route.ts`. A measurement with 6000 requests on Node 24.16 (macOS) gave the wrong word in all 857 cases that hit this moment, and in no other case. Node 26.15.1 gave none in 3000.

The failure of the release run was seen once, on Linux. That it hit this moment is concluded from the measurement; it was not reproduced on Linux.

## Change

- The host socket counts a reply as sent only when the connection is writable as it is written.
- The hook route records a call as unanswered when its answer was written to a connection that was closing.

## Checks

- Both new tests fail without the change on Node 24.16 and pass with it on Node 24.16 and 26.15.1.
- Full suite on Node 24.16.0: 5653 tests, 5650 pass, 0 fail, 3 skipped. Lint and typecheck pass.
