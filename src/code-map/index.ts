/**
 * The Code Map (ADR 34, proposed): one place that answers what a change touches, whichever graph back-end knows it.
 * Other modules reach it through this file only.
 */
import { askMap } from './ask.ts';
import type { AskOptions, MapAnswer, MapQuestion } from './ask.ts';
import { ROUTING, checkRouting } from './routing.ts';
import type { RoutingTable } from './routing.ts';
import type { ReadText } from './checked.ts';
import { touch } from './touch.ts';
import type { TouchOptions } from './touch.ts';
import { MapClosed } from './types.ts';
import type { BackEnd, BackEndId, SdkDeps, TargetRef, TouchAnswer } from './types.ts';

export { askMap } from './ask.ts';
export type { AskOptions, MapAnswer, MapQuestion } from './ask.ts';
export { createAlphaBackEnd, createAlphaStatus } from './alpha/adapter.ts';
export type { AlphaDeps, AlphaState } from './alpha/adapter.ts';
export { mapStatus } from './status.ts';
export type { MapStatusDeps } from './status.ts';
export { isTestPath } from './affected-tests.ts';
export type { ReadText } from './checked.ts';
export { GAPS, INCOMPLETE_LINE, INCOMPLETE_WHY, TEST_NOTES } from './messages.ts';
export { CURSOR_REFUSED, HISTORY_GAPS } from './history/messages.ts';
export type { HistoryGapCode } from './history/messages.ts';
export { MAX_LISTS, PAGE_COMMITS, definitionsIn, whenChanged } from './history/timeline.ts';
export type { ChangeList, ChangeQuestion, Defined, HistoryDeps, HistoryGap, TimelineTree, WhenChanged } from './history/timeline.ts';
export { MAX_BETWEEN, MAX_CHANGED_FILES, MAX_SYMBOL_FILES, changedSince } from './history/since.ts';
export type { ChangedFile, FileDefinitions, NotedStart, Since, SinceAnswer, SinceCommit, SinceDeps, SinceQuestion } from './history/since.ts';
export { PROFILE_RULE, ruleHistory } from './history/rule.ts';
export type { RuleAnswer, RuleChange, RuleDeps, RuleHistory, RuleKey, RuleQuestion, RuleTree } from './history/rule.ts';
export { differences, headOf, workingFiles } from './history/working.ts';
export type { Working, WorkingTree } from './history/working.ts';
export type { TouchOptions } from './touch.ts';
export { MapClosed, NotInRepo } from './types.ts';
export type {
  BackEnd,
  BackEndId,
  BackEndList,
  BackEndQuestion,
  BackEndState,
  BackEndStatus,
  CheckPlace,
  Completeness,
  Dependents,
  DependentsOptions,
  FileUse,
  Gap,
  GapCode,
  IncompleteReason,
  MapItem,
  MapSnapshot,
  MapTier,
  MapUse,
  PendingPaths,
  QuestionKind,
  Resolution,
  SdkDeps,
  SdkFact,
  SdkPlace,
  SdkUse,
  SearchOptions,
  Section,
  SourceRead,
  SourceUses,
  Subsystem,
  Target,
  TargetRef,
  TestFile,
  TestSection,
  TextHit,
  TextHits,
  TouchAnswer,
  UsePlace,
  UseVia,
} from './types.ts';

export interface CodeMapDeps {
  readonly backEnds: Readonly<Partial<Record<BackEndId, BackEnd>>>;
  /** The routing table; Atlas's own when a caller names none. */
  readonly routing?: RoutingTable;
  /** The SDKs of the project and the catalog's lookup; without it, SDK uses are listed with no facts. */
  readonly sdk?: SdkDeps | undefined;
  /**
   * The text of a file of a worktree. With it, the comparison of a list of users with a text search can tell a place in a
   * comment or a string, and a file that takes the same name from another definition.
   */
  readonly readText?: ReadText | undefined;
}

export interface CodeMap {
  /** What a change to what the refs name touches. It throws `NotInRepo` and `MapClosed`; all else is a gap. */
  touch(refs: readonly TargetRef[], options: TouchOptions): Promise<TouchAnswer>;
  /** One question by kind about one target (./ask.ts). It throws as `touch` does. */
  ask(question: MapQuestion, options: AskOptions): Promise<MapAnswer>;
  close(): void;
}

export function createCodeMap(deps: CodeMapDeps): CodeMap {
  const routing = deps.routing ?? ROUTING;
  checkRouting(routing);
  let closed = false;
  return {
    async touch(refs, options) {
      if (closed) throw new MapClosed('The Code Map was closed.');
      return touch({ backEnds: deps.backEnds, routing, sdk: deps.sdk, readText: deps.readText }, refs, options);
    },
    async ask(question, options) {
      if (closed) throw new MapClosed('The Code Map was closed.');
      return askMap({ backEnds: deps.backEnds, routing, readText: deps.readText }, question, options);
    },
    close() {
      closed = true;
    },
  };
}
