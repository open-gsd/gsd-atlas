# Rule files

The format of the files that hold a repository's own rules, exceptions, lowered rules and drafts. What the rules are checked against, and when, is in [What gsd-atlas checks](what-atlas-checks.md).

## Files and folders

A rule file is a Markdown file that starts with YAML front matter between two `---` lines, followed by a Markdown body. A file is at most 262,144 bytes, and the front matter between its two `---` lines at most 16,384 bytes. A file over either limit is unreadable (`too_large`). Where its front matter names a type a person approves, an agent's change of it is still refused.

| Folder | `type` | Holds |
| --- | --- | --- |
| `okf/atlas/rules/` | `Governed Rule` | Rules |
| `okf/atlas/exceptions/` | `Rule Exception` | Exceptions to a rule |
| `okf/atlas/lowered/` | `Rule Lowering` | Built-in rules that only advise here |
| `okf/atlas/checklists/` | `Checklist` | Checklists |
| `okf/atlas/drafts/rules/`, `exceptions/`, `lowered/` and `checklists/` | as above | Drafts, which allow and enforce nothing |

- In one of these folders the `type` matches the folder. Elsewhere under `okf/` the `type` alone says what a file is.
- Every `.md` file under `okf/` is read, apart from `index.md`, `log.md` and names that start with a dot. A file without front matter, or without a readable `type`, counts as an unreadable rule file. A file of another type is counted as other OKF content.
- A repository file of the type `SDK Source` is refused.
- The id of a file is its path below its folder, without `.md`. It holds `a` to `z`, `0` to `9`, `.`, `-` and `/`, at most 512 characters. A name with a capital letter or an underscore is refused, and `.md` is written in lower case.
- A rule of the repository is shown as `repo/<id>`, a rule of the shared folder as `shared/<id>`.
- Links are not followed. A folder of more than 5000 entries or 12 levels is reported incomplete.

## Keys of every file

| Key | Required | Values |
| --- | --- | --- |
| `type` | yes | One of the types above |
| `status` | no | `draft`, `stable` or `deprecated`. Without it the file is `stable`. It is not an approval. |
| `generated` | for an approval | `by`, the author, and `at`, the time the content was written |
| `verified` | for an approval | A list of entries with `by` and `at` |
| `x-atlas-approval` | no | `content-sha256`, the hash of what was approved. Atlas writes it. |

An `x-atlas-*` key that means nothing for the type is ignored and reported.

## Rules

| Key | Required | Values |
| --- | --- | --- |
| `title` | yes | Text |
| `sources` | no | A list of texts or mappings |
| `x-atlas-platforms` | no | A list of platform names, such as `node`. A rule whose list lacks `node` is left out of `ask how` and `status`, and no check judges it. Without the key a rule holds on every platform. |
| `x-atlas-check` | no | One check, described below. Without it the rule is guidance and blocks nothing. |
| `x-atlas-approved-way` | no | `text`, required, and `example`. A rule without an approved way only advises. |

### Checks

A check with a key that its kind does not have, or of a kind that is not listed, makes the file unreadable.

| `kind` | Key | Required | Values |
| --- | --- | --- | --- |
| `banned_import` | `specifier` | yes | An import specifier without spaces. A trailing `/*` stands for every path below it. |
| `banned_import` | `folders` | no | Folders or files the ban holds in |
| `banned_symbol` | `symbol` | yes | An API key, as below |
| `required_lint_rule` | `linter_rule` | yes | The id of a rule of the project's linter, at most 200 characters |
| `required_lint_rule` | `options` | no | A list. It is used where the linter configuration does not turn the rule on. |
| `required_lint_rule` | `folders` | no | Folders or files the rule holds in |

A path in `folders` or in `in` is relative to the repository root and uses `/`, with no `.`, `..` or empty part. An entry of `folders` takes in the path it names and every path below it, so a folder's name is no prefix of another's. Where a link or the case of a letter gives a file a second path inside the repository, `folders` takes the file in when either path is in it, and `in` only when both are.

`required_lint_rule` runs in the linter. It is judged by `check`, the commit hook and CI, not by an edit hook. The setting that turns the linter off is in [What gsd-atlas checks](what-atlas-checks.md#the-linter).

### API keys

| Key | Names |
| --- | --- |
| `node:<module>` | A module of Node |
| `node:<module>#<name>` | A member of it, with dots for a member of a member |
| `node:process#<name>` | A member of `process` |
| `global#<name>` | A global |
| `global#import.meta.<name>` | A member of `import.meta` |
| `<class key>.new` | Making an instance of a class of Node's or of a global, such as `node:buffer#Buffer.new`. For a class of a package, such a key never matches. |
| `<specifier>` and `<specifier>#<name>` | A package or one of its exports |
| `lib#<name>` | A name of the TypeScript library, in an exception. The use in code is read as `global#<name>`, so a `banned_symbol` of `lib#<name>` is refused as `invalid_value`. |
| A key with a second `#` | An instance member or an event. Such a rule loads and never matches. |

| Check | Matches |
| --- | --- |
| `banned_import` | An `import`, `export … from`, `require` or `import()` of the specifier, awaited or not, where the specifier is written as a string. For a module of Node, the name with and without `node:` is one. |
| `banned_symbol` | A use of the key or of a member below it. A module covers its members, and a class covers making an instance of it. |

A key is read as a use of it is spelt. A key of a part of a module that is a module itself is read as the part's own module: `fs#promises.x` as `node:fs/promises#x`, `util#types.x` as `node:util/types#x`, `node:fs#promises` as `node:fs/promises`. `global#process.x` is read as `node:process#x`, and `#default.` before a name is dropped. A `banned_symbol` that ends in `#default` alone names nothing that code is read as, and is refused as `invalid_value`.

A part that is a module of its own, taken through its module, is a use of both: `fs.promises.x`, whether `fs` is a `require` or a name bound to the module, is a use of `node:fs/promises` and of `node:fs`, so a ban on either matches it. The part imported under its own name, `node:fs/promises`, is no use of `node:fs`.

## Exceptions

| Key of `x-atlas-exception` | Required | Values |
| --- | --- | --- |
| `rule` | yes | The rule's id, such as `atlas/experimental-api` or `repo/<id>` |
| `api` | yes | An API key. It covers the key and, for a module or a class, its members. A module also covers a part that is taken through it, when every use of the key in the file is taken that way. |
| `in` | no | A folder or file. Without it the whole repository. |
| `until` | no | The last day the exception holds, `YYYY-MM-DD` in UTC |
| `fact-sha256` | no | The hash of the fact the exception was given for. Atlas writes it. An exception whose fact changed still holds and is listed for review. |

The body is the reason and is required.

## Lowered rules

| Key of `x-atlas-lowering` | Required | Values |
| --- | --- | --- |
| `rule` | yes | The id of a built-in rule, `atlas/...` |

The body is the reason and is required. A lowered rule only advises.

## Precedence

| Case | Result |
| --- | --- |
| Built-in, repository and shared rules apply to one change | All of them hold. |
| An exception of the repository | Covers built-in and repository rules, never a shared rule. |
| An exception of the shared folder | Covers built-in and shared rules, not a repository's own rules. |
| A lowering | Holds for a built-in rule, and only from the repository. |
| `atlas/protected-files` and `atlas/unreviewed-approval` | No exception opens them. |

## Approval

An approval is current when all of this holds:

- `status` is absent or `stable`.
- `generated.at` is a time.
- Every time is a date and time with `Z` or an offset such as `+09:00`, or a date alone, which is read as UTC. A time without a zone cannot be read, since each machine would take it as its own local time.
- `verified` holds an entry whose `by` is `human:<id>` and whose `at` is the same as `generated.at` or later.
- Where `x-atlas-approval` is present, its `content-sha256` is the hash of the file's content: the front matter without `verified`, `x-atlas-approval` and `x-atlas-lifecycle*`, and the body.

[`gsd-atlas rules approve`](cli.md#gsd-atlas-rules-approve) writes an approval, and so do `rules allow` and `rules lower` for the file they write. An approval written by hand records no hash.

An approval is a typed id and, where Atlas wrote it, a hash. It is not a signature and does not prove who typed the id. The reviewer of the pull request is the safeguard.

### Which version applies

| State of the file | What applies |
| --- | --- |
| The working file has a current approval | The working file |
| The working file is changed, deleted or unreadable, or has no current approval, and the committed one is approved | The committed version. The change is listed as pending. |
| The working file differs from the approved committed one and its approval is not later than the committed approval | The committed version |
| Neither is approved | The working file, as advice |

With `check --base`, the committed version is that of the merge base. The shared folder has no committed version.

`rules approve` cannot sign a `deprecated` file. For a committed change under an approval written by hand it reports that nothing is pending; there the new `verified` entry is written by hand.

A change that removes an approved rule or checklist breaks `atlas/unreviewed-approval`, unless an earlier approved change set `status: deprecated` or `superseded_by`.

## What an agent may write

An agent may add drafts. Other changes of rule files are refused by `atlas/protected-files`.

| Part of a draft | Value |
| --- | --- |
| Path | Under `okf/atlas/drafts/rules/`, `exceptions/`, `lowered/` or `checklists/`, in lower case, ending `.md` |
| `type` | The type of that folder |
| `status` | `draft` |
| `generated.by` | `agent:<name>`, the name of `A` to `Z`, `a` to `z`, `0` to `9`, `.`, `_` and `-`, at most 64 characters |
| `verified` and `x-atlas-approval` | No `human:` entry and no `x-atlas-approval` |
| Body of an exception or a lowering | The reason |

A person turns a draft into a file that holds with [`gsd-atlas rules approve`](cli.md#gsd-atlas-rules-approve).

## The shared folder

A folder of rules for several repositories is named by the person, never by a repository.

| Aspect | Behaviour |
| --- | --- |
| Named in | `rules.sharedDir`, an absolute path, in the person's `config.json` (see [the user configuration](cli.md#environment-and-user-configuration)) |
| Passed to a check | `gsd-atlas check --rules-dir <folder>`, such as in CI |
| Folder names | No meaning. The `type` says what a file is. |
| Lowered rules | Not allowed: `wrong_type` |
| Version | No committed version. A shared rule without a current approval only advises. |
| A file with a problem | Shared rules are reported unchecked as `shared_rules_unreadable`. |
| An older gsd-atlas | The settings file is read strictly. A version that does not know `rules.sharedDir` ignores the whole file. |

## Problems

`gsd-atlas status` names each file that cannot be read, with one of these.

| Problem | Meaning |
| --- | --- |
| `no_frontmatter` | No front matter between `---` lines |
| `invalid_yaml` | The front matter is not YAML of plain data |
| `not_a_mapping` | The front matter is not a mapping |
| `wrong_type` | The `type` does not fit the folder |
| `unknown_check` | The check's `kind` is not listed |
| `missing_field` | A required key is absent or empty |
| `invalid_value` | A value, a key or the id is not as described here |
| `too_large` | The file or its front matter is over the size limit |
| `refused` | The file could not be opened as a plain file of the bundle |
| `duplicate_id` | Another file of the same kind has the id |
| `folder_missing` | The shared folder is not there |
| `folder_incomplete` | The folder was not listed whole |
| `source_not_allowed` | A repository file of the type `SDK Source` |

## Examples

The package `widgets`, the module `node:widgets` and the linter plugin `widgets` are invented.

A ban on an import, `okf/atlas/rules/widgets/no-legacy-package.md`:

```markdown
---
type: Governed Rule
title: Import widgets, not widgets-legacy
generated:
  by: human:reviewer
  at: 2026-12-01T10:00:00Z
verified:
  - by: human:reviewer
    at: 2026-12-01T10:05:00Z
x-atlas-platforms: [node]
x-atlas-check:
  kind: banned_import
  specifier: widgets-legacy
  folders: [src]
x-atlas-approved-way:
  text: Import from the widgets package.
  example: import { spin } from 'widgets';
---
The legacy package gets no fixes.
```

A ban on an API, `okf/atlas/rules/widgets/no-gear-reset.md`:

```markdown
---
type: Governed Rule
title: Do not reset a gear
generated:
  by: human:reviewer
  at: 2026-12-01T10:00:00Z
verified:
  - by: human:reviewer
    at: 2026-12-01T10:05:00Z
x-atlas-check:
  kind: banned_symbol
  symbol: widgets#Gear.reset
x-atlas-approved-way:
  text: Make a new gear.
---
A reset loses the count of the gear.
```

A required linter rule, `okf/atlas/rules/widgets/spin-lint.md`:

```markdown
---
type: Governed Rule
title: Spin through the helper
generated:
  by: human:reviewer
  at: 2026-12-01T10:00:00Z
verified:
  - by: human:reviewer
    at: 2026-12-01T10:05:00Z
x-atlas-check:
  kind: required_lint_rule
  linter_rule: widgets/no-direct-spin
  options:
    - allowInTests: true
  folders: [src]
x-atlas-approved-way:
  text: Call the helper in src/spin.ts.
---
The helper stops a gear that spins twice.
```

An exception, `okf/atlas/exceptions/experimental-spin.md`:

```markdown
---
type: Rule Exception
generated:
  by: human:reviewer
  at: 2026-12-01T10:00:00Z
verified:
  - by: human:reviewer
    at: 2026-12-01T10:05:00Z
x-atlas-exception:
  rule: atlas/experimental-api
  api: node:widgets#spin
  in: tools
  until: 2027-06-30
---
The build tool has no other way to spin, and it does not ship.
```

A lowered rule, `okf/atlas/lowered/deprecated-api.md`:

```markdown
---
type: Rule Lowering
generated:
  by: human:reviewer
  at: 2026-12-01T10:00:00Z
verified:
  - by: human:reviewer
    at: 2026-12-01T10:05:00Z
x-atlas-lowering:
  rule: atlas/deprecated-api
---
The move away from deprecated APIs is planned as its own change.
```

A draft of an exception that an agent wrote, `okf/atlas/drafts/exceptions/experimental-spin.md`:

```markdown
---
type: Rule Exception
status: draft
generated:
  by: agent:example
  at: 2026-12-01T10:00:00Z
x-atlas-exception:
  rule: atlas/experimental-api
  api: node:widgets#spin
  in: tools
---
The build tool calls spin, and no stable API does the same.
```
