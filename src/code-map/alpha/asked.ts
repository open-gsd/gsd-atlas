/**
 * What a question by kind of the alpha back-end names: the targets of its ref, with the stored definition of each one
 * that is a symbol.
 */
import path from 'node:path';
import type { Reader, SymbolRecord } from '../../fact-store/index.ts';
import { MAX_TARGETS, findTargets } from '../../query/index.ts';
import type { QueryConfig } from '../../query/index.ts';
import type { BackEndQuestion, Resolution, Target, TargetRef } from '../types.ts';
import { definedAt, targetOf } from './reads.ts';
import type { Reads } from './reads.ts';

export interface Answering {
  readonly reader: Reader;
  readonly config: QueryConfig;
  readonly resolve: (worktree: string, ref: TargetRef) => Promise<Resolution>;
}

export interface Asked {
  readonly targets: readonly Target[];
  /** The definitions among the targets. */
  readonly records: readonly SymbolRecord[];
  readonly capped: boolean;
}

export async function asked(answering: Answering, question: BackEndQuestion, reads: Reads): Promise<Asked> {
  const ref = question.target;
  const { reader, config } = answering;
  if ('symbol' in ref) {
    const search = await findTargets(reader, { worktree: question.worktree, config }, { name: ref.symbol, path: ref.path }, MAX_TARGETS);
    reads.add(search);
    const records = search.targets.map((target) => target.record);
    return { targets: records.map(targetOf), records, capped: search.capped };
  }
  const resolved = await answering.resolve(question.worktree, ref);
  reads.add(resolved);
  const file = path.posix.normalize(ref.path);
  const at = ref.line === undefined || resolved.targets[0]?.identity == null ? undefined : await definedAt(reader, file, ref.line, reads);
  return { targets: resolved.targets, records: at === undefined ? [] : [at], capped: false };
}
