/**
 * Proposes the TypeScript environment profile of a project (PROF-01; ADR 32 decision 6, Proposed). Every fact comes
 * from project-model's `readPackageFacts` and tsconfig chain. A field with no source is `unknown`, never guessed,
 * and nothing is written.
 */
import { createHash } from 'node:crypto';
import { gtr, minVersion, validRange } from 'semver';
import { createTypeScriptProjectModel, readPackageFacts } from '../../project-model/index.ts';
import type { ConfigInfo, PackageFacts, ProjectFs, RawField } from '../../project-model/index.ts';
import type { Evidence, ProfileConflict, ProfileField, ProfileProposal } from './types.ts';

/**
 * The input that sets the Node floor: the Open GSD team's ruling on research Open Question 7 (d),
 * `Q7.floor = engines` (plan 04-19 Task 1, D-02). `.nvmrc` and `@types/node` are shown and compared, never used
 * as the floor.
 */
const NODE_FLOOR_SOURCE = 'engines';

const UNKNOWN: ProfileField = { value: null, state: 'unknown', evidence: [] };
const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');
const within = (dir: string, name: string): string => (dir === '' ? name : `${dir}/${name}`);

const evidenceOf = ({ file, key, raw, fileSha256 }: RawField): Evidence => ({ file, key, raw, fileSha256 });
const known = (value: string | readonly string[], ...evidence: Evidence[]): ProfileField => ({ value, state: 'known', evidence });
const unread = (field: RawField): ProfileField => ({ value: null, state: 'unknown', evidence: [evidenceOf(field)] });

/** The lowest version a range allows. A range `semver` cannot parse, or that says nothing, has none. */
function floorOf(range: string): string | undefined {
  if (range.trim() === '' || validRange(range) === null) return undefined;
  return minVersion(range)?.version;
}

function nodeFloor(facts: PackageFacts): ProfileField {
  const field = facts[NODE_FLOOR_SOURCE].node;
  if (field === undefined) return UNKNOWN;
  const floor = floorOf(field.raw);
  return floor === undefined ? unread(field) : known(floor, evidenceOf(field));
}

/** The major line `.nvmrc` pins. An alias (`lts/*`, `node`, a codename) is not a version and is not resolved. */
function nodeLine(nvmrc: RawField | undefined): ProfileField {
  if (nvmrc === undefined) return UNKNOWN;
  const line = /^v?(\d+)(?:\.\d+){0,2}$/.exec(nvmrc.raw)?.[1];
  return line === undefined ? unread(nvmrc) : known(line, evidenceOf(nvmrc));
}

function packageField(declared: RawField | undefined): ProfileField {
  if (declared === undefined) return UNKNOWN;
  return { value: null, state: 'declared_not_installed', evidence: [evidenceOf(declared)] };
}

type Option = 'target' | 'lib';

function compilerOption(config: ConfigInfo | undefined, option: Option, hashes: ReadonlyMap<string, string>): ProfileField {
  const value = config?.[option];
  const file = config?.[`${option}From`];
  if (config === undefined || value === undefined || file === undefined) return UNKNOWN;
  const fileSha256 = hashes.get(file);
  if (fileSha256 === undefined) return UNKNOWN;
  return known(value, { file, key: `compilerOptions.${option}`, raw: value, fileSha256, chain: config.chain });
}

/**
 * The root `tsconfig.json` of `dir` as project-model reads it, with the hash of each file it read. The config
 * hashes project-model reports are normalised, so the hash of the text itself is taken as it passes through.
 */
async function readConfig(fs: ProjectFs, dir: string): Promise<{ config: ConfigInfo | undefined; hashes: ReadonlyMap<string, string> }> {
  const hashes = new Map<string, string>();
  const hashing: ProjectFs = {
    async readText(path) {
      const read = await fs.readText(path);
      if (read.kind === 'ok') hashes.set(path, sha256(read.text));
      return read;
    },
    exists: (paths) => fs.exists(paths),
  };
  const path = within(dir, 'tsconfig.json');
  const description = await createTypeScriptProjectModel(hashing).describe({ overlayPaths: [], extraConfigs: [path] });
  return { config: description.configs.find((c) => c.path === path), hashes };
}

/** The floor's major line against the lines of `.nvmrc` and `@types/node`. Only a line below it is a conflict. */
function conflictsWithFloor(facts: PackageFacts, floor: ProfileField, line: ProfileField): ProfileConflict[] {
  if (typeof floor.value !== 'string') return [];
  const floorLine = Number(floor.value.split('.')[0]);
  const conflicts: ProfileConflict[] = [];
  const range = facts.declared.typesNode?.raw;
  // A range is below the line only when everything it allows is: `>=22` is not.
  if (range !== undefined && validRange(range) !== null && gtr(`${String(floorLine)}.0.0`, range)) {
    conflicts.push({ fields: ['types_node', 'node_floor'], reason: 'types_node_line_below_engines_floor' });
  }
  if (typeof line.value === 'string' && Number(line.value) < floorLine) {
    conflicts.push({ fields: ['node_line', 'node_floor'], reason: 'nvmrc_line_below_engines_floor' });
  }
  return conflicts;
}

/** sha256 of the evidence of every field, sorted, so that the order of fields and files does not matter. */
function inputsHash(fields: ProfileProposal['fields']): string {
  const items = Object.values(fields)
    .flatMap((field) => field.evidence)
    .map((e) => JSON.stringify([e.file, e.key, e.raw, e.fileSha256, e.chain ?? []]));
  return sha256([...new Set(items)].sort().join('\n'));
}

/**
 * The profile Atlas proposes for the project in `root`, a repo-relative directory (`''` for the repository root).
 * `fs` is the only way to the files.
 */
export async function proposeProfile(deps: { readonly fs: ProjectFs; readonly root: string }): Promise<ProfileProposal> {
  const dir = deps.root === '.' ? '' : deps.root.replace(/^\/+|\/+$/g, '');
  const facts = await readPackageFacts(deps.fs, dir);
  const { config, hashes } = await readConfig(deps.fs, dir);
  const floor = nodeFloor(facts);
  const line = nodeLine(facts.nvmrc);
  const fields: ProfileProposal['fields'] = {
    node_floor: floor,
    node_line: line,
    typescript: packageField(facts.declared.typescript),
    types_node: packageField(facts.declared.typesNode),
    ts_target: compilerOption(config, 'target', hashes),
    ts_lib: compilerOption(config, 'lib', hashes),
    // No rule pack exists yet; a person adds them when confirming.
    rule_packs: known([]),
  };
  return { kind: 'typescript', platform: 'node', fields, conflicts: conflictsWithFloor(facts, floor, line), inputs_sha256: inputsHash(fields) };
}
