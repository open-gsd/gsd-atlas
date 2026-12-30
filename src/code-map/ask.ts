/**
 * The questions of MAP-02 by kind (ADR 34 decision 1, proposed).
 */
import type { DegradedCode } from '../facts/index.ts';
import type { FileUse } from './types.ts';
import type { Gap, QuestionKind, Section, Target, TargetRef } from './types.ts';

export interface MapQuestion {
  readonly kind: QuestionKind;
  readonly target: TargetRef;
  readonly depth?: number;
  readonly limit?: number;
  readonly cursor?: string;
}

export interface AskOptions {
  readonly worktree: string;
  readonly waitMs?: number;
  readonly signal?: AbortSignal;
}

export interface MapAnswer {
  readonly kind: QuestionKind;
  readonly targets: readonly Target[];
  // The item type comes with the implementation.
  readonly results?: Section<any>;
  readonly importers?: Section<any>;
  readonly files?: Section<FileUse>;
  readonly more?: string;
  readonly last?: true;
  readonly gaps: readonly Gap[];
  readonly degraded: readonly DegradedCode[];
}
