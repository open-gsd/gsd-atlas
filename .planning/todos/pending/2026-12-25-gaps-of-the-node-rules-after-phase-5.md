---
created: 2026-12-25T20:40:54.000Z
title: Known gaps of the Node rules after Phase 5
area: rulebook
severity: minor
files:
  - src/rulebook/uses
  - src/rulebook/judge.ts
  - src/grammar-engine
---

The full list of limits is in `05-VERIFICATION.md` and on the reference page. These are the ones worth a plan, largest first.

- **Methods on instances are not judged** (`db.prepare()`, `stream.x()`). This is the largest gap.
- `.tsx` files are not parsed.
- `createRequire` in unusual forms, an `import()` without `await` and `import().then()` in some forms are not judged.
- **The JavaScript grammar fails on valid files** with a raw NUL in a string or an invalid escape in a tagged template. A new use in such a file is reported as not checked.
- Queries of the reader have no time limit. Arrays, calls and objects nested 9,000 deep take 1 to 3 seconds, and the bound for far names needs about 1.2 GB before it stops.
- Some correct version checks are still blocked: `/^v(22|24)\./.test(process.version)`, `features.supports('globSync')` as a method, and a version from a class field, a factory or a parameter.
- A current file that is a symlink, a folder or not readable is not judged and not listed as unchecked.
- A move of a use inside one patch without a hunk, and two sections for one file in one patch, are not judged before the edit.
- A project without TypeScript installed hears "Not checked: atlas/deprecated-api" with every edit and commit.

For the second SDK (Phase 9): lines in `FactsPort` are integers, `ApiFacts` has one version list and the context one target; `environmentOf` in `judge.ts` and the family titles in `wording.ts` know only Node and JavaScript; `src/host/guide.ts` repeats the reasons for "unchecked" of the judge.
