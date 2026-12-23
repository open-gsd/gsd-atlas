/**
 * Atlas's two skills in an agent host's user skill folder (INTG-06). Only the folders named in `ATLAS_SKILLS` are ever
 * written or removed; a folder of that name that is a link is left alone, because what it points at is the person's own
 * copy. Every path comes from the injected home directory. Imports node: built-ins only (adapter rule).
 */
import { randomBytes } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** The skill folders Atlas installs, as they are named under `skills/` in the package. */
export const ATLAS_SKILLS = ['gsd-atlas', 'gsd-atlas-module-author'] as const;

/** The hosts whose user skill folder init knows. */
export type SkillTarget = 'claude';

const SKILL_ROOTS: Readonly<Record<SkillTarget, readonly string[]>> = { claude: ['.claude', 'skills'] };

export interface SkillResult {
  /** The skill's `SKILL.md`. */
  readonly file: string;
  readonly action: 'created' | 'updated' | 'unchanged' | 'removed' | 'skipped' | 'refused';
  readonly reason?: string;
}

export interface SkillOptions {
  readonly home: string;
  readonly target: SkillTarget;
  /** Report what would happen and write nothing. */
  readonly dryRun?: boolean;
}

const IS_A_LINK = 'the folder is a link, so it and what it points at were left as they are';

/** The files of a folder by relative path. An entry that is neither a file nor a folder maps to null. */
type Tree = ReadonlyMap<string, Buffer | null>;

async function readTree(dir: string, prefix = ''): Promise<Tree> {
  const files = new Map<string, Buffer | null>();
  for (const entry of await readdir(path.join(dir, prefix), { withFileTypes: true })) {
    const relative = path.join(prefix, entry.name);
    if (entry.isDirectory()) {
      for (const [name, bytes] of await readTree(dir, relative)) files.set(name, bytes);
    } else {
      files.set(relative, entry.isFile() ? await readFile(path.join(dir, relative)) : null);
    }
  }
  return files;
}

function sameTree(a: Tree, b: Tree): boolean {
  if (a.size !== b.size) return false;
  for (const [name, bytes] of a) {
    const other = b.get(name);
    if (bytes === null || other === null || other === undefined || !bytes.equals(other)) return false;
  }
  return true;
}

/** Build the folder beside its place and move it there, so a failure never leaves half a skill. */
async function replaceFolder(dest: string, files: Tree): Promise<void> {
  const parent = path.dirname(dest);
  await mkdir(parent, { recursive: true });
  const temp = path.join(parent, `.${path.basename(dest)}.${randomBytes(6).toString('hex')}.tmp`);
  try {
    await mkdir(temp);
    for (const [name, bytes] of files) {
      if (bytes === null) continue;
      await mkdir(path.dirname(path.join(temp, name)), { recursive: true });
      await writeFile(path.join(temp, name), bytes);
    }
    await rm(dest, { recursive: true, force: true });
    await rename(temp, dest);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

/** What is at `p`, without following a link; null when nothing is. */
async function entryAt(p: string): Promise<Awaited<ReturnType<typeof lstat>> | null> {
  try {
    return await lstat(p);
  } catch (error) {
    const code = (error as { readonly code?: unknown }).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    throw error;
  }
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const folderOf = (options: SkillOptions, name: string): string => path.join(options.home, ...SKILL_ROOTS[options.target], name);

async function installOne(options: SkillOptions, sourceDir: string, name: string): Promise<SkillResult> {
  const dest = folderOf(options, name);
  const file = path.join(dest, 'SKILL.md');
  try {
    const wanted = await readTree(path.join(sourceDir, name));
    const present = await entryAt(dest);
    if (present?.isSymbolicLink() === true) return { file, action: 'skipped', reason: IS_A_LINK };
    if (present !== null && !present.isDirectory()) return { file, action: 'refused', reason: `${dest} exists but is not a folder` };
    if (present !== null && sameTree(await readTree(dest), wanted)) return { file, action: 'unchanged' };
    if (options.dryRun !== true) await replaceFolder(dest, wanted);
    return { file, action: present === null ? 'created' : 'updated' };
  } catch (error) {
    return { file, action: 'refused', reason: `could not install the skill: ${reasonOf(error)}` };
  }
}

/** Copy each of Atlas's skills from the package's `skills` folder, replacing only Atlas's own folders. */
export async function installSkills(options: SkillOptions & { readonly sourceDir: string }): Promise<SkillResult[]> {
  const results: SkillResult[] = [];
  for (const name of ATLAS_SKILLS) results.push(await installOne(options, options.sourceDir, name));
  return results;
}

/** Remove Atlas's skill folders. A folder that is not there gives no result. */
export async function removeSkills(options: SkillOptions): Promise<SkillResult[]> {
  const results: SkillResult[] = [];
  for (const name of ATLAS_SKILLS) {
    const dest = folderOf(options, name);
    const file = path.join(dest, 'SKILL.md');
    try {
      const present = await entryAt(dest);
      if (present === null) continue;
      if (present.isSymbolicLink()) {
        results.push({ file, action: 'skipped', reason: IS_A_LINK });
        continue;
      }
      if (options.dryRun !== true) await rm(dest, { recursive: true, force: true });
      results.push({ file, action: 'removed' });
    } catch (error) {
      results.push({ file, action: 'refused', reason: `could not remove the skill: ${reasonOf(error)}` });
    }
  }
  return results;
}
