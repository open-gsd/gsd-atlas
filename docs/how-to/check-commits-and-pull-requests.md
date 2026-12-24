# How to check commits and pull requests

This guide sets up the same check in two places: a git pre-commit hook on each developer's machine, and a step in CI. It assumes a repository whose [environment profile](confirm-the-environment-profile.md) is confirmed and committed. Without that nothing is enforced and both checks pass.

Have both. `git commit --no-verify` skips the hook, and the check in CI is what still catches such a commit.

`gsd-atlas` is the command that the npm package installs. The alpha on npm today, `0.1.0-alpha.0`, is older than the commands of this guide, so [build from a clone](../../README.md#developer-quickstart) and put a file named `gsd-atlas` on your path, with this content:

```text
#!/bin/sh
exec node /path/to/gsd-atlas/dist/bin/gsd-atlas.js "$@"
```

Make it executable with `chmod +x`.

## Install the commit hook

1. In the repository, run:

   ```sh
   gsd-atlas git-hook install
   ```

2. Where the repository has no pre-commit hook and no tool that manages hooks, this writes one:

   ```text
   Installed the pre-commit hook at /path/to/repo/.git/hooks/pre-commit
   To remove it, delete that file.
   ```

   The hook is on this machine only. Each developer who wants it runs the command.

3. Where it prints something else, nothing was changed. Add the printed text yourself, as below.

## Add the line where another tool manages hooks

These files are shared with your team. A teammate without Atlas can still commit and sees this warning:

```text
gsd-atlas is missing or does not start here, so this commit was not checked
```

### husky

```text
This repository uses husky, so nothing was changed.
Add the line below to /path/to/repo/.husky/pre-commit.
It lets a commit through with a warning where Atlas is not installed.

if gsd-atlas --version >/dev/null 2>&1; then gsd-atlas check --staged --commit-hook || case $? in 1|4) exit 1;; *) echo "gsd-atlas broke off, so this commit was not checked" >&2;; esac; else echo "gsd-atlas is missing or does not start here, so this commit was not checked" >&2; fi
```

### lefthook

```text
This repository uses lefthook, so nothing was changed.
Add the keys below to /path/to/repo/lefthook.yml.
It lets a commit through with a warning where Atlas is not installed.

pre-commit:
  commands:
    gsd-atlas:
      run: |-
        if gsd-atlas --version >/dev/null 2>&1; then gsd-atlas check --staged --commit-hook || case $? in 1|4) exit 1;; *) echo "gsd-atlas broke off, so this commit was not checked" >&2;; esac; else echo "gsd-atlas is missing or does not start here, so this commit was not checked" >&2; fi
```

### The pre-commit framework

```text
This repository uses the pre-commit framework, so nothing was changed.
Add the entry below to the list under repos in /path/to/repo/.pre-commit-config.yaml.
It lets a commit through with a warning where Atlas is not installed.

  - repo: local
    hooks:
      - id: gsd-atlas
        name: gsd-atlas
        language: system
        entry: >-
          sh -c 'if gsd-atlas --version >/dev/null 2>&1; then gsd-atlas check --staged --commit-hook || case $? in 1|4) exit 1;; *) echo "gsd-atlas broke off, so this commit was not checked" >&2;; esac; else echo "gsd-atlas is missing or does not start here, so this commit was not checked" >&2; fi'
        always_run: true
        pass_filenames: false
        verbose: true
```

### A hooks folder or an existing hook

Where git takes its hooks from a configured or linked folder, or the repository already has a `pre-commit` hook, the command names the file to edit:

```text
This repository already has a pre-commit hook, so nothing was changed.
Add the text below to /path/to/repo/.git/hooks/pre-commit.
It lets a commit through with a warning where Atlas is not installed.

# Put the line below before any line that ends the script. In a hook that is not a shell script, run it with sh -c and stop on its exit code.
if gsd-atlas --version >/dev/null 2>&1; then gsd-atlas check --staged --commit-hook || case $? in 1|4) exit 1;; *) echo "gsd-atlas broke off, so this commit was not checked" >&2;; esac; else echo "gsd-atlas is missing or does not start here, so this commit was not checked" >&2; fi
```

For an existing hook the output goes on with a second form of the line, as a comment, that holds the full paths of Node and Atlas on your machine. Use it where git finds no `gsd-atlas` on the path, and keep it out of a file that you share.

## What the hook does with a commit

The check runs on what is staged. In a commit hook it ends with these codes:

| Code | When | The commit |
| --- | --- | --- |
| 0 | no rule break, or nothing to check | goes ahead |
| 0, with a warning | the check could not be made, or no rule that applies could be checked | goes ahead, not checked |
| 1 | the `gsd-atlas` that ran does not understand the words of the hook | stops |
| 4 | a rule break | stops |

When the installed hook says that Node or Atlas is no longer where it looks for it, that Atlas does not start, or that Atlas refuses the words of the hook, renew it by running `gsd-atlas git-hook install` again. Where Atlas itself does not start, repair or reinstall it first. A line that you added to a shared file needs no renewal: it runs whatever `gsd-atlas` is on the path.

## Run the check in CI

In any CI system, the job needs:

1. The whole git history, or at least the commit that the change is compared with.
2. Node 24.16 or newer.
3. The dependencies of your repository, installed. A rule that needs your linter runs the ESLint that is installed there.
4. A build of `gsd-atlas` from a clone.
5. One step that runs the check against the base commit and fails on any code other than 0:

   ```sh
   node /path/to/gsd-atlas/dist/bin/gsd-atlas.js check --base "$BASE_SHA"
   ```

The committed rules are those of the base. A rule change or an exception that the pull request adds counts only when it carries an approval, and the report lists each approval for the reviewer.

A fresh runner holds no data about Node, so after the profile is confirmed the check downloads it from nodejs.org and waits.

## A GitHub Actions workflow

There is no published action, and none is needed. This example builds `gsd-atlas` at a commit that you choose. Replace `<full commit id of gsd-atlas>`, and install your dependencies the way your other jobs do:

```yaml
name: atlas

on:
  pull_request:

permissions:
  contents: read

jobs:
  atlas-check:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
          fetch-depth: 0
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with:
          node-version: '24.16.0'
      - name: Install the dependencies of this repository
        run: npm ci --ignore-scripts
      - name: Build gsd-atlas
        env:
          ATLAS_COMMIT: '<full commit id of gsd-atlas>'
        run: |
          git clone --no-checkout https://github.com/open-gsd/gsd-atlas "$RUNNER_TEMP/gsd-atlas"
          git -C "$RUNNER_TEMP/gsd-atlas" checkout --detach "$ATLAS_COMMIT"
          cd "$RUNNER_TEMP/gsd-atlas"
          npm ci --ignore-scripts
          npm run build
      - name: Check the change
        env:
          BASE_SHA: ${{ github.event.pull_request.base.sha }}
        run: node "$RUNNER_TEMP/gsd-atlas/dist/bin/gsd-atlas.js" check --base "$BASE_SHA"
```

The check loads your ESLint configuration, which is code of the pull request. Keep the trigger `pull_request`, not `pull_request_target`, and the read-only token.

For the job to block a merge, make it a required check in the settings of the repository.

## What the exit codes mean for a pipeline

| Code | Meaning | What to do |
| --- | --- | --- |
| 0 | No rule break. This includes a change that no rule applies to (`No Atlas rule applies to the files of this change.`), a change with some rules not checked, and a repository where nothing is enforced. | Read the report: it says which of these it was. |
| 1 | The words of the command or the base commit were refused, such as `base names no commit of this repository.` | Fix the step. Fetch the whole history. |
| 2 | The check could not be made. | Read the error. Run the job again after fixing it. |
| 3 | The resident host is busy. | Run the job again. |
| 4 | A rule break. | Follow the approved way in the report, or [allow the use](allow-a-blocked-use.md). |
| 5 | Rules apply to the change and none of them could be checked. | The report gives each reason. |

## Use a shared rules folder

At commit time the hook reads the folder named by `rules.sharedDir` in your user configuration. A runner has no such file, so fetch the folder in the job and name it. Replace the last step of the workflow with:

```yaml
      - name: Check the change with the shared rules
        env:
          BASE_SHA: ${{ github.event.pull_request.base.sha }}
        run: |
          git clone --depth 1 https://github.com/your-org/shared-rules "$RUNNER_TEMP/shared-rules"
          test -d "$RUNNER_TEMP/shared-rules"
          node "$RUNNER_TEMP/gsd-atlas/dist/bin/gsd-atlas.js" check --base "$BASE_SHA" --rules-dir "$RUNNER_TEMP/shared-rules"
```

Keep the `test -d` line when you point at a folder inside the clone. Where the folder is missing and other rules were checked, the check still passes and only lists the shared rules as not checked.

## Turn the linter run off

A rule that needs your linter runs your ESLint configuration. That is code of the repository, and it runs at commit, in CI, when a person runs a check and when an agent asks for one. It never runs in an agent's edit hook. One setting turns it off for all of these, and the rules that need it are then listed as not checked.

Put it in `~/.config/gsd-atlas/config.json`, keeping the keys that are there:

<!-- verified-by: code: src/host/config.ts -->
```json
{ "providers": { "disabled": ["typescript-eslint"] } }
```

It holds for one user on one machine; a repository cannot set it. In CI, write the file in a step before the check. A resident host that is already running reads it when it next starts. A file that cannot be read is ignored whole, with a warning, and the linter then stays on.

An agent's check is narrower than the commit hook and CI in two ways. It does not ask for the approval of a changed rule file, and after a change of the ESLint configuration it leaves the linter's rules to the other two. That is one more reason to have both. A change of a local file or package that the configuration loads is not noticed.

## See also

- [`gsd-atlas check`](../reference/cli.md#gsd-atlas-check) and [`gsd-atlas git-hook install`](../reference/cli.md#gsd-atlas-git-hook-install)
- [How to allow a blocked use](allow-a-blocked-use.md)
- [Alpha limitations](../reference/alpha-limitations.md)
