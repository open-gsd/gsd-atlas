/**
 * SDK content check (SDK-07). Atlas builds SDK facts on each developer's machine and ships none of them, so no tracked
 * file and no packed file may be one. A file is recognised by what it is: its name, its file signature or its JSON
 * shape, never by what it talks about. Atlas's own wording about Node or TypeScript is therefore accepted.
 *
 * What this does not catch, and review has to: vendor sentences pasted into an ordinary source file, a library file
 * under another name, and a declaration file copied out of `@types` that carries no type definition header.
 */
export type SdkContentReason = 'typescript_lib' | 'types_package' | 'node_api_document' | 'database' | 'large_json';

export interface ContentFile {
  /** Relative, with `/` between segments. */
  readonly path: string;
  readonly size: number;
  read(): Buffer;
}

export interface SdkContent {
  readonly path: string;
  readonly reason: SdkContentReason;
}

/** A `.json` file above this size is refused unless it is on the list below. */
export const LARGE_JSON_LIMIT = 256 * 1024;

const SPIKE_2 = 'recorded scores and ranked symbol ids of the second retrieval spike';
const SPIKE_3 = 'recorded scores and ranked symbol ids of the third retrieval spike';

/** Each entry is one exact path with a reason. No pattern is accepted. */
export const LARGE_JSON_ALLOWED: readonly { readonly path: string; readonly reason: string }[] = [
  { path: '.planning/spikes/round2/results/r2-bge-metal.json', reason: SPIKE_2 },
  { path: '.planning/spikes/round2/results/r2-bge-onnx-q8.json', reason: SPIKE_2 },
  { path: '.planning/spikes/round2/results/r2-eg2-metal.json', reason: SPIKE_2 },
  { path: '.planning/spikes/round2/results/r2-eg2-onnx-q8.json', reason: SPIKE_2 },
  { path: '.planning/spikes/round2/results/r2-qwen3-metal.json', reason: SPIKE_2 },
  { path: '.planning/spikes/round2/results/r2-qwen3-onnx-fp16.json', reason: SPIKE_2 },
  { path: '.planning/spikes/round2/results/r2-qwen3-onnx-q8.json', reason: SPIKE_2 },
  { path: '.planning/spikes/round3/results/r3-bge-metal.json', reason: SPIKE_3 },
  { path: '.planning/spikes/round3/results/r3-eg2-metal-rep2.json', reason: SPIKE_3 },
  { path: '.planning/spikes/round3/results/r3-eg2-metal.json', reason: SPIKE_3 },
  { path: '.planning/spikes/round3/results/r3-eg2-sub5k-plain.json', reason: SPIKE_3 },
  { path: '.planning/spikes/round3/results/r3-eg2-sub5k-sandbox.json', reason: SPIKE_3 },
  { path: '.planning/spikes/round3/results/r3-eg2-subU-metal.json', reason: SPIKE_3 },
  { path: '.planning/spikes/round3/results/r3-eg2-subU-onnx-q8.json', reason: SPIKE_3 },
  { path: '.planning/spikes/round3/results/r3-qwen3-metal.json', reason: SPIKE_3 },
  { path: 'scripts/eval/questions/candidates.json', reason: 'question candidates of the retired evaluation' },
];

const allowedLargeJson = new Set(LARGE_JSON_ALLOWED.map((entry) => entry.path));

const TYPESCRIPT_LIB_NAME = /^lib(\.\w+)*\.d\.ts$/;
const DECLARATION_NAME = /\.d\.[cm]?ts$/;
const TYPE_DEFINITION_HEADER = '// Type definitions for ';
const SQLITE_SIGNATURE = Buffer.from('SQLite format 3\0', 'latin1');
const NODE_API_KEY = 'stabilityText';

const text = (bytes: Buffer): string => bytes.toString('utf8').replace(/^\uFEFF/, '');

function hasTypeDefinitionHeader(bytes: Buffer): boolean {
  const firstLines = text(bytes.subarray(0, 4096)).split('\n', 10);
  return firstLines.some((line) => line.startsWith(TYPE_DEFINITION_HEADER));
}

/** True when the bytes are a JSON document in which some object has a `stabilityText` key. */
function isNodeApiDocument(bytes: Buffer): boolean {
  if (!bytes.includes(NODE_API_KEY)) return false;
  let document: unknown;
  try {
    document = JSON.parse(text(bytes));
  } catch {
    return false;
  }
  const pending: unknown[] = [document];
  while (pending.length > 0) {
    const value = pending.pop();
    if (typeof value !== 'object' || value === null) continue;
    if (Object.hasOwn(value, NODE_API_KEY)) return true;
    for (const child of Object.values(value)) pending.push(child);
  }
  return false;
}

function reasonFor(file: ContentFile): SdkContentReason | undefined {
  const segments = file.path.split('/');
  const name = segments.at(-1) ?? '';
  if (TYPESCRIPT_LIB_NAME.test(name)) return 'typescript_lib';
  const declaration = DECLARATION_NAME.test(name);
  if (declaration && segments.includes('@types')) return 'types_package';
  // The name did not decide, so the content does.
  const bytes = file.read();
  if (bytes.subarray(0, SQLITE_SIGNATURE.length).equals(SQLITE_SIGNATURE)) return 'database';
  if (declaration && hasTypeDefinitionHeader(bytes)) return 'types_package';
  if (isNodeApiDocument(bytes)) return 'node_api_document';
  if (name.endsWith('.json') && file.size > LARGE_JSON_LIMIT && !allowedLargeJson.has(file.path)) return 'large_json';
  return undefined;
}

export function findSdkContent(files: readonly ContentFile[]): readonly SdkContent[] {
  return files.flatMap((file) => {
    const reason = reasonFor(file);
    return reason === undefined ? [] : [{ path: file.path, reason }];
  });
}
