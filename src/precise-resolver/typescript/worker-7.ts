/**
 * The TypeScript 7 side of the compiler process (plan 06-23, D-28). `worker.ts` loads this file by dynamic import, only
 * for a project whose own `typescript` package publishes the synchronous interface (`publishesSync7`), and only in the
 * worker: the host process never executes compiler code (TSM-05). This file holds no compiler until
 * `createSevenBackend` loads the project's.
 *
 * The compiler is the project's own: `typescript/sync`, `typescript/ast` and `typescript/ast/is` are resolved from the
 * package's own package.json. The interface starts the native program as a child of this process. It is given the
 * worktree as its working folder and nothing else: no program path, and `runExternalCode` stays unset, so no content
 * mapper of the repository runs (T-06-51). The program is used only when the package that holds it is inside the
 * repository (T-06-50); `typescript` itself would search the folders above it as well.
 *
 * The program ends with this process (plan 06-25): the worker loop calls `close` when its standard input ends, before it
 * leaves, and the program of a killed worker ends because its own input closes. Its memory is not this process's, so the
 * worker's watch does not see it; the host reads it (native-memory.ts).
 *
 * Finding, the byte-order mark and non-ASCII text (7.1.2): a source file's `text` has no byte-order mark, so a position
 * needs no shift for it. Positions (`pos`, `end`, `getStart`) count UTF-16 code units, as JavaScript strings do, with
 * characters outside ASCII, surrogate pairs, U+2028 and CRLF line ends, so positions.ts reads the text as it is. The
 * shift is still computed from the text, so a release that keeps the mark is converted correctly too.
 *
 * Each config is held as its own snapshot. An `update` only notes the paths for the programs they belong to; the next
 * question of such a program makes its next snapshot from the one held, with those paths, and disposes the old one once
 * the new one is in use (T-06-54). A config that changed is closed, and opened again at its next question.
 *
 * The interface reports no count of the files the native program reads, so `reads` is counted here: the files a program
 * gained, and those it holds that it was told to read again.
 */
import { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type * as Ast from 'typescript-7/ast';
import type * as AstIs from 'typescript-7/ast/is';
import type * as Sync from 'typescript-7/sync';
import { lineStarts, offsetOf, positionOf, stripBom } from './positions.ts';
import type { Site, Target } from './protocol.ts';
import { collectRelationsSeven } from './relations-7.ts';
import type { BackendFailure, CompilerBackend } from './worker.ts';

/** Declarations one site may report: the same cap as the TypeScript 6 side. */
const MAX_TARGETS = 64;

interface FileInfo {
  readonly body: string;
  /** How many characters the compiler's text has before the text positions refer to. */
  readonly shift: number;
  readonly starts: readonly number[];
}

/** What an `update` told a held program, as absolute file names, applied at its next question. */
interface Dirty {
  readonly changed: Set<string>;
  /** Paths that may be new files to this program. */
  readonly created: Set<string>;
  readonly deleted: Set<string>;
}

/** One config the native program holds open, in a snapshot of its own. */
interface Held {
  snapshot: Sync.Snapshot;
  project: Sync.Project;
  dirty: Dirty | undefined;
}

/** A running native program and the projects opened in it. */
interface Open {
  readonly api: Sync.API;
  readonly projects: Map<string, Held>;
}

interface Interface {
  readonly sync: typeof Sync;
  readonly ast: typeof Ast;
  readonly is: typeof AstIs;
}

const toPosix = (value: string): string => value.split(path.sep).join('/');

const within = (file: string, root: string): boolean => file === root || file.startsWith(`${root}${path.sep}`);

/**
 * True when the native program `typescript` would start for the package in `dir` is inside `root` (a real path). It looks
 * in `node_modules` of the package's real folder and of each folder above it, nearest first, as the package itself does.
 */
function programInside(dir: string, root: string): boolean {
  const manifest = ['node_modules', '@typescript', `typescript-${process.platform}-${process.arch}`, 'package.json'];
  for (let at = realpathSync(dir); within(at, root); at = path.dirname(at)) {
    if (path.basename(at) === 'node_modules') continue;
    const found = path.join(at, ...manifest);
    if (existsSync(found)) return within(realpathSync(found), root);
  }
  return false;
}

function loadInterface(dir: string): Interface {
  const load = createRequire(path.join(dir, 'package.json'));
  const from = <T>(subpath: string): T => load(load.resolve(subpath)) as T;
  return { sync: from<typeof Sync>('typescript/sync'), ast: from<typeof Ast>('typescript/ast'), is: from<typeof AstIs>('typescript/ast/is') };
}

/**
 * The backend over the project's TypeScript 7 in `dir`, for the worktree `root`; undefined when its interface cannot be
 * loaded, its native program is not inside the repository, or the program does not start.
 */
export function createSevenBackend(dir: string, root: string): CompilerBackend | undefined {
  const rootPosix = toPosix(root);

  const start = ({ sync }: Interface): Open => {
    const api = new sync.API({ cwd: root });
    try {
      // The program starts with the first request, so one is made here: a program that cannot start says so now.
      api.createSnapshot().dispose();
    } catch (error) {
      end(api);
      throw error;
    }
    return { api, projects: new Map() };
  };

  const end = (api: Sync.API): void => {
    try {
      api.close();
    } catch {
      // The program has ended already; there is nothing left to close.
    }
  };

  let loaded: Interface;
  let current: Open | undefined;
  try {
    if (!programInside(dir, realpathSync(root))) return undefined;
    loaded = loadInterface(dir);
    current = start(loaded);
  } catch {
    return undefined;
  }
  const { sync, ast, is } = loaded;

  /** A file that did not change stays the same object from one snapshot to the next, so its line table is kept with it. */
  const infos = new WeakMap<Ast.SourceFile, FileInfo>();
  let readsSinceReport = 0;

  const shut = (): void => {
    if (current !== undefined) end(current.api);
    current = undefined;
  };

  /** Makes the next snapshot of `held` from what it was told; undefined when the program has no project for `file` any more. */
  const refresh = (held: Held, { changed, created, deleted }: Dirty, file: string): Held | undefined => {
    const known = new Set<string>(held.project.program.getSourceFileNames());
    const previous = held.snapshot;
    const next = previous.update({ fileNotifications: { changed: [...changed], created: [...created], deleted: [...deleted] }, ensurePrograms: true });
    const project = next.getConfiguredProject(file);
    held.dirty = undefined;
    if (project !== undefined) {
      held.snapshot = next;
      held.project = project;
      readsSinceReport += project.program.getSourceFileNames().filter((name) => !known.has(name) || changed.has(name)).length;
    } else {
      next.dispose();
    }
    // The interface gives the old snapshot back when nothing of it changed.
    if (next !== previous) previous.dispose();
    return project === undefined ? undefined : held;
  };

  /** The held project of `config` as the files are now; undefined when the program has no project for it. */
  const projectOf = (open: Open, config: string): Held | undefined => {
    const file = `${rootPosix}/${config}`;
    let held = open.projects.get(config);
    if (held !== undefined) {
      if (held.dirty !== undefined) held = refresh(held, held.dirty, file);
      if (held === undefined) open.projects.delete(config);
      return held;
    }
    const snapshot = open.api.createSnapshot({ openProjects: [file] });
    const project = snapshot.getConfiguredProject(file);
    if (project === undefined) {
      snapshot.dispose();
      return undefined;
    }
    held = { snapshot, project, dirty: undefined };
    open.projects.set(config, held);
    readsSinceReport += project.program.getSourceFileNames().length;
    return held;
  };

  /**
   * Notes `changed` and `removed` for the held programs. A program that holds a changed path reads it again. A path that is
   * new (`added`), or that no program holds, may be a new file to each of the others, which may now include or import it.
   * A new path is told also when some program holds it: that one may have been opened after the file was written. An edit of
   * a file that was there before concerns only the programs that hold it. Nothing is read or rebuilt here.
   */
  const note = (open: Open, changed: readonly string[], removed: readonly string[], added: ReadonlySet<string>): void => {
    for (const [config, held] of [...open.projects]) {
      // A changed config may mean other options or other files: that project is opened again when it is next asked.
      if (changed.includes(config) || removed.includes(config)) {
        held.snapshot.dispose();
        open.projects.delete(config);
      }
    }
    const all = [...open.projects.values()];
    const holds = (held: Held, file: string): boolean => held.project.program.getSourceFileMetadata(file) !== undefined;
    const dirtyOf = (held: Held): Dirty => (held.dirty ??= { changed: new Set<string>(), created: new Set<string>(), deleted: new Set<string>() });
    for (const rel of changed) {
      const file = `${rootPosix}/${rel}`;
      const holders = new Set(all.filter((held) => holds(held, file)));
      for (const held of holders.size === 0 || added.has(rel) ? all : holders) {
        const dirty = dirtyOf(held);
        dirty.deleted.delete(file);
        (holders.has(held) ? dirty.changed : dirty.created).add(file);
      }
    }
    for (const rel of removed) {
      const file = `${rootPosix}/${rel}`;
      for (const held of all) {
        // Noted before and gone again before any question: there is nothing to read.
        held.dirty?.changed.delete(file);
        held.dirty?.created.delete(file);
        if (holds(held, file)) dirtyOf(held).deleted.add(file);
      }
    }
  };

  const infoOf = (file: Ast.SourceFile): FileInfo => {
    let info = infos.get(file);
    if (info === undefined) {
      const body = stripBom(file.text);
      info = { body, shift: file.text.length - body.length, starts: lineStarts(body) };
      infos.set(file, info);
    }
    return info;
  };

  /** The identifier that starts exactly at `at`, found by walking children. */
  const identifierAt = (file: Ast.SourceFile, at: number): Ast.Identifier | Ast.PrivateIdentifier | undefined => {
    let node: Ast.Node = file;
    for (;;) {
      const next: Ast.Node | undefined = node.forEachChild((child) => (child.pos <= at && at < child.end ? child : undefined));
      if (next === undefined) break;
      node = next;
    }
    if ((is.isIdentifier(node) || is.isPrivateIdentifier(node)) && node.getStart(file) === at) return node;
    return undefined;
  };

  /** The repository-relative POSIX path of a declaration's file, or undefined for a library, a dependency or outside the worktree. */
  const repoPathOf = (held: Held, file: Ast.SourceFile): string | undefined => {
    const { program } = held.project;
    if (program.isSourceFileDefaultLibrary(file) || program.isSourceFileFromExternalLibrary(file)) return undefined;
    const name = toPosix(file.fileName);
    if (name.split('/').includes('node_modules') || !name.startsWith(`${rootPosix}/`)) return undefined;
    return name.slice(rootPosix.length + 1) || undefined;
  };

  const symbolOf = (held: Held, node: Ast.Identifier | Ast.PrivateIdentifier): Sync.Symbol | undefined => {
    const { checker } = held.project;
    let symbol =
      is.isIdentifier(node) && is.isShorthandPropertyAssignment(node.parent) && node.parent.name === node
        ? checker.getShorthandAssignmentValueSymbol(node.parent)
        : checker.getSymbolAtLocation(node);
    if (symbol !== undefined && (symbol.flags & sync.SymbolFlags.Alias) !== 0) {
      try {
        symbol = checker.getAliasedSymbol(symbol);
      } catch {
        return undefined;
      }
    }
    return symbol;
  };

  const targetOf = (held: Held, declaration: Ast.Node): Target | undefined => {
    const nameNode = ast.getNameOfDeclaration(declaration as Ast.Declaration);
    if (nameNode === undefined || !(is.isIdentifier(nameNode) || is.isPrivateIdentifier(nameNode))) return undefined;
    const file = declaration.getSourceFile();
    const repoPath = repoPathOf(held, file);
    if (repoPath === undefined) return undefined;
    const info = infoOf(file);
    const startAt = nameNode.getStart(file) - info.shift;
    if (startAt < 0) return undefined;
    const { row, col } = positionOf(info.starts, startAt);
    // The node's own extent, documentation comments excluded: identity.ts uses it to tell the grammar symbol that is this
    // declaration from one that only holds the name token.
    const from = positionOf(info.starts, Math.max(0, declaration.getStart(file) - info.shift));
    const to = positionOf(info.starts, Math.max(0, declaration.getEnd() - info.shift));
    return {
      path: repoPath,
      row,
      col,
      name: nameNode.text,
      kind: ast.SyntaxKind[declaration.kind] ?? 'Unknown',
      startRow: from.row,
      startCol: from.col,
      endRow: to.row,
      endCol: to.col,
    };
  };

  const targetsOf = (held: Held, symbol: Sync.Symbol): Target[] => {
    const out = new Map<string, Target>();
    for (const handle of symbol.declarations ?? []) {
      const declaration = handle.resolve(held.project);
      const target = declaration === undefined ? undefined : targetOf(held, declaration);
      if (target === undefined) continue;
      out.set(`${target.path}\u0000${String(target.row)}\u0000${String(target.col)}`, target);
      if (out.size >= MAX_TARGETS) break;
    }
    return [...out.values()];
  };

  const resolveSite = (held: Held, site: Site): Target[] => {
    const file = held.project.program.getSourceFile(`${rootPosix}/${site.path}`);
    if (file === undefined) return [];
    const info = infoOf(file);
    const offset = offsetOf(info.starts, site.row, site.col);
    if (offset === undefined || info.body.slice(offset, offset + site.name.length) !== site.name) return [];
    const node = identifierAt(file, offset + info.shift);
    if (node === undefined || node.text !== site.name) return [];
    const symbol = symbolOf(held, node);
    return symbol === undefined ? [] : targetsOf(held, symbol);
  };

  /** What `work` makes of the held project of `config`, or why the config cannot be answered for. */
  const ask = <T>(config: string, work: (held: Held) => T): T | BackendFailure => {
    try {
      const held = projectOf((current ??= start(loaded)), config);
      return held === undefined ? { code: 'config_unreadable', message: 'the config could not be read' } : work(held);
    } catch (error) {
      // The program may have ended: the next question starts a new one.
      shut();
      throw error;
    }
  };

  return {
    resolve: (config, sites, answer) =>
      ask(config, (held) => {
        for (const site of sites) {
          const targets = resolveSite(held, site);
          if (targets.length > 0) answer(site, targets);
        }
        return undefined;
      }),
    relations: (config, files, found) =>
      ask(config, (held) => {
        const sources = files.flatMap((file) => held.project.program.getSourceFile(`${rootPosix}/${file}`) ?? []);
        const relations = collectRelationsSeven(held.project, sources, { ast, is, targetOf: (declaration) => targetOf(held, declaration), maxDeclarations: MAX_TARGETS });
        let answered = 0;
        for (const ofFile of relations) {
          if (ofFile.length > 0) answered += 1;
          for (const relation of ofFile) found(relation);
        }
        return { answered };
      }),
    update(changed, removed, added = []) {
      try {
        if (current !== undefined) note(current, changed, removed, new Set(added));
      } catch {
        // The program may have ended: the next question starts a new one over the files as they are.
        shut();
      }
    },
    status() {
      const reads = readsSinceReport;
      readsSinceReport = 0;
      return { programs: current?.projects.size ?? 0, reads };
    },
    close: shut,
  };
}
