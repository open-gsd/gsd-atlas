# Phase 06: coverage of the interfaces that Atlas uses

The table covers the public class `CodeGraph` of codegraph 1.6.7, as its type file `lib/dist/index.d.ts` lists it, and the two other published interfaces of this phase: TypeScript 7.1's `./sync` and gsd-core's capability manifest. Plan 06-55 records the exact list of codegraph's methods, kinds and answer forms in `src/code-map/codegraph/surface.json` and compares each new version with it.

| capability | decision | reason |
|---|---|---|
| codegraph: open and close a database | INTEGRATE | `init`, `open`, `close`, `isInitialized`: plans 06-47 and 06-48 |
| codegraph: build and update | INTEGRATE | `indexAll`, `sync`: plans 06-47 and 06-48 |
| codegraph: state | INTEGRATE | `getIndexState`, `getPendingReferenceCount`, `getStats`: plan 06-47; the pending count decides, since the state alone reads complete after a killed sync |
| codegraph: memory | INTEGRATE | `releaseMemory`: plan 06-47 |
| codegraph: nodes by file, name and kind | INTEGRATE | `getNodesInFile`, `getNodesByName`, `getNodesByKind`: plan 06-49; they are joined with Atlas's own symbols |
| codegraph: callers, callees and usages | INTEGRATE | `getCallers`, `getCallees`, `findUsages`: plan 06-49 |
| codegraph: hierarchy | INTEGRATE | `getTypeHierarchy`: plan 06-49 |
| codegraph: impact and file dependents | INTEGRATE | `getImpactRadius`, `getFileDependents`: plan 06-49 |
| codegraph: routes | INTEGRATE | `getNodesByKind('route')`, `getRoutingManifest`: plan 06-50 |
| codegraph: cycles | INTEGRATE | `findCircularDependencies`: plan 06-50 |
| codegraph: dead code | INTEGRATE | `findDeadCode`: plan 06-50; never without the line on users that can be missed |
| codegraph: file watcher | OPT-OUT | `watch` and its state: Atlas has one watcher per worktree; MAP-05 forbids a second one |
| codegraph: rebuild and removal | OPT-OUT | `recreate`, `clear`, `destroy`, `uninitialize`, `optimize`: Atlas deletes its own database folder with the worktree (plan 06-48) |
| codegraph: single files and own extraction | OPT-OUT | `indexFiles`, `extractFromSource`: `sync` with paths covers updates; the alpha back-end answers pending content (plan 06-34) |
| codegraph: search and text for agents | OPT-OUT | `searchNodes`, `findRelevantContext`, `buildContext`, `getCode`: Atlas has its own search, ranking and size budget; a second one would give other answers |
| codegraph: free graph walks | OPT-OUT | `traverse`, `getCallGraph`, `findPath`, `getContext`: no question of MAP-01 or MAP-02 needs them |
| codegraph: unresolved references | OPT-OUT | `getUnresolvedReferencesFrom`, `getUnlinkedReferencesNamed`: plan 06-33 checks each list by text over either back-end, so both are measured alike |
| codegraph: aggregates and metrics | OPT-OUT | `getModuleAggregation`, `getTopDependedOn`, `getNodeMetrics`: subsystems come from Atlas's own module map (plan 06-30) |
| codegraph: edges found by guess (source `heuristic`) | OPT-OUT | they are shown with their mark but left out of the shadow comparison (plans 06-49 and 06-53) |
| codegraph: command line, MCP server and background process | OPT-OUT | a person's own codegraph stays apart (D-08); Atlas uses the library only |
| codegraph: usage tracking and update check | OPT-OUT | MAP-05: off unless a person opts in, and Atlas has no opt-in yet |
| TypeScript 7.1: `./sync` | INTEGRATE | plans 06-23 to 06-25 |
| TypeScript 7.1: `./async` | OPT-OUT | the compiler worker answers one request at a time, so the sync interface fits |
| TypeScript 7.0: `./unstable/*` | OPT-OUT | D-28: 7.0.x keeps the bundled compiler |
| gsd-core: contribution at `plan:pre` | INTEGRATE | plan 06-57 |
| gsd-core: steps, hooks and commands of a capability | OPT-OUT | D-29: one fixed text and nothing that runs |
