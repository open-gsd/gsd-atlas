/**
 * `gsd-atlas git-hook install` (GUIDE-13; D-09): the Node and the entry of this command are sent to the Host, which
 * writes the hook or says what is already there, and the person reads which of the two happened.
 *
 * It imports only the host-client seam (adapter rule). A path and the text to add are printed with their control and
 * hidden characters escaped; the text otherwise stands as the Host wrote it, so that it can be copied.
 */
import { z } from 'zod';

import { EXIT_FAILURE, EXIT_OK, exitCodeFor } from './exit.ts';
import type { InitEnvironment } from './init.ts';
import { ask, definedOf } from './profile.ts';
import type { ProfileIo, ProfileSelection } from './profile.ts';
import { printEnvelope, visible } from './text.ts';

export interface GitHookIo extends ProfileIo {
  /** Where the Node and the entry of this command come from; the bin supplies it. */
  readonly init?: InitEnvironment | undefined;
}

const REPLY = z.looseObject({ installed: z.boolean(), path: z.string(), found: z.string().optional(), line: z.string() });

/** For each thing the Host can find: what it means, and where in that file the text goes. */
const FOUND: Readonly<Record<string, readonly [string, (file: string) => string]>> = {
  husky: ['This repository uses husky', (file) => `Add the line below to ${file}.`],
  lefthook: [
    'This repository uses lefthook',
    (file) =>
      /\.ya?ml$/.test(file)
        ? `Add the keys below to ${file}.`
        : `Give ${file} the keys below, which are written as YAML, in its own format.`,
  ],
  pre_commit_config: ['This repository uses the pre-commit framework', (file) => `Add the entry below to the list under repos in ${file}.`],
  hooks_path: ['This repository takes its hooks from a configured or linked folder', (file) => `Add the text below to ${file}, the pre-commit hook there.`],
  pre_commit: ['This repository already has a pre-commit hook', (file) => `Add the text below to ${file}.`],
};

function told({ installed, path: file, found, line }: z.infer<typeof REPLY>): string {
  const at = visible(file);
  if (installed) return `Installed the pre-commit hook at ${at}\nTo remove it, delete that file.\n`;
  const [what, where] = FOUND[found ?? ''] ?? [
    `This repository has a hook setup that Atlas leaves as it is (${visible(found ?? 'unknown')})`,
    (name: string) => `Add the text below to ${name}.`,
  ];
  return [
    `${what}, so nothing was changed.`,
    where(at),
    'It lets a commit through with a warning where Atlas is not installed.',
    '',
    visible(line, '\n\t'),
    '',
  ].join('\n');
}

/** Run `gsd-atlas git-hook install`. Resolves to the process exit code. */
export async function runGitHookInstall(io: GitHookIo, selection: ProfileSelection): Promise<number> {
  // The same Node and `gsd-atlas` file that `init` registers: absolute paths of this installation.
  const node = io.init?.mcp.command;
  const entry = io.init?.claude?.().cliEntry;
  if (node === undefined || entry === undefined) {
    io.stderr.write('gsd-atlas: error git_hook_unavailable: git-hook install is not available in this build\n');
    return EXIT_FAILURE;
  }
  const reply = await ask(io, 'git_hook_install', { ...definedOf(selection), node, entry });
  if (reply === null) return EXIT_FAILURE;
  if (!reply.ok) {
    printEnvelope(io, reply);
    return exitCodeFor(reply);
  }
  const data = REPLY.safeParse(reply.data);
  if (!data.success) {
    io.stderr.write('gsd-atlas: error git_hook_reply_unreadable: the host gave a reply that this command cannot read\n');
    return EXIT_FAILURE;
  }
  io.stdout.write(told(data.data));
  return EXIT_OK;
}
