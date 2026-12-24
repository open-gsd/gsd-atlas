/** The SDK Catalog (ADR 33, Proposed): the facts of Node's API data and of what a project installed, and its one question. */
export { lookup, parseSdkId, sdkId } from './lookup.ts';
export type { LookupResult, SdkAvailability, SdkIdParts, SymbolFacts } from './lookup.ts';
export { LISTED_KIND, parseNodeApi, REMOVED_KIND } from './node/parse.ts';
export type { NodeApiError, ParseNodeApiOptions, ParsedNodeApi } from './node/parse.ts';
export { originalOf } from './node/owners.ts';
export { NODE_PARSER_VERSION, buildNodeFacts, buildTypescriptFacts, typescriptInstall } from './build.ts';
export type { BuildNodeFactsOptions, BuildReport, BuildTypescriptFactsOptions } from './build.ts';
export { builtinSince } from './node/replacement.ts';
export { stabilityAcross } from './node/stability.ts';
export type { LineStability, Stability } from './node/stability.ts';
export { createInstalledPackages } from './typescript/installed.ts';
export type { InstalledPackage, InstalledPackages } from './typescript/installed.ts';
export { readTypescriptLib } from './typescript/library.ts';
export type { TypescriptLib, TypescriptLibInput } from './typescript/library.ts';
export { readTypesPackages } from './typescript/types-packages.ts';
export type { TypesFacts } from './typescript/types-packages.ts';
