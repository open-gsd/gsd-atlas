/**
 * The inputs of a TypeScript environment profile that live outside tsconfig (PROF-01): `package.json` `engines` and
 * declared packages, the installed versions and `.nvmrc`. Every value is read as data through the confined
 * ProjectFs and returned as written, with its evidence. What a value means is the caller's to judge.
 */
import { createHash } from 'node:crypto';
import { dirOf } from './globs.ts';
import { stripBom } from './jsonc.ts';
import type { InstalledField, PackageFacts, ProjectFs, RawField } from './types.ts';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');
const within = (dir: string, name: string): string => (dir === '' ? name : `${dir}/${name}`);

/** `record` without the keys whose value was not found. */
function found<K extends string, V>(record: Readonly<Record<K, V | undefined>>): Partial<Record<K, V>> {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined)) as Partial<Record<K, V>>;
}

/** A parsed `package.json` and the evidence every value taken from it shares. */
interface Manifest {
  readonly file: string;
  readonly fileSha256: string;
  readonly value: Readonly<Record<string, unknown>>;
}

async function readManifest(fs: ProjectFs, file: string): Promise<Manifest | undefined> {
  const read = await fs.readText(file);
  if (read.kind !== 'ok') return undefined;
  const value: unknown = JSON.parse(stripBom(read.text));
  return isRecord(value) ? { file, fileSha256: sha256(read.text), value } : undefined;
}

/** The string at `section.name` of a manifest. Any other kind of value is not a fact. */
function fieldOf(manifest: Manifest, section: string, name: string): RawField | undefined {
  const entries = manifest.value[section];
  const raw = isRecord(entries) ? entries[name] : undefined;
  return typeof raw === 'string' ? { file: manifest.file, key: `${section}.${name}`, raw, fileSha256: manifest.fileSha256 } : undefined;
}

const declaredOf = (manifest: Manifest, name: string): RawField | undefined =>
  fieldOf(manifest, 'devDependencies', name) ?? fieldOf(manifest, 'dependencies', name);

/** The installed `name`: the nearest `node_modules` at or above `dir`, as Node resolves it. */
async function installedOf(fs: ProjectFs, dir: string, name: string): Promise<InstalledField | undefined> {
  for (let d = dir; ; d = dirOf(d)) {
    const file = within(d, `node_modules/${name}/package.json`);
    const manifest = await readManifest(fs, file);
    if (manifest !== undefined) {
      const version = manifest.value['version'];
      return typeof version === 'string' ? { file, key: 'version', raw: version, version, fileSha256: manifest.fileSha256 } : undefined;
    }
    if (d === '') return undefined;
  }
}

async function nvmrcOf(fs: ProjectFs, file: string): Promise<RawField | undefined> {
  const read = await fs.readText(file);
  if (read.kind !== 'ok') return undefined;
  const raw = stripBom(read.text)
    .split(/\r\n?|\n/)
    .map((line) => line.trim())
    .find((line) => line !== '' && !line.startsWith('#'));
  return raw === undefined ? undefined : { file, key: '', raw, fileSha256: sha256(read.text) };
}

/**
 * The package facts of the project in `root`, a repo-relative directory (`''` for the repository root). `fs` is the
 * only way to the files, so nothing outside the repository is read, and nothing is written.
 */
export async function readPackageFacts(fs: ProjectFs, root: string): Promise<PackageFacts> {
  const dir = root === '.' ? '' : root.replace(/^\/+|\/+$/g, '');
  const manifest = await readManifest(fs, within(dir, 'package.json'));
  const nvmrc = await nvmrcOf(fs, within(dir, '.nvmrc'));
  return {
    engines: manifest === undefined ? {} : found({ node: fieldOf(manifest, 'engines', 'node'), npm: fieldOf(manifest, 'engines', 'npm') }),
    declared: manifest === undefined ? {} : found({ typescript: declaredOf(manifest, 'typescript'), typesNode: declaredOf(manifest, '@types/node') }),
    installed: found({ typescript: await installedOf(fs, dir, 'typescript'), typesNode: await installedOf(fs, dir, '@types/node') }),
    ...(nvmrc === undefined ? {} : { nvmrc }),
    notes: [],
  };
}
