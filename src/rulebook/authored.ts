/**
 * What hand-written rules say of the uses in a file (RULE-02, RULE-05; D-23; ADR 32 decision 4, Proposed). A rule checks a
 * banned import, a banned symbol or a required linter rule; this decides the first two. A rule blocks only when a person's
 * approval of it stands and it names the approved way. Its words come from its own file. Nothing here reads or writes.
 */
import { isAbsolute } from 'node:path';
import { approvalOf } from './bundle/concepts.ts';
import type { RuleConcept } from './bundle/concepts.ts';
import type { Fact } from './families/index.ts';
import type { FileChange, Finding } from './judge.ts';
import { LINTABLE_FILE } from './linter/protocol.ts';
import type { ApiUse, UseForm } from './uses/analyse.ts';
import { foldKey, moduleOfKey, plainKey } from './uses/key.ts';

export { moduleOfKey, plainKey };

/** A rule of the repository or the shared folder, as the caller hands it in. */
export interface ActiveRule {
  /** The concept's id. It is shown as `repo/<id>` or `shared/<id>`. */
  readonly id: string;
  readonly scope: 'repository' | 'shared';
  /** The version in force. `path` is the file it was read from. */
  readonly concept: RuleConcept & { readonly path?: string };
  /** A person's approval of this version stands, so it may block. */
  readonly enforced: boolean;
  /** What a shared rule's bundle is called. */
  readonly bundle?: string;
}

/**
 * What one rule says of one file, by key. `blocking` counts the uses that stand in code that parses. `shared`: the key is
 * of a global that browsers have too; only a built-in rule says so, never a hand-written one (D-54).
 */
export interface AuthoredDecision {
  readonly id: string;
  /** False: every finding of the rule is advice. */
  readonly mayBlock: boolean;
  /** `through`: the one module that every use of the key was taken through, or null. An exception for it covers the key. */
  readonly byKey: Map<string, { finding: Finding; blocking: number; shared?: true; through?: string | null }>;
}

/** Records the module that `use` was taken through, which stands only while every use of the key was taken through it. */
export function takenThrough(known: { through?: string | null }, { loaded }: ApiUse): void {
  const module = loaded ?? null;
  if (known.through === undefined) known.through = module;
  else if (known.through !== module) known.through = null;
}

export const shownId = ({ scope, id }: { readonly scope: 'repository' | 'shared'; readonly id: string }): string =>
  `${scope === 'shared' ? 'shared' : 'repo'}/${id}`;

/** Where a change lands, when that is another name inside the worktree. One outside is the absolute path. */
export const landed = ({ reaches }: FileChange): string | undefined => (reaches === undefined || isAbsolute(reaches) ? undefined : reaches);

/** `text` as one word of a shell command. */
const quoted = (text: string): string => `'${text.replaceAll("'", "'\\''")}'`;

/** The command a person would run to allow `key` under the rule `id`. */
export const allowCommand = (id: string, key: string): string => `gsd-atlas rules allow ${id} ${quoted(key)}`;

/**
 * Whether the key `named` stands for `key`: it is `key`, or a module or class that `key` is a member of. Both may be spelt
 * as a person writes them: each is folded as a use is.
 */
export function covers(named: string, key: string): boolean {
  const name = foldKey(named);
  const whole = moduleOfKey(name) === name;
  // As it is and folded: a module covers a member of its own, such as `promises`, which alone also names its part.
  return [plainKey(key), foldKey(key)].some((each) => each === name || each.startsWith(`${name}.`) || (whole && each.startsWith(`${name}#`)));
}

/** The platform of the projects Atlas judges. A caller hands it on to whatever asks what a rule is about. */
export const PROJECT_PLATFORM = 'node';

/** Whether `path` is the entry itself or lies below it. A folder's name is no prefix of another's. */
export const within = (path: string, entry: string): boolean => path === entry || path.startsWith(`${entry}/`);

/**
 * Whether what a rule says of its scope takes in `platform` and `path`: its platforms (none: every one) and the folders
 * or files its check names. Without a path, only the platform is asked about.
 */
function inScope({ concept: { check, platforms } }: ActiveRule, path: string | undefined, platform: string): boolean {
  if (platforms.length > 0 && !platforms.includes(platform)) return false;
  if (path === undefined || check === null || check.kind === 'banned_symbol' || check.folders === null) return true;
  return check.folders.some((entry) => within(path, entry));
}

/** Whether the rule has a check that is about a changed code file at `path`, in a project of `platform`. */
export function concerns(rule: ActiveRule, path: string, platform: string): boolean {
  const { check } = rule.concept;
  if (check === null) return false;
  if (check.kind === 'required_lint_rule' && !LINTABLE_FILE.test(path)) return false;
  return inScope(rule, path, platform);
}

/** The forms that load a module. A member of a name that was already bound, and a global, load nothing. */
export const IMPORTS: ReadonlySet<UseForm> = new Set(['named_import', 'reexport', 'module_import', 'require', 'dynamic_import', 'deferred_import']);

/** The key of the finding that `use` is for the rule, or null when the rule says nothing of it. */
function matched({ concept }: ActiveRule, use: ApiUse): string | null {
  const { check } = concept;
  // A part that is taken through a module is a use of that module too.
  if (check?.kind === 'banned_symbol') {
    const key = plainKey(use.key);
    // The class is a use of its own beside the instance, so only a rule about the instance itself matches it.
    if (use.form === 'construct') return foldKey(check.symbol) === key ? key : null;
    return [key, use.loaded].some((each) => each !== undefined && covers(check.symbol, each)) ? key : null;
  }
  if (check?.kind !== 'banned_import' || !IMPORTS.has(use.form)) return null;
  const { specifier } = check;
  const banned = (module: string): boolean =>
    specifier.endsWith('/*') ? module.startsWith(`${plainKey(specifier.slice(0, -2))}/`) : module === plainKey(specifier);
  return [moduleOfKey(use.key), ...(use.loaded === undefined ? [] : [use.loaded])].map(plainKey).find(banned) ?? null;
}

const DAY = /^\d{4}-\d{2}-\d{2}/;
const WEB = /^https?:\/\//;

/** Where an OKF `sources` entry points, as text, or undefined when it names no place. */
function placeOf(source: string | Readonly<Record<string, unknown>>): string | undefined {
  const named = typeof source === 'string' ? [source] : ['url', 'resource', 'path', 'title'].map((key) => source[key]);
  return named.find((each): each is string => typeof each === 'string' && each.trim() !== '');
}

function cited(place: string): Fact {
  return { statement: `The rule cites ${place}.`, citation: { source: place, ...(WEB.test(place) ? { url: place } : {}) } };
}

/** The finding of one rule and key: the rule's own words, the use itself and what the rule cites. */
export function findingOf(rule: ActiveRule, key: string, path: string): Finding {
  const { concept } = rule;
  const { check, approved_way: way } = concept;
  const id = shownId(rule);
  const file = concept.path ?? id;
  const bundle = rule.scope === 'shared' ? (rule.bundle ?? 'shared') : undefined;
  const approval = approvalOf(concept);
  const day = approval.state === 'approved' ? DAY.exec(approval.at)?.[0] : undefined;
  const signed = approval.state === 'approved' ? { verified_by: approval.by } : {};
  const text = way?.text ?? `${concept.title}. This rule names no approved way, so it only advises.`;
  const found = check?.kind === 'required_lint_rule' ? "reported by the project's linter" : check?.kind === 'banned_import' ? 'imported' : 'used';
  const statement = `${key} is ${found} here.`;
  return {
    rule: {
      id,
      title: concept.title,
      source: file,
      status: concept.status,
      enforced_as: 'authored',
      applies_to: [...concept.platforms],
      ...signed,
      ...(bundle === undefined ? {} : { bundle }),
    },
    key,
    path,
    approved_way: {
      text: bundle === undefined ? text : `${text} This rule comes from the shared bundle ${bundle}, so an exception for it belongs there.`,
      ...(way?.example === undefined ? {} : { example: way.example }),
    },
    facts: [
      { statement, citation: { source: file, ...signed, ...(day === undefined ? {} : { read_at: day }) } },
      ...concept.sources.map(placeOf).filter((place) => place !== undefined).map(cited),
    ],
    ...(bundle === undefined ? { allow: allowCommand(id, key) } : {}),
  };
}

/**
 * One answer for each rule with a banned import or symbol that concerns `path`, or `landed`, where the path lands,
 * whether or not it found a use. A finding names `path`.
 */
export function authoredFindings(
  uses: readonly ApiUse[],
  path: string,
  rules: readonly ActiveRule[],
  platform: string,
  landed: string = path,
): AuthoredDecision[] {
  return rules
    .filter((rule) => rule.concept.check?.kind !== 'required_lint_rule' && (concerns(rule, path, platform) || concerns(rule, landed, platform)))
    .map((rule) => {
      const byKey: AuthoredDecision['byKey'] = new Map();
      for (const use of uses) {
        const key = matched(rule, use);
        if (key === null) continue;
        const known = byKey.get(key) ?? { finding: findingOf(rule, key, path), blocking: 0 };
        takenThrough(known, use);
        if (!use.in_error) known.blocking += 1;
        byKey.set(key, known);
      }
      return { id: shownId(rule), mayBlock: rule.enforced && rule.concept.approved_way !== null, byKey };
    });
}

export interface ApplicableRules {
  /** Rules that can block: they have a check, an approval and an approved way. */
  readonly rules: readonly ActiveRule[];
  /** Everything else that applies: rules without a check, and rules that can only advise. */
  readonly guidance: readonly ActiveRule[];
}

/**
 * The rules and guidance of the repository and the shared folder for one platform, and for `path` when one is asked
 * about, each sorted by the id they are shown with.
 */
export function applicableRules(
  set: { readonly rules: readonly ActiveRule[] },
  { path, platform }: { readonly path?: string; readonly platform: string },
): ApplicableRules {
  const applying = set.rules
    .filter((rule) => inScope(rule, path, platform))
    .sort((a, b) => (shownId(a) < shownId(b) ? -1 : shownId(a) > shownId(b) ? 1 : 0));
  const blocks = ({ concept, enforced }: ActiveRule): boolean => concept.check !== null && concept.approved_way !== null && enforced;
  return { rules: applying.filter(blocks), guidance: applying.filter((rule) => !blocks(rule)) };
}
