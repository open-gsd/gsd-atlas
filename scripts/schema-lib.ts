/**
 * Logic behind `scripts/schema-build.ts`, kept importable so tests can run the schema
 * build and drift check in-process (src/ must not spawn child processes, FND-06).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { guideJsonSchema, verdictJsonSchema } from '../src/guide/index.ts';
import { manifestJsonSchema } from '../src/lang/manifest.ts';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

interface GeneratedSchema {
  /** Path relative to the repository root. */
  readonly file: string;
  readonly generate: () => Record<string, unknown>;
  /** The Zod source, named when the file has drifted. */
  readonly source: string;
}

const manifest: GeneratedSchema = {
  file: path.join('schemas', 'atlas-lang.schema.json'),
  generate: manifestJsonSchema,
  source: 'src/lang/manifest.ts',
};

/** Every published schema. */
export const SCHEMAS: readonly GeneratedSchema[] = [
  manifest,
  { file: path.join('schemas', 'gsd-atlas-verdict.schema.json'), generate: verdictJsonSchema, source: 'src/guide/verdict.ts' },
  { file: path.join('schemas', 'gsd-atlas-guide.schema.json'), generate: guideJsonSchema, source: 'src/guide/schema.ts' },
];

export interface SchemaBuildResult {
  status: 0 | 1;
  stdout: string;
  stderr: string;
}

const render = (schema: GeneratedSchema): string => `${JSON.stringify(schema.generate(), null, 2)}\n`;

/** The problem with `target`, or null when it matches its source. */
function drift(target: string, schema: GeneratedSchema): string | null {
  let current: string;
  try {
    // Normalise CRLF so a Windows checkout with core.autocrlf does not read as drift.
    current = readFileSync(target, 'utf8').replace(/\r\n/g, '\n');
  } catch {
    return `${target} is missing. Run: npm run schema:build\n`;
  }
  return current === render(schema) ? null : `${target} is out of date with ${schema.source}. Run: npm run schema:build\n`;
}

/**
 * Run the schema build (or `--check`) for the given CLI arguments and report the outcome. With no file argument every
 * published schema is built or checked. A file argument means the language-module manifest alone, written to that file.
 * `options.root` lets a test check a copy of the schemas instead of the committed ones.
 */
export function runSchemaBuild(args: string[], options: { root?: string } = {}): SchemaBuildResult {
  const check = args.includes('--check');
  const positional = args.find((a) => !a.startsWith('--'));
  const base = options.root ?? root;
  const targets =
    positional === undefined
      ? SCHEMAS.map((schema) => ({ schema, target: path.resolve(base, schema.file) }))
      : [{ schema: manifest, target: path.resolve(base, positional) }];

  let stdout = '';
  let stderr = '';
  for (const { schema, target } of targets) {
    if (check) {
      const problem = drift(target, schema);
      if (problem === null) stdout += `${path.relative(base, target)} is current.\n`;
      else stderr += problem;
    } else {
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, render(schema), 'utf8');
      stdout += `wrote ${path.relative(base, target)}\n`;
    }
  }
  return { status: stderr === '' ? 0 : 1, stdout, stderr };
}
