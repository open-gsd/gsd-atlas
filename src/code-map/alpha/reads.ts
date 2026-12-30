/**
 * What the reads of the alpha back-end share: a target of a definition or a file, the newest watermark of the reads of
 * one question, and the definition at a line.
 */
import type { DegradedCode, LocalSymbol, Watermark } from '../../facts/index.ts';
import type { Reader, SymbolRecord } from '../../fact-store/index.ts';
import { DEFAULT_QUERY_CONFIG } from '../../query/index.ts';
import type { Target } from '../types.ts';

export const targetOf = (record: SymbolRecord): Target => ({
  identity: record.identity,
  name: record.identity.qualifiedName,
  kind: record.identity.kind,
  path: record.source_path,
  span: record.span,
  confidence: record.confidence,
  handle: record.debug,
});

export const fileTarget = (file: string): Target => ({ identity: null, name: file, kind: 'file', path: file, confidence: 'EXTRACTED' });

export type Reads = ReturnType<typeof seen>;

/** The newer watermark, and the codes of all reads that were added. */
export function seen() {
  let watermark: Watermark = { seq: 0, stalePaths: [] };
  const degraded = new Set<DegradedCode>();
  return {
    add(answer: { readonly watermark: Watermark; readonly degraded?: readonly DegradedCode[] | undefined }): void {
      if (answer.watermark.seq >= watermark.seq) watermark = answer.watermark;
      for (const code of answer.degraded ?? []) degraded.add(code);
    },
    get: () => ({ watermark, degraded: [...degraded] }),
  };
}

/** The stored definition of a symbol of one file's facts. */
export async function recordOf(reader: Reader, file: string, symbol: LocalSymbol, reads: Reads): Promise<SymbolRecord | undefined> {
  const named = await reader.find(symbol.name, { mode: 'exact', limit: DEFAULT_QUERY_CONFIG.maxLimit });
  reads.add(named);
  return named.data.find(
    (record) => record.source_path === file && record.span.startLine === symbol.span.startLine && record.span.startColumn === symbol.span.startColumn,
  );
}

/** The definition around `line` (counted from 1) of the file, the innermost one; undefined where no definition is. */
export async function definedAt(reader: Reader, file: string, line: number, reads: Reads): Promise<SymbolRecord | undefined> {
  const facts = await reader.fileFacts(file);
  reads.add(facts);
  const at = line - 1;
  const inner = (facts.data?.symbols ?? [])
    .filter((symbol) => symbol.span.startLine <= at && at <= symbol.span.endLine)
    .sort((a, b) => a.span.endLine - a.span.startLine - (b.span.endLine - b.span.startLine) || b.span.startLine - a.span.startLine)[0];
  return inner === undefined ? undefined : recordOf(reader, file, inner, reads);
}
