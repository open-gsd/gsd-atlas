/**
 * What the identity of a symbol keeps and loses (ADR 6 decision 6 and its amendment of 2026-12-21; MAP-07): the contract
 * that each back-end of the Code Map has to pass. Test code: the build leaves it out, and only a `*.test.ts` of the Code
 * Map imports it.
 *
 * An identity is compared by its path, qualified name, kind and discriminator, never by a handle: a handle names one
 * version of a file, and an id of a back-end names nothing outside that back-end.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { TestContext } from 'node:test';

import type { SymbolIdentity } from '../../facts/index.ts';
import { createCodeMap, mapStatus } from '../index.ts';
import type { BackEnd, MapAnswer, MapItem, MapQuestion, SdkDeps, TargetRef, TouchAnswer, TouchOptions } from '../index.ts';
import { ROUTING } from '../routing.ts';
import type { RoutingTable } from '../routing.ts';
import { QUESTION_KINDS } from '../types.ts';

/** What a back-end may know less of than the grammar tier. All else it has to give as this contract says. */
export interface BackEndKnows {
  /** `each`: an identity for each signature of an overloaded function. `implementation`: that of the implementation only. */
  readonly functionOverloads: 'each' | 'implementation';
  /** The same for an overloaded method. */
  readonly methodOverloads: 'each' | 'implementation';
}

/** One back-end over one worktree that holds the files of the contract. */
export interface IdentitySubject {
  readonly backEnd: BackEnd;
  /**
   * The alpha over the same worktree, where `backEnd` is another one: as in the Host, the Code Map compares lists and
   * reads SDK uses with it, and it answers about content that is not written.
   */
  readonly alpha?: BackEnd;
  readonly worktree: string;
  readonly knows: BackEndKnows;
  /** Writes files of the worktree. The index need not know of them before `reindex`. */
  write(files: Readonly<Record<string, string>>): Promise<void>;
  move(from: string, to: string): Promise<void>;
  /** Brings the index up to the files; with `full`, throws the index away and builds it from the files again. */
  reindex(scope?: 'full'): Promise<void>;
  close(): Promise<void>;
}

/** A subject whose worktree holds `files`, indexed. */
export type MakeIdentitySubject = (files: Readonly<Record<string, string>>) => Promise<IdentitySubject>;

/**
 * The forms of an id of codegraph (06-RESEARCH.md, T4): a node is `<kind>:<32 hex>`, a file node is `file:<path>` and a
 * route node is `route:<path>:<line>:<METHOD>:<route>`.
 */
const FOREIGN_ID_FORMS: readonly RegExp[] = [
  /[a-z_]+:[0-9a-f]{32}(?![0-9a-f])/,
  /(?<![\w-])file:(?!\/\/)[^\s"']*[./][^\s"']*/,
  /(?<![\w-])route:[^\s:"']+:\d+:[A-Z]+:/,
];

/** A run of text that can be base64url, as the two parts of a cursor are. */
const ENCODED = /[A-Za-z0-9_-]{24,}/g;

/** Every string of `value`, the names of its fields too, with what each run of base64url in it decodes to. */
function stringsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value, ...(value.match(ENCODED) ?? []).map((run) => Buffer.from(run, 'base64url').toString('utf8'))];
  if (value === null || typeof value !== 'object') return [];
  if (value instanceof Map || value instanceof Set) return [...value].flatMap(stringsOf);
  return Object.entries(value).flatMap(([field, inner]) => [...stringsOf(field), ...stringsOf(inner)]);
}

/** Every text in `value`, at any depth, that has the form of an id of codegraph. */
export function foreignIdsIn(value: unknown): string[] {
  return stringsOf(value).flatMap((text) => FOREIGN_ID_FORMS.flatMap((form) => form.exec(text)?.[0] ?? []));
}

/** The kinds of symbol that Atlas has (src/precise-resolver/typescript/identity.ts). */
const SYMBOL_KINDS: ReadonlySet<string> = new Set(['function', 'constant', 'variable', 'class', 'interface', 'type', 'enum', 'namespace', 'method', 'property']);
/** What an item without an identity can be. */
const OTHER_KINDS: ReadonlySet<string> = new Set(['file', 'import', 'unknown']);

const inRepository = (file: string): boolean => file !== '' && !path.posix.isAbsolute(file) && !path.win32.isAbsolute(file) && !file.split('/').includes('..');

/**
 * What holds for every answer, whatever was asked: no id of a back-end, no path of this machine, each path inside the
 * repository, and each item with an identity of Atlas or else a file.
 */
function checkAnswer(answer: unknown, worktree: string, repositories: Set<string>): void {
  assert.deepEqual(foreignIdsIn(answer), [], 'a text has the form of an id of a back-end');
  const roots = [worktree, fs.realpathSync(worktree)];
  for (const text of stringsOf(answer)) {
    assert.ok(!roots.some((root) => text.includes(root)), `a path of this machine: ${text}`);
  }
  const visit = (value: unknown): void => {
    if (value === null || typeof value !== 'object') return;
    const record = value as Readonly<Record<string, unknown>>;
    if (typeof record['path'] === 'string') assert.ok(inRepository(record['path']), `not a path of the repository: ${record['path']}`);
    if ('qualifiedName' in record) {
      const identity = value as SymbolIdentity;
      repositories.add(identity.repo);
      assert.ok(identity.qualifiedName !== '' && !identity.qualifiedName.includes('::'), `not a name of Atlas: ${identity.qualifiedName}`);
      assert.ok(SYMBOL_KINDS.has(identity.kind), `not a kind of Atlas: ${identity.kind}`);
    }
    if ('identity' in record) {
      const item = value as Pick<MapItem, 'identity' | 'kind' | 'path'>;
      assert.ok(fs.existsSync(path.join(worktree, item.path)), `an item of a file that is not there: ${item.path}`);
      if (item.identity === null) assert.ok(OTHER_KINDS.has(item.kind), `an item of kind ${item.kind} without an identity`);
      else assert.deepEqual([item.identity.path, item.identity.kind], [item.path, item.kind], 'the identity is of another item');
    }
    Object.values(record).forEach(visit);
  };
  visit(answer);
  assert.ok(repositories.size <= 1, `identities of more than one repository: ${[...repositories].join(', ')}`);
}

/** An identity as one line: what two of them are compared by. */
const idOf = (identity: SymbolIdentity | null): string =>
  identity === null ? 'no identity' : [identity.path, identity.qualifiedName, identity.kind, identity.discriminator ?? ''].join(' ').trimEnd();

const idsOf = (answer: MapAnswer): string[] => (answer.results?.items ?? []).map((item) => idOf(item.identity));
const targetIds = (answer: MapAnswer): string[] => answer.targets.map((target) => idOf(target.identity)).sort();
const pathsOf = (rows: ReadonlyArray<{ readonly path: string }> | undefined): string[] => [...new Set((rows ?? []).map((row) => row.path))].sort();

const fixtureFiles = (): Record<string, string> => {
  const file = path.resolve(import.meta.dirname, '..', '__fixtures__', 'identity', 'files.json');
  const lines = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, readonly string[]>;
  return Object.fromEntries(Object.entries(lines).map(([name, text]) => [name, `${text.join('\n')}\n`]));
};

/** An SDK that lists nothing: enough for the section of SDK uses to have rows. */
const SDK: SdkDeps = { ids: () => ['node:24.0.0'], lookup: () => ({ missing: 'sdk' }) };

export function defineIdentityContract(label: string, make: MakeIdentitySubject): void {
  const FILES = fixtureFiles();

  /** A subject and a Code Map that sends every routed kind to it. Each answer that it gives is checked. */
  async function world(t: TestContext) {
    const subject = await make(FILES);
    t.after(() => subject.close());
    const { backEnd, alpha, worktree } = subject;
    const backEnds = { ...(alpha === undefined ? {} : { alpha }), [backEnd.id]: backEnd };
    const routing: RoutingTable = ROUTING.map((entry) => (entry.route === 'not_routed' ? entry : { ...entry, route: { backEnds: [backEnd.id] } }));
    const map = createCodeMap({ backEnds, routing, sdk: SDK });
    const repositories = new Set<string>();
    const checked = <T>(answer: T): T => {
      checkAnswer(answer, worktree, repositories);
      return answer;
    };
    const ask = async (question: MapQuestion): Promise<MapAnswer> => checked(await map.ask(question, { worktree, waitMs: 60_000 }));
    const definitions = (target: TargetRef): Promise<MapAnswer> => ask({ kind: 'definitions', target });
    return {
      subject,
      ask,
      definitions,
      /** The identities of the definitions of one file, in the order of the answer. */
      of: async (file: string): Promise<string[]> => idsOf(await definitions({ path: file })),
      touch: async (refs: readonly TargetRef[], options: Partial<TouchOptions> = {}): Promise<TouchAnswer> =>
        checked(await map.touch(refs, { worktree, waitMs: 60_000, ...options })),
      status: async () => checked(await mapStatus({ backEnds, routing }, worktree)),
      /** Every identity that the files have, in the order of the files. */
      async all(): Promise<string[]> {
        const ids: string[] = [];
        for (const file of Object.keys(FILES)) ids.push(...idsOf(await definitions({ path: file })));
        return ids;
      },
    };
  }

  describe(`identity contract: ${label}`, () => {
    it('a line added above a function, or a comment in it, leaves the identity as it is', async (t) => {
      const w = await world(t);
      const before = await w.definitions({ path: 'a.ts' });
      assert.deepEqual(idsOf(before), ['a.ts load function']);
      await w.subject.write({ 'a.ts': '// a new first line\nexport function load(): number {\n  // why\n  return 1;\n}\n' });
      await w.subject.reindex();
      const after = await w.definitions({ path: 'a.ts' });
      assert.equal(after.results?.items[0]?.span.startLine, 1, 'the new content was read');
      assert.deepEqual(idsOf(after), idsOf(before));
      assert.deepEqual(after.results?.items[0]?.identity, before.results?.items[0]?.identity);
    });

    it('a renamed function is a new identity, and the old one is gone', async (t) => {
      const w = await world(t);
      assert.deepEqual(await w.of('a.ts'), ['a.ts load function']);
      await w.subject.write({ 'a.ts': 'export function fetch(): number {\n  return 1;\n}\n' });
      await w.subject.reindex();
      assert.deepEqual(await w.of('a.ts'), ['a.ts fetch function']);
      const old = await w.definitions({ symbol: 'load', path: 'a.ts' });
      assert.deepEqual([old.targets, idsOf(old)], [[], []]);
      assert.deepEqual(idsOf(await w.definitions({ symbol: 'load' })), ['g.ts load function']);
    });

    it('a moved file has new identities with the new path and the same names, and nothing is left under the old path', async (t) => {
      const w = await world(t);
      const before = await w.of('over.ts');
      assert.ok(before.length > 0);
      await w.subject.move('over.ts', 'moved/over.ts');
      await w.subject.reindex();
      assert.deepEqual(
        await w.of('moved/over.ts'),
        before.map((id) => id.replace('over.ts ', 'moved/over.ts ')),
      );
      const old = await w.definitions({ path: 'over.ts' });
      assert.deepEqual([old.targets, idsOf(old)], [[], []]);
      for (const symbol of ['pick', 'Box', 'put']) {
        assert.deepEqual(pathsOf((await w.definitions({ symbol })).results?.items), ['moved/over.ts'], symbol);
      }
    });

    /** The identities of an overloaded name: each signature, or the implementation, which is the last of them. */
    const overloads = (name: string, kind: string, knows: BackEndKnows['functionOverloads']): string[] =>
      (knows === 'each' ? [0, 1, 2] : [2]).map((place) => `over.ts ${name} ${kind} ${String(place)}`);

    it('the overloads of a function are told apart by their place among equals', async (t) => {
      const w = await world(t);
      const expected = overloads('pick', 'function', w.subject.knows.functionOverloads);
      assert.deepEqual(idsOf(await w.definitions({ symbol: 'pick' })), expected);
      assert.deepEqual(targetIds(await w.ask({ kind: 'references', target: { symbol: 'pick' } })), expected);
    });

    it('the overloads of a method are told apart by their place among equals', async (t) => {
      const w = await world(t);
      const expected = overloads('Box.put', 'method', w.subject.knows.methodOverloads);
      assert.deepEqual(idsOf(await w.definitions({ symbol: 'put' })), expected);
      assert.deepEqual(targetIds(await w.ask({ kind: 'references', target: { symbol: 'put' } })), expected);
    });

    it('a getter and a setter, and a static and an instance method of one name, are two symbols each', async (t) => {
      const w = await world(t);
      assert.deepEqual(idsOf(await w.definitions({ symbol: 'size' })), ['over.ts Box.size method 0', 'over.ts Box.size method 1']);
      assert.deepEqual(idsOf(await w.definitions({ symbol: 'make' })), ['over.ts Box.make method 0', 'over.ts Box.make method 1']);
    });

    it('a nested function and a method of a class in a namespace have their full names', async (t) => {
      const w = await world(t);
      assert.deepEqual((await w.of('nest.ts')).sort(), [
        'nest.ts ns namespace',
        'nest.ts ns.Deep class',
        'nest.ts ns.Deep.reach method',
        'nest.ts ns.free function',
        'nest.ts outer function',
        'nest.ts outer.inner function',
      ]);
    });

    it('one name in two files is two identities, and the users of one are no users of the other', async (t) => {
      const w = await world(t);
      assert.deepEqual(idsOf(await w.definitions({ symbol: 'load' })), ['a.ts load function', 'g.ts load function']);
      for (const [file, user, caller] of [
        ['a.ts', 'b.ts', 'b.ts run function'],
        ['g.ts', 'k.ts', 'k.ts read function'],
      ] as const) {
        const target = { symbol: 'load', path: file };
        const references = await w.ask({ kind: 'references', target });
        assert.deepEqual(pathsOf(references.results?.items), [user]);
        assert.deepEqual(targetIds(references), [`${file} load function`]);
        assert.deepEqual(idsOf(await w.ask({ kind: 'callers', target })), [caller]);
        assert.deepEqual(pathsOf((await w.ask({ kind: 'impact', target })).files?.items), [user]);
      }
    });

    it('names are compared letter by letter, so two spellings of one letter are two names', async (t) => {
      const w = await world(t);
      const composed = '\u00e9t\u00e9';
      const decomposed = 'e\u0301te\u0301';
      assert.notEqual(composed, decomposed);
      assert.equal(composed, decomposed.normalize('NFC'));
      assert.deepEqual(await w.of('names.ts'), [`names.ts ${composed} constant`, `names.ts ${decomposed} constant`]);
      assert.deepEqual(idsOf(await w.definitions({ symbol: composed })), [`names.ts ${composed} constant`]);
      assert.deepEqual(idsOf(await w.definitions({ symbol: decomposed })), [`names.ts ${decomposed} constant`]);
    });

    it('a default export without a name is identified by its place, which is its file', async (t) => {
      const w = await world(t);
      const placed = async (file: string): Promise<void> => {
        const answer = await w.definitions({ path: file, line: 1 });
        assert.deepEqual(
          answer.targets.map((target) => [target.identity, target.path, target.name]),
          [[null, file, file]],
        );
        assert.deepEqual(idsOf(answer), [], 'no name is made up for it');
      };
      for (const file of ['anon.ts', 'arrow.ts']) {
        await placed(file);
        assert.deepEqual(pathsOf((await w.ask({ kind: 'impact', target: { path: file } })).files?.items), ['defaults.ts']);
      }
      await w.subject.write({ 'anon.ts': '// above\nexport default function () {\n  return 1;\n}\n' });
      await w.subject.reindex();
      await placed('anon.ts');
    });

    it('equal names are listed by path, then line', async (t) => {
      const w = await world(t);
      const answer = await w.definitions({ symbol: 'twice' });
      assert.deepEqual(
        (answer.results?.items ?? []).map((item) => [item.path, item.span.startLine, item.name]),
        [
          ['order/a.ts', 0, 'twice'],
          ['order/z.ts', 0, 'twice'],
          ['order/z.ts', 2, 'Z.twice'],
        ],
      );
    });

    it('after a full re-index of the same files every identity is the same', async (t) => {
      const w = await world(t);
      const before = await w.all();
      assert.ok(before.length > 20, String(before.length));
      assert.equal(new Set(before).size, before.length, 'two symbols have one identity');
      await w.subject.reindex('full');
      assert.deepEqual(await w.all(), before);
    });

    it('a question during a re-index is answered from one state and never from two', async (t) => {
      const w = await world(t);
      const busy = (stem: string, above: string): string =>
        above + Array.from({ length: 40 }, (_, at) => `export function ${stem}${String(at)}(): number {\n  return ${String(at)};\n}\n`).join('');
      /** Name and line of each definition: a list of one state has both of that state. */
      const state = async (): Promise<string> =>
        ((await w.definitions({ path: 'busy.ts' })).results?.items ?? []).map((item) => `${item.name}:${String(item.span.startLine)}`).join(' ');
      await w.subject.write({ 'busy.ts': busy('old', '') });
      await w.subject.reindex();
      const old = await state();

      await w.subject.write({ 'busy.ts': busy('new', '// moved down\n') });
      let done = false;
      const indexing = w.subject.reindex().finally(() => {
        done = true;
      });
      const during: string[] = [];
      while (!done) {
        during.push(await state());
        await new Promise<void>((resolve) => {
          setImmediate(resolve);
        });
      }
      await indexing;
      const fresh = await state();

      assert.notEqual(fresh, old);
      assert.ok(during.length > 0);
      for (const each of during) assert.ok(each === old || each === fresh, `an answer of two states: ${each}`);
    });

    it("every kind of question, touch and status carry Atlas's identity and no id of a back-end", async (t) => {
      const w = await world(t);
      const load = { symbol: 'load', path: 'a.ts' };
      const asked: Record<(typeof QUESTION_KINDS)[number], TargetRef> = {
        definitions: { symbol: 'load' },
        references: load,
        callers: load,
        callees: { symbol: 'run' },
        hierarchy: { symbol: 'Shelf' },
        imports: { path: 'b.ts' },
        impact: load,
        routes: load,
        cycles: load,
        dead_code: load,
      };
      assert.ok(w.subject.backEnd.answer !== undefined, 'a back-end of the Code Map answers each kind');
      for (const kind of QUESTION_KINDS) {
        const answer = await w.ask({ kind, target: asked[kind] });
        if (kind === 'routes' || kind === 'cycles' || kind === 'dead_code') {
          assert.deepEqual(
            answer.gaps.map((gap) => gap.code),
            ['not_routed'],
          );
          continue;
        }
        // An empty answer would pass every check.
        assert.ok((answer.results ?? answer.files)?.items.length, `${kind} gave no item`);
        assert.equal((answer.results ?? answer.files)?.back_end, w.subject.backEnd.id, kind);
      }
      // A page and its cursor, which holds the key of the last item.
      const first = await w.ask({ kind: 'definitions', target: { symbol: 'load' }, limit: 1 });
      assert.ok(first.more !== undefined);
      await w.ask({ kind: 'definitions', target: { symbol: 'load' }, limit: 1, cursor: first.more });

      const answer = await w.touch([load, { path: 'anon.ts' }, { path: 'over.ts' }], { pending: { read: ['b.ts'], notRead: ['package.json'] } });
      for (const section of ['users', 'subsystems', 'sdk'] as const) assert.ok(answer[section].items.length > 0, section);
      assert.ok(answer.complete !== undefined);
      assert.deepEqual(answer.pending, ['b.ts']);

      const status = await w.status();
      assert.ok(status.back_ends.some((each) => each.id === w.subject.backEnd.id));
    });
  });
}
