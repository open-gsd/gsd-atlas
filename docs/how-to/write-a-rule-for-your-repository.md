# How to write a rule for your repository

This guide takes you from no rule files to an approved rule that blocks an import, then shows how to change it, retire it and share it between repositories. It assumes a repository with a [confirmed environment profile](confirm-the-environment-profile.md), and a person at a terminal to approve.

`gsd-atlas` is the command that the npm package installs; in a clone, type `node /path/to/gsd-atlas/dist/bin/gsd-atlas.js` instead. This guide needs version `0.1.0-alpha.1` or newer.

The example bans an invented package, `widgets-legacy`, under `src/`, in favour of `widgets`. To ban one name of a module, or to require a rule of your linter, use another [kind of check](../reference/rule-files.md#checks); the other steps are the same.

## Write the rule

1. Create `okf/atlas/rules/widgets/no-legacy-package.md`. The path below `rules/`, without `.md`, is the rule's id, in lower case:

   ```markdown
   ---
   type: Governed Rule
   title: Import widgets, not widgets-legacy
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

   Give it `x-atlas-approved-way`: a rule without one only advises.

2. Check that Atlas reads it:

   ```sh
   gsd-atlas rules
   ```

   ```text
     repo/widgets/no-legacy-package: "Import widgets, not widgets-legacy"
       advises only; status stable; scope repository
       approved way: "Import from the widgets package."
       approved by: nobody
       from: "okf/atlas/rules/widgets/no-legacy-package.md"
   ```

   A file that cannot be read is listed at the end with its [problem](../reference/rule-files.md#problems).

3. To see what it finds before it blocks, run `gsd-atlas check`. Its findings are listed under `Advice, not enforced:`.

## Approve it

1. Run:

   ```sh
   gsd-atlas rules approve okf/atlas/rules/widgets/no-legacy-package.md
   ```

2. Read the text that it shows, then type your reviewer id. Enter alone writes nothing. Atlas adds `generated.at`, your `verified` entry and a hash of what you approved.

3. Check that the rule now blocks:

   ```sh
   gsd-atlas rules
   ```

   The rule reads `blocks` and `approved by: "human:reviewer"`, with the time.

4. Stage the file, run `gsd-atlas check --staged`, then commit and open a pull request. The report lists the approval for the reviewer:

   ```text
   Approvals and exceptions in this change:
     "okf/atlas/rules/widgets/no-legacy-package.md": rule, new, typed id "human:reviewer"
   ```

An agent cannot write this file. It can propose a rule as a draft under `okf/atlas/drafts/rules/`; `gsd-atlas rules approve` on the draft moves it to `okf/atlas/rules/`.

## Change the rule

1. Edit the file. Until the change is approved, the committed version still applies, and `gsd-atlas rules` lists the file:

   ```text
   Changed since they were approved, waiting for a new approval:
     okf/atlas/rules/widgets/no-legacy-package.md
   ```

2. Approve it again with `gsd-atlas rules approve`, then commit it. The check calls the approval `renewed`.

## Retire the rule

Retiring and removing are two changes. A change that only deletes an approved rule breaks `atlas/unreviewed-approval`, and so does one pull request that does both.

1. Add `status: deprecated` to the front matter.

2. Approve the change by hand: `rules approve` answers `Nothing in that file waits for an approval.` for a deprecated file. Add an entry at the top of the `verified` list with your id and the current time in UTC, and delete the `x-atlas-approval` block:

   ```yaml
   verified:
     - by: human:reviewer
       at: 2026-12-24T03:30:00Z
   ```

3. Stage the file, run `gsd-atlas check --staged` and see `renewed`. Commit it and merge it. `gsd-atlas rules` shows the rule as `advises only; status deprecated`.

4. In a later change, delete the file. The check lists it as `removed` and passes.

## Share a rule between repositories

1. Put the folder of shared rules outside your repositories, for example in a repository of its own. Name it in your `~/.config/gsd-atlas/config.json`, keeping the keys that are there:

   <!-- verified-by: code: src/host/config.ts -->
   ```json
   { "rules": { "sharedDir": "/path/to/shared-rules" } }
   ```

2. You do not have to restart anything. With no Atlas MCP server connected, a running resident host ends after this file changes, and the next request that starts a host reads the new settings. With one connected, the host goes on with the old settings until the last Atlas MCP server has gone (see [when a changed setting takes effect](../explanation/how-the-guide-hooks-and-resident-host-work-together.md#when-does-a-changed-setting-take-effect)).

3. Write the same kind of file anywhere in that folder. Its id is `shared/` and its path there.

4. Approve it by hand, because `rules approve` works on the files of a repository only. Add both of these to the front matter:

   ```yaml
   generated:
     at: 2026-12-01T10:00:00Z
   verified:
     - by: human:reviewer
       at: 2026-12-01T10:05:00Z
   ```

   Without them the rule only advises.

5. When you change a shared rule, set `generated.at` to the time of the change and add a new `verified` entry. The folder has no committed version and a hand-written approval records no hash, so Atlas cannot tell that an old approval no longer fits. Review changes to the folder where it is kept.

6. In CI, fetch the folder in the job: see [a shared rules folder in CI](check-commits-and-pull-requests.md#use-a-shared-rules-folder).

A repository cannot lower a shared rule or open it with an exception.

## See also

- [Rule files](../reference/rule-files.md)
- [How to allow a blocked use](allow-a-blocked-use.md)
