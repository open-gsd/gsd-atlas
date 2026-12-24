# How to allow a blocked use

This guide takes you from a block message to a use that is allowed, by an exception, a lowered rule or an approved draft. It assumes a repository with a [confirmed environment profile](confirm-the-environment-profile.md), and a person at a terminal: an agent cannot do any of the approving steps.

`gsd-atlas` is the command that the npm package installs; in a clone, type `node /path/to/gsd-atlas/dist/bin/gsd-atlas.js` instead. The alpha on npm today, `0.1.0-alpha.0`, is older than the commands of this guide, so [build from a clone](../../README.md#developer-quickstart).

The examples use an invented package, `widgets-legacy`, and a repository rule that bans it.

## Read the message

A block looks like this, whether an edit hook, a commit or a check shows it:

```text
Atlas blocked this change.
Approved way: Import from the widgets package.
Example: import { spin } from 'widgets';
Rule: Import widgets, not widgets-legacy (repo/widgets/no-legacy-package, okf/atlas/rules/widgets/no-legacy-package.md)
Where: src/gear.js (widgets-legacy)
Facts:
- widgets-legacy is imported here. (source: okf/atlas/rules/widgets/no-legacy-package.md; read 2026-12-24; verified by human:reviewer)
Verified by: human:reviewer. Status: stable.
To ask for an exception, write a draft at okf/atlas/drafts/exceptions/repo-widgets-no-legacy-package-widgets-legacy-55a34d97.md that names its author as `generated.by: agent:<name>`.
```

Try the approved way first. If it works, change the code and stop here.

Otherwise take two values from the message: the rule's id, the first item in the brackets after `Rule:` (`repo/widgets/no-legacy-package`), and the name of what is used, in the brackets after `Where:` (`widgets-legacy`). Quote a name with a `#`, such as `'node:<module>#<name>'`.

When the same rule has blocked the same file again and again, the message ends with `Command that would allow it:` and the whole command of the next section.

## Allow the use

1. In the repository, run `rules allow` with the two values. Add `--in` to allow the use in one folder or file only, and `--until` to give the exception a last day. Without them it holds in the whole repository with no end:

   ```sh
   gsd-atlas rules allow repo/widgets/no-legacy-package widgets-legacy --in src/old --until 2027-06-30
   ```

2. Type the reason when it asks `Why is this needed?`, or give it with `--reason`.

3. Read the file that it shows:

   ```text
   gsd-atlas: review this before it is written to "okf/atlas/exceptions/repo-widgets-no-legacy-package-widgets-legacy-55a34d97.md":
   ----
   ---
   type: Rule Exception
   title: Allow widgets-legacy under repo/widgets/no-legacy-package
   status: stable
   x-atlas-exception:
     rule: repo/widgets/no-legacy-package
     api: widgets-legacy
     in: src/old
     until: 2027-06-30
   ---

   The old gear code stays until it is rewritten.
   ----
   Who approved it and when (and, for a new file, who wrote it) are added when it is written.
   ```

4. Type your reviewer id and press Enter. Enter alone writes nothing.

5. Stage the file and check it before you commit it:

   ```sh
   git add okf/atlas/exceptions
   gsd-atlas check --staged
   ```

   The report names the new exception and the id you typed:

   ```text
   Approvals and exceptions in this change:
     "okf/atlas/exceptions/repo-widgets-no-legacy-package-widgets-legacy-55a34d97.md": exception, new, typed id "human:reviewer"
   ```

6. Commit the file and have it reviewed in a pull request. An approval is a typed id, not a signature, so the reviewer is the safeguard.

A comment in the code does not allow a use.

## Approve an agent's draft

An agent asks for an exception by writing a draft under `okf/atlas/drafts/exceptions/`. A draft allows nothing.

1. List what waits for you:

   ```sh
   gsd-atlas rules
   ```

   ```text
   Drafts waiting for "gsd-atlas rules approve <path>":
     okf/atlas/drafts/exceptions/legacy-in-scripts.md
   ```

2. Approve it:

   ```sh
   gsd-atlas rules approve okf/atlas/drafts/exceptions/legacy-in-scripts.md
   ```

3. Read what it shows: the rule, the name, the folder and the reason. Type your reviewer id. The file moves to `okf/atlas/exceptions/` and the draft is removed. Where you do not agree, press Enter and delete the draft.

4. Commit both changes and have them reviewed.

## Turn a built-in rule into advice

This applies to the whole repository, for a rule whose id starts with `atlas/`.

```sh
gsd-atlas rules lower atlas/experimental-api
```

Give the reason, read the file and type your id. `gsd-atlas rules` then shows the rule as `advises only (lowered by ...)`. Commit the file under `okf/atlas/lowered/`. A rule of the repository or of a shared folder cannot be lowered, and neither can `atlas/protected-files` or `atlas/unreviewed-approval`, which take no exception either.

## If the message names a shared rule

The id starts with `shared/`, and the message says `This rule comes from the shared bundle shared, so an exception for it belongs there.` Nothing in your repository opens such a rule: `rules allow` refuses with `A shared rule is not opened or changed from a repository.`

Ask whoever maintains the shared folder to add an exception there. `rules approve` works on the files of a repository only, so in the shared folder the approval is written by hand, with a time in `verified` that is the same as `generated.at` or later:

```markdown
---
type: Rule Exception
generated:
  at: 2026-12-01T10:00:00Z
verified:
  - by: human:reviewer
    at: 2026-12-01T10:05:00Z
x-atlas-exception:
  rule: shared/no-old-logger
  api: widgets-logger-legacy
  in: src
---
These services move to the new logger when their format is agreed.
```

The exception holds in every repository that reads the folder. `in` is a path from the root of each of them.

## See also

- [Rule files](../reference/rule-files.md), for every key and for which exception covers which rule.
- [`gsd-atlas rules allow`](../reference/cli.md#gsd-atlas-rules-allow), for the options, exit codes and refusals.
- [How to write a rule for your repository](write-a-rule-for-your-repository.md).
