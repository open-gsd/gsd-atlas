/**
 * The Source Tree seam (FND-05, FND-06, D-10): what the rest of the system learns from git and the file
 * system. Production surface only. The shared contract suite (`contract.ts`) is test code and is
 * deliberately NOT exported here; the module's own tests import it by relative path.
 */
export { createSourceTree, stampOf } from './real.ts';
export { extensionOf } from './source-set.ts';
export type { SourceTreeOptions } from './real.ts';
export { createFakeSourceTree } from './fake.ts';
export { TIMELINE_LIMITS } from './timeline.ts';
export { SOURCE_TREE_CODES, SourceTreeError } from './types.ts';
export { ATLASIGNORE_FILE, ATLASIGNORE_MAX_BYTES, INDEX_DEFAULT_EXCLUDES, defaultPatterns } from './default-excludes.ts';
export type { IndexDefaultEcosystem, IndexDefaultExclude } from './default-excludes.ts';
export type {
  ChangedFile,
  DirectoryListing,
  DirectoryStatus,
  ExclusionCounts,
  HashPathsResult,
  HooksPath,
  ListDirectoryOptions,
  ListTreeResult,
  LookResult,
  PastCommit,
  ReadManyResult,
  ReadTextResult,
  SnapshotResult,
  SourceSetOptions,
  SourceSetResult,
  SourceTree,
  SourceTreeIdentity,
  SourceTreeLook,
  SourceTreeWorld,
  StagedListing,
  Timeline,
  TimelineQuestion,
  TreeEntry,
  WalkQuestion,
  WalkedCommit,
  WorktreeInfo,
} from './types.ts';
export { createKeptHashes, KEPT_HASHES_MAX } from './kept-hashes.ts';
export type { KeptHashes, KeptHashesOptions, WorktreeHashes } from './kept-hashes.ts';
