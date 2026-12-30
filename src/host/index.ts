/**
 * The Host seam (tenant-composition ADR decision 5): the composition root for a process. It routes a request to
 * the tenant of its repository, schedules it through the Governor and returns an Envelope. Adapters reach it only
 * through the HostClient.
 */
export { ALLOW_KIND, ALLOW_SCHEMA, addAllowEntry, applyAllow, needsApprovalFrom, permissionsFor, previewAllow } from './allow.ts';
export type { AddResult, AllowDeps, AllowEntry, AllowInput, AllowPreview, AllowResult, AllowWritten } from './allow.ts';
export { BUG_KIND, BUG_REPORTS_PATH, BUG_SCHEMA, BUNDLE_FILE, PREVIEW_FILE } from './bug.ts';
export { CONFIG_FILE, CONFIG_MAX_BYTES, hookPortOf, hookPortRangeOf, hookPortToServe, isHookPortAllowed, loadUserConfig, writeHookPortSetting } from './config.ts';
export type { HookPortWrite } from './config.ts';
export { HOST_DEFAULTS } from './defaults.ts';
export { ASK_KIND, TELL_KIND } from './guide.ts';
export { DIAGNOSTICS_KIND, DIAGNOSTICS_SCHEMA } from './diagnostics.ts';
export { defaultStateDir, platformFactsOf } from './diagnostics.ts';
// The id `providers.disabled` takes to turn the download of Node's data off, for the CLI to name.
export { NODE_DATA_PROVIDER } from './facts.ts';
export type { DisableData, HistoryData, PreviewData, StatusData, TypeStatus, TypeView, TypesData } from './diagnostics.ts';
export type { LoadedUserConfig } from './config.ts';
export { INDEX_STATE_SCHEMA, createHost } from './host.ts';
export type { IndexStateData } from './host.ts';
export { HISTORY_KIND, HISTORY_MAX_FILES, HISTORY_SCHEMA, HISTORY_TOOLS } from './history.ts';
export type { HistoryArgs } from './history.ts';
export { LANG_LIST_SCHEMA, LANG_TEST_SCHEMA } from './lang.ts';
export { PROFILE_CONFIRM_SCHEMA, PROFILE_KINDS, PROFILE_PREVIEW_SCHEMA, PROFILE_STATUS_SCHEMA } from './profile.ts';
export { BUILTIN_TIERS, createTier, createTierMemory } from './tiers.ts';
export type { TierDeps, TierFactory } from './tiers.ts';
// The closed lists a rating may name (plan 03-17), for the CLI to check a flag with the Host's own lists.
export { RATE_SCHEMA, RATING_FEATURES, RATING_SCOPES, RATING_VALUES } from '../tenant/index.ts';
export type { LangListData } from './lang.ts';
// Which rules take no exception, for the adapters that say how to ask for one.
export { takesException } from '../rulebook/index.ts';
export type { HookPortState, HookRefusals, Host, HostOptions, HostOrigin, RequestContext, UserConfig } from './types.ts';
