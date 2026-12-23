/**
 * Metrics: counters and histograms in their own database (MET-01, MET-02, D-17). Private SQLite owner beside
 * the fact store. The vocabulary is closed and no free text can be recorded.
 */
export { openMetrics } from './store.ts';
export { createNoopMetrics } from './noop.ts';
export {
  COUNTER_METRICS,
  DIM_NONE,
  FINDING_OUTCOMES,
  GAUGE_METRICS,
  GRILLING_ANSWERS,
  LAG_BUCKETS_MS,
  LATENCY_BUCKETS_MS,
  METRICS_DEFAULTS,
  RATING_FEATURES,
  RATING_SCOPES,
  RATING_VALUES,
  RULE_FAMILIES,
  RULE_METRICS,
  TOOL_NAMES,
  UNCHECKED_CODES,
  VERDICT_KINDS,
  VERDICT_MOMENTS,
  bucketLabelFor,
} from './types.ts';
export type {
  AnswerEvent,
  FindingEvent,
  FindingOutcome,
  FreshnessEvent,
  GrillingAnswer,
  GrillingEvent,
  HistogramReport,
  IndexHealthEvent,
  IndexHealthReport,
  Metrics,
  MetricsDeps,
  MetricsEvent,
  MetricsOptions,
  MetricsRange,
  MetricsReport,
  MetricsStatus,
  RatingEvent,
  RatingFeature,
  RatingScope,
  RatingValue,
  RuleFamily,
  RulesReport,
  ShadowEvent,
  ToolName,
  UncheckedCode,
  VerdictEvent,
  VerdictKind,
  VerdictMoment,
} from './types.ts';
export type { Migration } from './migrations.ts';
