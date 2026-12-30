import type { Envelope, Request } from '../facts/index.ts';

export type { Request, Envelope, Diagnostic } from '../facts/index.ts';
export { ANSWER_ID_PATTERN, PROTOCOL_VERSION } from '../facts/index.ts';

/**
 * The adapter-facing seam: CLI and MCP shim talk to the host only through this interface, so
 * adapters never import src/facts directly. `createInProcessHostClient` serves requests in the calling
 * process through the Host; the composition root (src/bin) is the only place that builds one.
 */
export interface HostClient {
  handle(request: Request): Promise<Envelope>;
}

export { createInProcessHostClient } from './in-process.ts';
export type { InProcessHostClientOptions } from './in-process.ts';
export { createSocketHostClient, drainResidentHost } from './socket.ts';
export type { SocketHostClientOptions } from './socket.ts';
export { holdResidentHost } from './hold.ts';
// Where the resident host of this user lives, so adapters reach it through the seam.
export {
  DEFAULT_HOOK_PORT,
  HOOK_COMMAND_TIMEOUT_MS,
  HOOK_TOKEN_FILE,
  MAX_BODY_BYTES,
  ensureTokens,
  hostPaths,
  rotateHookToken,
} from '../host-transport/index.ts';
export type { HostPaths } from '../host-transport/index.ts';
export {
  DIAGNOSTICS_KIND,
  DIAGNOSTICS_SCHEMA,
  INDEX_STATE_SCHEMA,
  LANG_LIST_SCHEMA,
  LANG_TEST_SCHEMA,
  NODE_DATA_PROVIDER,
  RATING_FEATURES,
  RATING_SCOPES,
  RATING_VALUES,
  hookPortOf,
  hookPortRangeOf,
  isHookPortAllowed,
  loadUserConfig,
  takesException,
  writeHookPortSetting,
} from '../host/index.ts';
export type {
  DisableData,
  HistoryData,
  HookPortWrite,
  IndexStateData,
  LangListData,
  PreviewData,
  StatusData,
  TypeStatus,
  TypeView,
  TypesData,
} from '../host/index.ts';
// One definition of the tools and of the error schema, shared with Query, so the CLI and the MCP server read the
// same tool list and build the same requests (QRY-04 parity is structural).
export { ERROR_SCHEMA, TOOLS, TOOL_NAMES, buildRequest, codeMapLines, guideLines, replaceInvisible, worktreeLines } from '../query/index.ts';
export type { CodeMapState, GuideStatus, GuidedRefusal, ToolDefinition, ToolName, WorktreeStateLike } from '../query/index.ts';
export type { ModuleEntry, ModuleSource, Roots, ShadowedCopy, TierStatus } from '../lang/index.ts';
// The Guide contract. Adapters see the Guide only through this seam, never src/guide directly (ADR 30).
export {
  ACTIONS,
  EVENT_KINDS,
  GUIDE_SCHEMA_ID,
  GUIDE_TOOLS,
  INTENTS,
  INTENT_TOOL_NAMES,
  TELL_TOOL_NAME,
  VERDICT_SCHEMA_ID,
  askRequestSchema,
  buildGuideRequest,
  eventId,
  fileChangeSchema,
  tellEventSchema,
  verdictSchema,
} from '../guide/index.ts';
export type {
  Action,
  ApprovedWay,
  AskRequest,
  CitedFact,
  EventIdParts,
  EventKind,
  FileChangeInput,
  GuideTool,
  GuideToolName,
  Intent,
  ProfileStatus,
  RuleRef,
  Session,
  TellEvent,
  Verdict,
} from '../guide/index.ts';
