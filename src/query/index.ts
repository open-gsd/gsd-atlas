/**
 * The Query seam: one `ask(request)` that returns the full envelope (query-and-policy ADR). Adapters (CLI, MCP
 * shim, hooks) reach it through the HostClient; they never import this module directly.
 */
export { DEFAULT_QUERY_CONFIG, resolveQueryConfig } from './defaults.ts';
export { ERROR_SCHEMA, errorEnvelope, weakestTier, withDegraded } from './envelope.ts';
export { createQuery } from './query.ts';
export { BUG_HINT, HEALTH_REASONS, HOOK_PORT_HINT, POLICY_OFF, codeMapLines, guideLines, worktreeLines } from './status.ts';
export { cleanField, createCitations, memoLineText } from './cite.ts';
export { createLineReader } from './text.ts';
export { cutToBudget, estimateTokens } from './budget.ts';
export { OUTPUT_TOO_LARGE_MESSAGE, notIndexed } from './find.ts';
// What the Code Map's alpha back-end shares with `code_impact`: how a name is resolved and how users are walked.
export { NO_REFERRER_HINT, walkDependents } from './impact.ts';
export { MAX_TARGETS, findTargets, gatherRefs } from './refs.ts';
// A loop of the Code Map that reads the store lets the event loop turn with this.
export { breathe } from './breathe.ts';
export { fromOneState } from './one-state.ts';
export type { RefItem } from './refs.ts';
// What the Code Map's answers by kind share with the code tools: the order of items and the pages with their cursor.
export { decodeCursor, encodeCursor, queryHash } from './cursor.ts';
export type { CursorPayload, CursorProblem } from './cursor.ts';
export { pageAfter } from './page.ts';
export type { Keyed } from './page.ts';
export { compareRanked, refKeyOf } from './ranking.ts';
export type { SortKey } from './ranking.ts';
export { fenceText, newNonce, replaceInvisible } from './fence.ts';
export type { HealthReason, StatusSnapshot } from './status.ts';
export { TOOLS, TOOL_NAMES, buildRequest } from './tools.ts';
export type { ToolDefinition, ToolName } from './tools.ts';
export { EXPLAIN_MESSAGES, MAX_ANSWER_FACTS } from './explain.ts';
export type {
  AdrLookup,
  AdrPort,
  AdrStatus,
  CodeMapState,
  Edge,
  ExplainPort,
  FreshPort,
  FreshReport,
  GuideStatus,
  GuidedRefusal,
  IndexerStatusLike,
  PolicyMode,
  PreciseState,
  Query,
  QueryConfig,
  QueryDeps,
  RecordedAnswer,
  RuleSourceFailure,
  RuleCounts,
  RuleStatus,
  StatusPort,
  TierActive,
  TierInfo,
  WorktreeStateLike,
} from './types.ts';
