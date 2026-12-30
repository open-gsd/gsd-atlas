/**
 * The Code Map (ADR 34, proposed): one place that answers what a change touches, whichever graph back-end knows it.
 * Other modules reach it through this file only.
 */
import { touch } from './touch.ts';
import type { TouchDeps, TouchOptions } from './touch.ts';
import { MapClosed } from './types.ts';
import type { TargetRef, TouchAnswer } from './types.ts';

export { createAlphaBackEnd } from './alpha/adapter.ts';
export type { AlphaDeps } from './alpha/adapter.ts';
export { GAPS } from './messages.ts';
export type { TouchOptions } from './touch.ts';
export { MapClosed, NotInRepo } from './types.ts';
export type {
  BackEnd,
  BackEndId,
  BackEndState,
  BackEndStatus,
  Dependents,
  DependentsOptions,
  Gap,
  GapCode,
  MapTier,
  MapUse,
  Resolution,
  Section,
  Target,
  TargetRef,
  TouchAnswer,
  UseVia,
} from './types.ts';

export type CodeMapDeps = TouchDeps;

export interface CodeMap {
  /** What a change to what the refs name touches. It throws `NotInRepo` and `MapClosed`; all else is a gap. */
  touch(refs: readonly TargetRef[], options: TouchOptions): Promise<TouchAnswer>;
  close(): void;
}

export function createCodeMap(deps: CodeMapDeps): CodeMap {
  let closed = false;
  return {
    async touch(refs, options) {
      if (closed) throw new MapClosed('The Code Map was closed.');
      return touch(deps, refs, options);
    },
    close() {
      closed = true;
    },
  };
}
