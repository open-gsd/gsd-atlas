/**
 * The installed TypeScript 7 as a test repository's own compiler. The package is a development dependency under the alias
 * `typescript-7`, and its native program is in a package per platform beside it.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const PROGRAM = `@typescript/typescript-${process.platform}-${process.arch}`;

const copy = (from: string, to: string): void => {
  fs.cpSync(from, to, { recursive: true, dereference: true, mode: fs.constants.COPYFILE_FICLONE });
};

/** Copies the package into `root/node_modules/typescript`, without its native program, and returns that folder. */
export function installTypeScript7(root: string): string {
  const dir = path.join(root, 'node_modules', 'typescript');
  copy(path.dirname(createRequire(import.meta.url).resolve('typescript-7/package.json')), dir);
  return dir;
}

/** Copies the native program for this platform into `root/node_modules`, as `npm ci` lays it out. */
export function installTypeScript7Program(root: string): void {
  const manifest = createRequire(import.meta.url).resolve('typescript-7/package.json');
  const from = path.dirname(createRequire(manifest).resolve(`${PROGRAM}/package.json`));
  copy(from, path.join(root, 'node_modules', ...PROGRAM.split('/')));
}
