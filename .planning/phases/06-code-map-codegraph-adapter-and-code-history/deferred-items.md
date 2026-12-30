## Deferred Items

- `atlas_history` of a file can list the commits of another file that is nearly equal to it
  status: closed (by the commit `fix(06): end the history of a file at the commit that added it as a copy`)
  **Found:** plan 06-40.
  **What:** `SourceTree.timeline` uses `git log --follow`, which also follows a copy. In a scratch repository, a new
  file that differed from another one in one word got the commits of that other file. The history of a rule (06-40)
  reads a walk of the history instead, so it is not affected. `paths` of `atlas_history` (06-38) is.
