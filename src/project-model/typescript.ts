import type { Diagnostic } from '../facts/index.ts';
import { buildContext } from './context.ts';
import { createFileSetMatcher, dirOf, hasHigherPriorityExtension } from './globs.ts';
import type { FileSetMatcher } from './globs.ts';
import { compilerFallbackDiagnostic, detectTypeScriptInstall, selectCompiler } from './install.ts';
import type { CompilerChoice, TypeScriptInstall } from './types.ts';
import { chooseOwner } from './owners.ts';
import { buildEmitMap } from './emit.ts';
import { createReadContext, discoverConfigs, effectiveConfig } from './tsconfig.ts';
import type { ConfigInfo, DescribeInput, EmitMap, ProjectDescription, ProjectFs, ProjectModel } from './types.ts';

/** The ids of the built-in ProjectModels a manifest may name through `project.model` (ADR 5). */
export const PROJECT_MODEL_IDS: readonly string[] = ['typescript'];

export interface TypeScriptProjectModelOptions {
  /** Whether file names compare case-sensitively. Default true, as on Linux; set it from the file system on macOS and Windows. */
  readonly caseSensitive?: boolean;
}

const compareCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Overlay paths that are usable as repo-relative POSIX paths, each once. */
function cleanOverlay(paths: readonly string[]): string[] {
  const out = new Set<string>();
  for (const p of paths) {
    if (p === '' || p.startsWith('/') || p.includes('\\') || p.split('/').some((s) => s === '' || s === '.' || s === '..')) continue;
    out.add(p);
  }
  return [...out].sort(compareCodeUnits);
}

/** Dedupes diagnostics that several chains reported for the same cause, keeping the first order. */
function uniqueDiagnostics(all: readonly Diagnostic[]): Diagnostic[] {
  const seen = new Set<string>();
  const out: Diagnostic[] = [];
  for (const d of all) {
    const key = `${d.code}\u0000${d.subject ?? ''}\u0000${d.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(d);
  }
  return out;
}

/** A project's own TypeScript 7.1 or later, which answers through another interface than every other compiler. */
const isOwnSeven = (choice: CompilerChoice): boolean => choice.source === 'project' && choice.case === 'project-7-sync';

/**
 * The configs that need another compiler than `primary`, the project's (D-28). Each config's own TypeScript is the one
 * nearest its folder; it is used where it or the project's is a 7.1, because neither can answer for the other's package.
 * Every other difference keeps the one compiler of the project.
 */
async function otherCompilers(fs: ProjectFs, configPaths: readonly string[], primary: CompilerChoice): Promise<Map<string, CompilerChoice>> {
  const byDir = new Map<string, TypeScriptInstall>();
  const others = new Map<string, CompilerChoice>();
  for (const configPath of configPaths) {
    const dir = dirOf(configPath);
    let install = byDir.get(dir);
    if (install === undefined) {
      install = await detectTypeScriptInstall(fs, dir);
      byDir.set(dir, install);
    }
    const own = selectCompiler(install);
    const same = own.version === primary.version && own.source === primary.source;
    if (!same && (isOwnSeven(own) || isOwnSeven(primary))) others.set(configPath, own);
  }
  return others;
}

/**
 * The compiler-free ProjectModel for TypeScript (TSM-07). It reads tsconfig and jsconfig files through the
 * injected, confined reader and never loads the TypeScript package, so it works with no compiler installed and
 * a hostile repository cannot make it run any of its code.
 */
export function createTypeScriptProjectModel(defaultFs?: ProjectFs, options: TypeScriptProjectModelOptions = {}): ProjectModel {
  const caseSensitive = options.caseSensitive ?? true;
  return {
    id: 'typescript',
    async describe(input: DescribeInput): Promise<ProjectDescription> {
      const fs = input.fs ?? defaultFs;
      if (fs === undefined) throw new TypeError('describe needs a ProjectFs: pass one to describe() or to createTypeScriptProjectModel()');
      const overlay = cleanOverlay(input.overlayPaths);
      const overlaySet = new Set(overlay);
      const ctx = createReadContext(fs);

      const nodes = await discoverConfigs(ctx, overlay, input.extraConfigs);
      const effective = nodes.map((node) => effectiveConfig(ctx, node));
      const configs: ConfigInfo[] = effective.map((e) => e.info);

      const matchers = new Map<string, { readonly info: ConfigInfo; readonly matcher: FileSetMatcher; readonly memo: Map<string, boolean> }>();
      for (const info of configs) {
        const matcher = createFileSetMatcher({
          configDir: dirOf(info.path),
          files: info.files,
          include: info.include,
          exclude: info.exclude,
          allowJs: info.allowJs,
          caseSensitive,
        });
        matchers.set(info.path, { info, matcher, memo: new Map() });
      }

      const matches = (configPath: string, p: string): boolean => {
        const entry = matchers.get(configPath);
        if (entry === undefined) return false;
        const known = entry.memo.get(p);
        if (known !== undefined) return known;
        const { matcher, info } = entry;
        let result = matcher.isLiteral(p);
        if (!result && matcher.isWildcardCandidate(p)) {
          // A literal sibling is a member whether or not it exists; a wildcard sibling must be in the overlay.
          result = !hasHigherPriorityExtension(p, info.allowJs, (sibling) => matcher.isLiteral(sibling) || (overlaySet.has(sibling) && matcher.isWildcardCandidate(sibling)));
        }
        entry.memo.set(p, result);
        return result;
      };

      const owners = new Map<string, string | undefined>();
      const ownerOf = (p: string): string | undefined => {
        if (owners.has(p)) return owners.get(p);
        const owner = chooseOwner(p, configs.filter((c) => matches(c.path, p)).map((c) => c.path));
        owners.set(p, owner);
        return owner;
      };

      // The compiler decision reads the package.json nearest the first owner config (the lexically first config that
      // owns some overlay file), or the root when nothing is owned. Only data is read; nothing is loaded.
      const configPaths = configs.map((c) => c.path);
      const firstOwner = configPaths.find((candidate) => overlay.some((p) => matches(candidate, p) && ownerOf(p) === candidate));
      const install = await detectTypeScriptInstall(fs, firstOwner === undefined ? '' : dirOf(firstOwner));
      const compiler = selectCompiler(install);
      const others = await otherCompilers(fs, configPaths, compiler);
      const fallbacks = [compiler, ...others.values()].map((choice) => compilerFallbackDiagnostic(choice)).filter((note) => note !== undefined);

      const configFiles = new Map<string, string>();
      for (const e of effective) for (const [file, hash] of e.hashes) configFiles.set(file, hash);
      let emit: EmitMap | undefined;
      return {
        context: buildContext(compiler, effective.map((e) => e.hashes), others),
        configs,
        matches,
        ownerOf,
        compiler,
        compilerOf: (configPath) => others.get(configPath) ?? compiler,
        diagnostics: uniqueDiagnostics([...ctx.diagnostics, ...install.diagnostics, ...fallbacks]),
        // Computed on first use: the file-set differential never asks, and building it walks every source once.
        get emit(): EmitMap {
          emit ??= buildEmitMap(configs, overlay, matches);
          return emit;
        },
        configFiles,
        configProbe: ctx.probe ?? { candidates: [], present: [] },
      };
    },
  };
}
