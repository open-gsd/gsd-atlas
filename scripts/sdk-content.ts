export type SdkContentReason = 'typescript_lib' | 'types_package' | 'node_api_document' | 'database' | 'large_json';

export interface ContentFile {
  readonly path: string;
  readonly size: number;
  read(): Buffer;
}

export interface SdkContent {
  readonly path: string;
  readonly reason: SdkContentReason;
}

export const LARGE_JSON_LIMIT = 256 * 1024;

export const LARGE_JSON_ALLOWED: readonly { readonly path: string; readonly reason: string }[] = [];

export function findSdkContent(files: readonly ContentFile[]): readonly SdkContent[] {
  void files;
  return [];
}
