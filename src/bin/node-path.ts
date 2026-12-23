/** The Node path `init` registers (D-26). Today it is the path of the running Node. */
export interface NodePathInput {
  readonly execPath: string;
  readonly version: string;
  readonly platform: NodeJS.Platform;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly cwd: string;
  /** Folders whose content does not last. */
  readonly temporary: readonly string[];
}

export function stableNodePath(input: NodePathInput): string {
  return input.execPath;
}
