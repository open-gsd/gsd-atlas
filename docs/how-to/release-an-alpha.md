# How to release an alpha to npm

For a maintainer who publishes `@opengsd/gsd-atlas` to the `alpha` channel of npm with the release workflow. The channels, the workflow inputs and the checks are in [the release channels reference](../reference/release-channels.md).

The workflow publishes from GitHub Actions only, with npm provenance. It never creates a git tag or a GitHub release, and it publishes nothing while `dry_run` is ticked.

## Before the first release

Each step says how to check it first. If the check passes, go to the next step.

1. Merge everything the release is to hold to `main`, with the current `release.yml`, because the workflow packs the branch it runs from.
   - Check: with the commit you want to release checked out, run `git fetch origin`, then `git diff --stat origin/main`. It prints nothing.
   - If it prints files, the commit and `main` differ: merge your work to `main`, or check out `main`. GitHub shows the Run workflow button only for a workflow file that is on the default branch.
2. Have a public repository. Provenance is not generated for a private one, and the release workflow refuses a real release from one.
   - Check: `gh repo view open-gsd/gsd-atlas --json visibility --jq .visibility` prints `PUBLIC`.
   - If not: Settings, then General, then the Danger Zone, then Change visibility. Making the repository public also makes its Actions history and logs visible to everyone.
3. Have the environment `npm-publish`, with a required reviewer. Do this before the first run, a dry run included: GitHub [creates an environment that a workflow names and that does not exist](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments), and nobody has set a reviewer on that one.
   - Check: `gh api repos/open-gsd/gsd-atlas/environments --jq '.environments[].name'` lists `npm-publish`. Under Settings, then Environments, then `npm-publish`, Required reviewers names someone.
   - If it is missing: Settings, then Environments, then New environment, named `npm-publish`. Add Required reviewers (up to 6; one approval is enough). Leave Prevent self-review off when you are the only maintainer. Optionally restrict the environment to the `main` branch. A repository on a GitHub Free plan can configure environments only while it is public.
4. Be able to publish under the `@opengsd` scope on npm.
   - Check: signed in to npm in a terminal, `npm org ls opengsd` lists your npm user name.
   - If not: you need an npm account, and an owner of the `opengsd` organisation has to add it.
5. Have a token for the first publish. It is needed only while `npm view @opengsd/gsd-atlas version` answers with error E404, because a package that has never been published cannot yet have a trusted publisher.
   - Check: under Settings, then Environments, then `npm-publish`, an environment secret named `NPM_TOKEN` is listed and its token has not expired on npmjs.com.
   - If it is missing:
     1. On npmjs.com, open your profile picture, then Access Tokens, then Generate New Token.
     2. Set the permission Read and write (publish and stage), select the `@opengsd` scope under Packages and scopes, check Bypass two-factor authentication, and choose a short expiration.
     3. In the repository, open Settings, then Environments, then `npm-publish`, and add an environment secret named `NPM_TOKEN` with the token.

## Update the packages

Each release uses the newest versions, on that day, of the packages Atlas relies on. Do this in a small pull request of its own.

1. Run `npm outdated`. It lists each package that has a newer version.
2. Write each newer version in `package.json`, exact and with no range. Then run `npm update --ignore-scripts`, which brings `package-lock.json` up to date, the indirect packages included.
   - `web-tree-sitter` and `tree-sitter-cli` always have the same version. Set `cli.version` to it in each `grammar.lock`, then run `npm run grammar:verify`.
   - `@types/node` stays on the lowest Node version that Atlas supports.
   - If a newest version needs more than a small change, keep the old one, and say why in the pull request.
3. Run `npm audit --omit=dev`. It finds nothing in the packages that ship. If it does, update that package first.
4. Run the checks in [How to contribute a change](contribute-a-change.md), then merge to `main`.

## Date the changelog entry

In `CHANGELOG.md`, set the date in the heading `## [<version>] - YYYY-MM-DD` to the day you publish, and merge that to `main`. `release-check` checks that a date is there, not which one, so a wrong date passes.

## Run a dry run

1. Open the Actions tab, choose Release in the left sidebar, and click Run workflow.
2. Choose the branch `main`, set `channel` to `alpha`, leave `dry_run` ticked (the box "Dry run: run every step but publish nothing"), and set `auth` to `oidc`, or to `token` for the first publish of a package.
3. Approve the run in the `npm-publish` environment when GitHub asks.
4. Read the log. In the job Verify and pack (`verify`), `release-check` prints `release-check: ok (channel alpha, version <version>, tag alpha)`. In the job Publish to npm (`publish`), the publish step prints the file list of the tarball and names `@opengsd/gsd-atlas@<version>`; nothing is sent to the registry.
5. If a step fails, fix the cause on a branch, merge it to `main` and start again. The message of a failed `release-check` names each broken rule.

## Publish

1. Run Release again from `main` with `channel` set to `alpha`, `dry_run` unticked and the same `auth`.
2. Approve the run in the `npm-publish` environment.
3. Check the result:
   1. Open `https://www.npmjs.com/package/@opengsd/gsd-atlas`. The page shows the version and a Provenance section that links to the workflow run.
   2. Run `npm view @opengsd/gsd-atlas dist-tags` and confirm that `alpha` is `<version>`.
   3. Run `npm install -g @opengsd/gsd-atlas@alpha`, then `gsd-atlas --version`, which prints the version `<version>`.
   4. In a project directory, run `npm install @opengsd/gsd-atlas@alpha` and then `npm audit signatures`, which verifies the registry signature and the provenance attestation of the installed package.
4. Optionally tag the commit by hand, for example `v<version>`, and create a GitHub release from the `CHANGELOG.md` entry. The workflow does neither.

## Switch later releases to trusted publishing

After the package exists, later releases need no stored token.

1. On npmjs.com, open the package, then Settings, then Trusted Publisher, and choose GitHub Actions.
2. Enter the organisation `open-gsd`, the repository `gsd-atlas`, the workflow file name `release.yml` and the environment name `npm-publish`, and allow `npm publish` among the allowed actions.
3. Prepare a new version as in [Release a later version](#release-a-later-version), because npm never takes the same version number twice. Then run Release within 2 days of saving the configuration, with `auth` set to `oidc`, first as a dry run and then as a real release. A configuration whose first successful publish does not happen within 2 days expires and must be created again.
4. When the OIDC release has worked, open the package, then Settings, then Publishing access, choose Require two-factor authentication and disallow tokens, delete the `NPM_TOKEN` environment secret and revoke the token on npmjs.com.

## Release a later version

1. [Update the packages](#update-the-packages).
2. Set `version` in `package.json` to the next number of the channel: `0.1.0-alpha.1` for the next alpha, `0.2.0-next.0` or `0.2.0-rc.0` for `next`, `1.0.0` for `latest`.
3. Add a dated `## [<version>] - YYYY-MM-DD` entry to `CHANGELOG.md`, with the version number exactly as in `package.json`.
4. Merge to `main`, then run Release with the matching `channel`, first as a dry run and then as a real release.

## Undo a mistake

1. Within 72 hours of publishing a new package that nothing depends on, `npm unpublish @opengsd/gsd-atlas@<version>` removes the version. The version number cannot be used again.
2. After that, deprecate the version instead: `npm deprecate @opengsd/gsd-atlas@<version> "<message for installers>"`. The version stays installable and shows the message.
3. Publish a corrected version with the next number.
