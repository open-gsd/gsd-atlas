/**
 * Which SDK APIs a file's text uses, as far as the text alone proves it (D-01). Only named imports are read so far.
 *
 * The grammars are those of the language modules the caller names, which are Atlas's own built-in ones: a repository or
 * an npm module must not decide a block. They are loaded with a query of this file's own in the `imports` slot, and the
 * engine checks each grammar's recorded hash. Nothing is started, and only the text given is parsed.
 */
import path from 'node:path';

import type { Span } from '../../facts/index.ts';
import { GRAMMAR_LIMITS, stripBom } from '../../grammar-engine/index.ts';
import type { Capture, GrammarEngine, GrammarRunResult, LoadedGrammar } from '../../grammar-engine/index.ts';
import { readManifest, readModuleInputs } from '../../lang/index.ts';

/** One match per imported name. The JavaScript and TypeScript grammars both take it. */
const NAMED_IMPORTS = `
(import_statement
  (import_clause
    (named_imports
      (import_specifier name: (_) @use.name) @use.specifier) @use.clause)
  source: (string) @use.source) @use.statement
`;

/** A declaration file holds types only, so nothing in it is a use. */
const DECLARATION_FILE = /\.d\.[cm]?ts$/i;

export interface ApiUse {
  readonly key: string;
  readonly form: 'named_import';
  readonly span: Span;
}

/** Why a text could not be read. Each is a reason the judge may give for an unchecked rule. */
export type UnanalysedReason = 'language_not_supported' | 'parse_failed' | 'file_too_large';

export type Analysis = { readonly uses: readonly ApiUse[] } | { readonly unchecked: UnanalysedReason };

export interface AnalyseInput {
  /** The file's path, for its extension. */
  readonly path: string;
  readonly content: string;
  /** Whether a specifier, as written, names a module of Node. */
  isNodeModule(specifier: string): boolean;
}

export interface UseAnalyser {
  /** Never rejects: what cannot be read is `unchecked`. */
  analyse(input: AnalyseInput): Promise<Analysis>;
  /** Release the grammars this analyser loaded. */
  dispose(): Promise<void>;
}

const unquote = (text: string): string => (/^(['"]).*\1$/s.test(text) ? text.slice(1, -1) : text);

/** The offset in `text` of a line and column, as the captures count them. */
function offsets(text: string): (line: number, column: number) => number {
  const starts = [0];
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) starts.push(at + 1);
  return (line, column) => (starts[line] ?? text.length) + column;
}

const COMMENT = /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;

function usesOf(captures: readonly Capture[], text: string, isNodeModule: AnalyseInput['isNodeModule']): ApiUse[] {
  const matches = new Map<number, Map<string, Capture>>();
  for (const capture of captures) {
    const match = matches.get(capture.match) ?? new Map<string, Capture>();
    matches.set(capture.match, match.set(capture.name, capture));
  }
  const offset = offsets(text);
  const uses: ApiUse[] = [];
  for (const match of matches.values()) {
    const [statement, clause, specifier, name, source] = ['statement', 'clause', 'specifier', 'name', 'source'].map((part) => match.get(`use.${part}`));
    if (!statement || !clause || !specifier || !name || !source) continue;
    const from = unquote(source.text);
    if (from === '' || !isNodeModule(from)) continue;
    // `import type { a }`: nothing but the word stands between `import` and the braces.
    const head = text.slice(offset(statement.span.startLine, statement.span.startColumn), offset(clause.span.startLine, clause.span.startColumn));
    if (/^import\s+type\s*$/.test(head.replace(COMMENT, ' '))) continue;
    // `{ type a }`: the specifier starts before its name only when a modifier stands there.
    if (specifier.span.startLine !== name.span.startLine || specifier.span.startColumn !== name.span.startColumn) continue;
    uses.push({ key: `node:${from.replace(/^node:/, '')}#${unquote(name.text)}`, form: 'named_import', span: specifier.span });
  }
  return uses;
}

export function createUseAnalyser(options: { readonly engine: GrammarEngine; readonly moduleDirs: readonly string[] }): UseAnalyser {
  let claimed: ReadonlyMap<string, string> | undefined;
  /** Which module folder reads files of each extension. */
  function extensions(): ReadonlyMap<string, string> {
    if (claimed !== undefined) return claimed;
    const found = new Map<string, string>();
    for (const dir of options.moduleDirs) {
      const read = readManifest(dir);
      if (read.ok) for (const extension of read.manifest.extensions) found.set(extension.toLowerCase(), dir);
    }
    claimed = found;
    return found;
  }

  const loads = new Map<string, Promise<LoadedGrammar>>();
  async function load(dir: string): Promise<LoadedGrammar> {
    const read = readModuleInputs(dir);
    if (!read.ok) throw new Error('module_unreadable');
    return options.engine.load({ ...read.input, queries: { imports: NAMED_IMPORTS } });
  }
  function loaded(dir: string): Promise<LoadedGrammar> {
    let loading = loads.get(dir);
    if (loading === undefined) {
      loading = load(dir);
      loads.set(dir, loading);
      // A failed load is tried again by the next file.
      loading.catch(() => loads.delete(dir));
    }
    return loading;
  }

  return {
    async analyse({ path: file, content, isNodeModule }) {
      const dir = extensions().get(path.posix.extname(file).toLowerCase());
      if (dir === undefined) return { unchecked: 'language_not_supported' };
      if (Buffer.byteLength(content) > GRAMMAR_LIMITS.sourceBytes) return { unchecked: 'file_too_large' };
      if (DECLARATION_FILE.test(file)) return { uses: [] };
      let run: GrammarRunResult;
      try {
        run = await (await loaded(dir)).run(content);
      } catch {
        return { unchecked: 'parse_failed' };
      }
      // What the parser had to guess at proves nothing.
      if (run.errorBytes > 0 || run.missingNodes > 0) return { unchecked: 'parse_failed' };
      return { uses: usesOf(run.captures, stripBom(content).text, isNodeModule) };
    },

    async dispose() {
      const pending = [...loads.values()];
      loads.clear();
      for (const loading of pending) {
        try {
          await (await loading).dispose();
        } catch {
          // A grammar that never loaded has nothing to release.
        }
      }
    },
  };
}
