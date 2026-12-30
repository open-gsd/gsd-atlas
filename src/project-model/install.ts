import { diagnostic } from '../facts/index.ts';
import type { Diagnostic } from '../facts/index.ts';
import { dirOf } from './globs.ts';
import { PROJECT_MODEL_CODES } from './types.ts';
import type { CompilerChoice, ProjectFs, TypeScriptInstall, TypeScriptInstallCase } from './types.ts';

/** The compiler the host ships (D-13); used whenever the project has no compiler of its own that the worker can load. */
export const BUNDLED_VERSION = '6.0.3';

/** At most this many `exports` keys are kept; the layout decision needs two. */
const MAX_EXPORT_KEYS = 200;
/** A plain semantic version. Anything else in `version` is not trusted: it ends up in a cache key. */
export const SEMVER = /^(\d{1,6})\.(\d{1,6})\.\d{1,6}(?:-[0-9A-Za-z.-]{1,64})?(?:\+[0-9A-Za-z.-]{1,64})?$/;

/** The install cases whose own compiler the worker loads: a 6.x, and a 7 that publishes the synchronous interface (D-28). */
export const PROJECT_COMPILER_CASES = ['project-6', 'project-7-sync'] as const satisfies readonly TypeScriptInstallCase[];

type ProjectCompilerCase = (typeof PROJECT_COMPILER_CASES)[number];

const isProjectCompilerCase = (value: TypeScriptInstallCase): value is ProjectCompilerCase => (PROJECT_COMPILER_CASES as readonly TypeScriptInstallCase[]).includes(value);

const FALLBACK_REASONS: Readonly<Record<Exclude<TypeScriptInstallCase, ProjectCompilerCase>, string>> = {
  none: 'no project compiler',
  'project-7-unstable': 'project compiler is 7.x with the unstable layout',
  'project-7-unknown-layout': 'project compiler is 7.x with an unknown layout',
  // Never chosen from a package.json: only the compiler process can find that a program does not start.
  'project-7-no-program': 'project compiler is 7.x and its program does not start',
  'project-other': 'project compiler is not 6.x',
};

/**
 * True for a TypeScript that publishes the interface the precise tier uses for 7: major 7, from 7.1 on (a pre-release of
 * 7.1 counts), with the package export `./sync`. The rule is written here only; the compiler worker asks it too.
 */
export function publishesSync7(pkg: { readonly version: string; readonly exportKeys: readonly string[] }): boolean {
  const match = SEMVER.exec(pkg.version);
  return match !== null && match[1] === '7' && Number(match[2]) >= 1 && pkg.exportKeys.includes('./sync');
}

const none = (diagnostics: readonly Diagnostic[] = []): TypeScriptInstall => ({ case: 'none', exportKeys: [], diagnostics });

/** Which case a parsed `package.json` falls in. The published interface is asked first; only then the older layouts. */
function classify(version: string, major: number, exportKeys: readonly string[]): TypeScriptInstallCase {
  if (major === 6) return 'project-6';
  if (major === 7) {
    if (publishesSync7({ version, exportKeys })) return 'project-7-sync';
    // A `./sync` that did not count is a 7.0's: that release has no published interface, whatever it exports.
    if (exportKeys.includes('./unstable/sync') || exportKeys.includes('./sync')) return 'project-7-unstable';
    return 'project-7-unknown-layout';
  }
  return 'project-other';
}

/**
 * Finds the project's TypeScript by reading `node_modules/typescript/package.json` in `ownerDir` and each directory
 * above it, nearest first, through the confined reader only (TSM-02, D-12, D-14). The package is data here: it is
 * never imported, required or run, so a hostile repository cannot execute anything through it.
 *
 * 6.x gives `project-6`. A 7 that {@link publishesSync7} gives `project-7-sync`; any other 7 gives
 * `project-7-unstable` when `exports` has `./unstable/sync` or `./sync`, else `project-7-unknown-layout`. Another major
 * gives `project-other`.
 * No package gives `none`; so does a package.json that cannot be used (a `typescript_package_invalid`
 * diagnostic) and one reached through a link that leaves the repository (`compiler_outside_repo`).
 */
export async function detectTypeScriptInstall(fs: ProjectFs, ownerDir: string): Promise<TypeScriptInstall> {
  for (let dir = ownerDir.replace(/^\/+|\/+$/g, ''); ; dir = dirOf(dir)) {
    const packageDir = dir === '' ? 'node_modules/typescript' : `${dir}/node_modules/typescript`;
    const packageJson = `${packageDir}/package.json`;
    const read = await fs.readText(packageJson);
    if (read.kind === 'escape') {
      return none([diagnostic(PROJECT_MODEL_CODES.compilerOutsideRepo, 'warning', 'the project TypeScript is reached through a link that leaves the repository and is not used', packageJson)]);
    }
    if (read.kind === 'not_file' || read.kind === 'too_large') {
      return none([diagnostic(PROJECT_MODEL_CODES.typescriptPackageInvalid, 'warning', `the project TypeScript package.json could not be read (${read.kind}) and is not used`, packageJson)]);
    }
    if (read.kind === 'ok') {
      const invalid = (): TypeScriptInstall =>
        none([diagnostic(PROJECT_MODEL_CODES.typescriptPackageInvalid, 'warning', 'the project TypeScript package.json is not usable (no valid version) and is not used', packageJson)]);
      let parsed: unknown;
      try {
        parsed = JSON.parse(read.text.charCodeAt(0) === 0xfeff ? read.text.slice(1) : read.text);
      } catch {
        return invalid();
      }
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return invalid();
      const record = parsed as Record<string, unknown>;
      const version = record['version'];
      const match = typeof version === 'string' ? SEMVER.exec(version) : null;
      if (typeof version !== 'string' || match === null) return invalid();
      const exportsField = record['exports'];
      const exportKeys =
        typeof exportsField === 'object' && exportsField !== null && !Array.isArray(exportsField)
          ? Object.keys(exportsField).filter((k) => k.startsWith('.')).sort().slice(0, MAX_EXPORT_KEYS)
          : [];
      return { case: classify(version, Number(match[1]), exportKeys), version, dir: packageDir, exportKeys, diagnostics: [] };
    }
    if (dir === '') return none();
  }
}

/**
 * The compiler a precise resolver should load: the project's own copy for the cases of {@link PROJECT_COMPILER_CASES}
 * (D-13, D-28), the bundled {@link BUNDLED_VERSION} for every other case (D-12), with a fixed `reason` naming the case.
 */
export function selectCompiler(install: TypeScriptInstall): CompilerChoice {
  if (isProjectCompilerCase(install.case) && install.version !== undefined && install.dir !== undefined) {
    return { source: 'project', version: install.version, dir: install.dir, case: install.case };
  }
  // A project case without a version and a folder is a package that cannot be loaded at all.
  const kind = isProjectCompilerCase(install.case) ? 'none' : install.case;
  return { source: 'bundled', version: BUNDLED_VERSION, reason: FALLBACK_REASONS[kind], case: kind };
}

/**
 * The `compiler_fallback` diagnostic for a choice that is not the project's own compiler, or undefined for one that
 * is. The message names the case and the fixed reason only; nothing the repository wrote (no version string, no path)
 * is copied into it.
 */
export function compilerFallbackDiagnostic(choice: CompilerChoice): Diagnostic | undefined {
  if (choice.source === 'project' || choice.reason === undefined) return undefined;
  return diagnostic(
    PROJECT_MODEL_CODES.compilerFallback,
    'warning',
    `the bundled TypeScript ${BUNDLED_VERSION} is used instead of the project compiler (case ${choice.case}: ${choice.reason})`,
  );
}
