/**
 * Atlas's own words for the built-in rule families (D-36). They ship in the package, so they hold no version, no API name
 * and nothing quoted from a vendor: what a finding says of an API is put into a `{slot}` when it is made, from the facts
 * built on the developer's machine.
 */

/** A rule family as the package ships it. `approved_way` is the general one; a finding may name a better one. */
export interface BuiltinFamily {
  readonly id: `atlas/${string}`;
  readonly title: string;
  readonly platforms: readonly string[];
  readonly approved_way: { readonly text: string; readonly example?: string } | null;
  readonly class: 'exact_fact';
}

/** What the sentences of the decisions call an SDK and the versions a project runs on. */
export interface Nouns {
  readonly sdk: string;
  readonly target: string;
}

/**
 * The sentences that the decisions of every SDK say (`policy.ts`), with the nouns of one. An exception records a hash of
 * the sentences of the facts (`factHash`), so a new word in one of them lists every such exception for review.
 */
export const policyWords = ({ sdk, target }: Nouns) =>
  ({
    anyWay: 'Use a stable API, or get the approval of a person for this API.',
    replacement: 'Use {replacement}.',
    bySize: 'Use {replacement}. If the argument is a number, use {sized}.',
    gone: `${sdk} removed this API. Use one that all ${sdk} versions in the ${target} range have.`,
    notDeprecated: `Use an API that is not deprecated in ${sdk}.`,
    legacy: 'For new code, use a newer API. This API continues to operate.',
    comesFrom: '{api} comes from {module}, which',
    missingFact: `{api} is not in every ${sdk} version that ${target} allows. It is missing in {lacking}.`,
    heldFact: '{api} is held by something that is missing in {lacking}, so it is missing there too.',
    goneFact: `${sdk} no longer has {api} since {since}. Of what ${target} allows, it is missing in {lacking}.`,
    experimentalFact: `{subject} has stability {stability} (experimental) in ${sdk} {version}.`,
    stableFact: `From ${sdk} {line} on, {subject} is stable.`,
    deprecatedFact: `{subject} is deprecated in ${sdk} {version}.`,
    legacyFact: `{subject} is marked Legacy in ${sdk} {version}.`,
    noteFact: 'The note on it reads: {note}',
  }) as const;

/** The sentences as they are said of Node, with those that only Node's description and TypeScript's marks say. */
export const WORDING = {
  ...policyWords({ sdk: 'Node', target: '`engines`' }),
  availability:
    'Use an API that all Node versions in the `engines` range have. If you must use this API, first use a test from the Atlas documents to make sure that it is there.',
  importThenTest: 'Import the full module. Make sure that the member is there before you use it.',
  importThenTestExample: "import * as api from '{module}';\nif (typeof api.{member} !== 'undefined') api.{member};",
  loadThenTest:
    'Use an API that all Node versions in the `engines` range have. If you must use this one, load the module with `await import()` after a version test.',
  sharedGlobal: '{way} In a file that loads no Node module, Atlas only recommends this. Browsers also have this global.',
  sharedMeta: '{way} In a file that loads no Node module, Atlas only recommends this. Browsers and bundlers also have `import.meta`.',
  notMarked: 'Use an API that is not deprecated.',
  markedFact: '{api} is marked deprecated in the installed declarations of version {version}.',
} as const;

/** `template` with each `{name}` it holds replaced once. A value is never read for slots of its own. */
export const fill = (template: string, slots: Readonly<Record<string, string>>): string =>
  template.replace(/\{(\w+)\}/g, (slot, name: string) => (Object.hasOwn(slots, name) ? (slots[name] as string) : slot));

export const BUILTIN_FAMILIES: readonly BuiltinFamily[] = [
  {
    id: 'atlas/api-availability',
    title: 'All Node APIs are in the full `engines` range',
    platforms: ['node'],
    approved_way: { text: WORDING.availability },
    class: 'exact_fact',
  },
  {
    id: 'atlas/experimental-api',
    title: 'No experimental Node API',
    platforms: ['node'],
    approved_way: { text: WORDING.anyWay },
    class: 'exact_fact',
  },
  {
    id: 'atlas/deprecated-api',
    title: 'No deprecated API that has a replacement',
    platforms: ['node'],
    approved_way: { text: WORDING.replacement },
    class: 'exact_fact',
  },
  {
    // Listed for Apple platforms. No Apple facts are built yet, so nothing decides it.
    id: 'atlas/required-reason-api',
    title: 'A required-reason API has a recorded reason',
    platforms: ['ios', 'ipados', 'macos', 'tvos', 'watchos', 'visionos'],
    approved_way: { text: 'Record an approved reason in the privacy manifest, or use an API for which no reason is necessary.' },
    class: 'exact_fact',
  },
];

/** The built-in families that hold for `platform`. */
export const builtinFamilies = (platform: string): readonly BuiltinFamily[] => BUILTIN_FAMILIES.filter((family) => family.platforms.includes(platform));
