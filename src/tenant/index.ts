/**
 * The Tenant seam (tenant-composition ADR decision 5): the per-repository composition of Source Tree, Fact Store,
 * Indexer, Query and Metrics. Only the Host builds one.
 */
export { DEFAULT_ADR_DIRS, chooseAdrDirs, createAdrDirectory, parseAdrFileName } from './adr.ts';
export type { AdrDirectory, AdrDirectoryDeps, AdrDirectoryState, AdrDirs, AdrIndex } from './adr.ts';
export { REPO_CONFIG_FILE, REPO_CONFIG_IGNORED, REPO_CONFIG_MAX_BYTES, readRepoConfig } from './repo-config.ts';
export type { RepoConfig } from './repo-config.ts';
export { createTenant } from './create.ts';
export { DEFAULT_TENANT_TUNING } from './defaults.ts';
export { createFollowerFresh, createOverlayReader, createPendingReader } from './follower-overlay.ts';
export type { FollowerFreshDeps, OverlayContext, Patch, PendingContext, PendingRead, PendingSkip } from './follower-overlay.ts';
export { createIdleMaintainer } from './idle.ts';
export type { IdleMaintainer, IdleMaintainerOptions } from './idle.ts';
export {
  firstIndexFailed,
  leaseHeldEnvelope,
  notIndexedEnvelope,
  notIndexedNoStore,
  storeUnavailableEnvelope,
  worktreeBeingIndexed,
} from './messages.ts';
export type { LeaseHolderName } from './messages.ts';
export { CURRENT_FILE as FLIGHT_FILE, PREVIOUS_FILE as FLIGHT_PREVIOUS_FILE, createFlightRecorder } from './flight.ts';
export type { FlightEvent, FlightEventInput, FlightFs, FlightRecorder, FlightRecorderOptions } from './flight.ts';
export { RATE_SCHEMA, noRecentEnvelope, recordRating } from './rate.ts';
export type { RateDeps, RateInput } from './rate.ts';
export { RATING_FEATURES, RATING_SCOPES, RATING_VALUES } from '../metrics/index.ts';
export type { RatingFeature, RatingScope, RatingValue } from '../metrics/index.ts';
export { answerEvent, flightAnswer, isAnsweredKind } from './record.ts';
export { BUILD_SCHEMA, MAINTAIN_SCHEMA, MAINTAIN_TASKS, STATUS_SCHEMA } from './types.ts';
export type {
  CommandGate,
  CommandReport,
  ExplainSummary,
  MaintainOptions,
  MaintainTask,
  MapReading,
  PendingView,
  PreciseReport,
  ReadView,
  TaskReport,
  Tenant,
  TenantDeps,
  TenantStatus,
  TenantTuning,
  Turn,
} from './types.ts';
