---
created: 2026-12-25T20:40:54.000Z
title: Texts to correct, and what the next release needs
area: docs
severity: minor
files:
  - docs/adr/README.md
  - docs/adr/12-query-and-policy.md
  - docs/DESIGN.md
  - docs/DASHBOARD-METRICS.md
  - docs/how-to/check-commits-and-pull-requests.md
  - .planning/WINDOWS.md
---

**Texts**

- `docs/adr/README.md` says "Accepted ADRs" above the list of amendments, but every ADR is Proposed. The list misses the amendments of 2026-12-22 and 2026-12-25 to ADR 4; compare it with all ADRs.
- `docs/DESIGN.md`, `docs/DASHBOARD-METRICS.md` and ADR 12 say that the session ledger is kept in memory. It is not only there any more. ADR 12 needs a dated amendment.
- The message of a block does not say what a draft for an exception looks like. An agent had to search for the form.
- `ask facts` can say "stability not given" without saying what that means.

**Never run for real**

- The GitHub Actions example of the guide (entry 4 in `.planning/WINDOWS.md`, open).
- The commit hook together with husky, lefthook and pre-commit, and ESLint under Yarn PnP.
- A Stop that holds an agent back, in a live session.
- Anything on Windows.

**Next release**

- It needs a new version number: the one-time notice about rules compares versions.
- `0.1.0-alpha.0` on npm has no `check`, `rules` and `git-hook`. Remove the sentences that say to build from a clone.
- Renew the dependencies, and look whether `@parcel/watcher` is fixed.
