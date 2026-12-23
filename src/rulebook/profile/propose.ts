/**
 * Proposes the TypeScript environment profile of a project (PROF-01; ADR 32 decision 6, Proposed). Every fact comes
 * from project-model's `readPackageFacts` and tsconfig chain. A field with no source is `unknown`, never guessed,
 * and nothing is written.
 */
import { createHash } from 'node:crypto';
import { gtr, minVersion, satisfies, valid, validRange } from 'semver';
import { createTypeScriptProjectModel, PROJECT_MODEL_CODES, readPackageFacts } from '../../project-model/index.ts';
import type { ConfigInfo, InstalledField, PackageFacts, ProjectFs, RawField } from '../../project-model/index.ts';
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
export function floorOf(range: string): string | undefined {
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
export const lineOf = (raw: string): string | undefined => /^v?(\d+)(?:\.\d+){0,2}$/.exec(raw)?.[1];

function nodeLine(nvmrc: RawField | undefined): ProfileField {
  if (nvmrc === undefined) return UNKNOWN;
  const line = lineOf(nvmrc.raw);
  return line === undefined ? unread(nvmrc) : known(line, evidenceOf(nvmrc));
}

/**
 * The installed version, with the declared range beside it. A declared range is never the value. An install that
 * could not be read also reads as not installed here, and the proposal's notes say which one it was.
 */
function packageField(installed: InstalledField | undefined, declared: RawField | undefined): ProfileField {
  const asked = declared === undefined ? [] : [evidenceOf(declared)];
  if (installed !== undefined) return known(installed.version, evidenceOf(installed), ...asked);
  return declared === undefined ? UNKNOWN : { value: null, state: 'declared_not_installed', evidence: asked };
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

/** What project-model reports when a config, or one it extends, was not read. */
const INCOMPLETE_CHAIN: ReadonlySet<string> = new Set([
  PROJECT_MODEL_CODES.tsconfigInvalid,
  PROJECT_MODEL_CODES.extendsOutsideRepo,
  PROJECT_MODEL_CODES.extendsUnresolved,
  PROJECT_MODEL_CODES.extendsCycle,
  PROJECT_MODEL_CODES.extendsTooDeep,
]);

interface ReadConfig {
  readonly config: ConfigInfo | undefined;
  readonly hashes: ReadonlyMap<string, string>;
  readonly notes: readonly string[];
}

/**
 * The `tsconfig.json` of `dir` as project-model reads it, with the hash of each file it read. The config hashes
 * project-model reports are normalised, so the hash of the text itself is taken as it passes through. Only this
 * config and what it extends are read, so every diagnostic is about its chain.
 */
async function readConfig(fs: ProjectFs, dir: string): Promise<ReadConfig> {
  const path = within(dir, 'tsconfig.json');
  const hashes = new Map<string, string>();
  let missing = true;
  const observed: ProjectFs = {
    async readText(file) {
      const read = await fs.readText(file);
      if (file === path) missing = read.kind === 'missing';
      if (read.kind === 'ok') hashes.set(file, sha256(read.text));
      return read;
    },
    // Discovery asks for this one config; whether it is there is settled by reading it.
    exists: () => Promise.resolve(new Set([path])),
  };
  const description = await createTypeScriptProjectModel(observed).describe({ overlayPaths: [], extraConfigs: [path] });
  const config = description.configs.find((c) => c.path === path);
  if (config === undefined) return { config, hashes, notes: missing ? [] : ['tsconfig_unreadable'] };
  const incomplete = description.diagnostics.some((d) => INCOMPLETE_CHAIN.has(d.code));
  return { config, hashes, notes: incomplete ? ['tsconfig_extends_incomplete'] : [] };
}

/**
 * Inputs that disagree. The floor's major line is compared with the lines of `@types/node` and `.nvmrc`, where only
 * a line below it counts; an installed version is compared with the range that asked for it.
 */
function conflictsOf(facts: PackageFacts, floor: ProfileField, line: ProfileField): ProfileConflict[] {
  const conflicts: ProfileConflict[] = [];
  if (typeof floor.value === 'string') {
    const floorLine = Number.parseInt(floor.value, 10);
    const installed = facts.installed.typesNode?.version;
    const range = facts.declared.typesNode?.raw;
    // What is installed counts. A declared range is below the line only when all it allows is: `>=22` is not.
    const typesBelow =
      installed !== undefined
        ? Number.parseInt(installed, 10) < floorLine
        : range !== undefined && validRange(range) !== null && gtr(`${String(floorLine)}.0.0`, range);
    if (typesBelow) conflicts.push({ fields: ['types_node', 'node_floor'], reason: 'types_node_line_below_engines_floor' });
    if (typeof line.value === 'string' && Number(line.value) < floorLine) {
      conflicts.push({ fields: ['node_line', 'node_floor'], reason: 'nvmrc_line_below_engines_floor' });
    }
  }
  for (const [name, key] of [['typescript', 'typescript'], ['types_node', 'typesNode']] as const) {
    const version = facts.installed[key]?.version;
    const range = facts.declared[key]?.raw;
    if (version === undefined || range === undefined || valid(version) === null || validRange(range) === null) continue;
    if (!satisfies(version, range)) conflicts.push({ fields: [name], reason: 'installed_outside_declared_range' });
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
  const { config, hashes, notes } = await readConfig(deps.fs, dir);
  const floor = nodeFloor(facts);
  const line = nodeLine(facts.nvmrc);
  const fields: ProfileProposal['fields'] = {
    node_floor: floor,
    node_line: line,
    typescript: packageField(facts.installed.typescript, facts.declared.typescript),
    types_node: packageField(facts.installed.typesNode, facts.declared.typesNode),
    ts_target: compilerOption(config, 'target', hashes),
    ts_lib: compilerOption(config, 'lib', hashes),
    // No rule pack exists yet; a person adds them when confirming.
    rule_packs: known([]),
  };
  return {
    kind: 'typescript',
    platform: 'node',
    fields,
    conflicts: conflictsOf(facts, floor, line),
    notes: [...facts.notes, ...notes],
    inputs_sha256: inputsHash(fields),
  };
}
