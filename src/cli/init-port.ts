/** The choice of a hook port for this user. Not built yet. */
export const HOOK_PORT_RANGE = { from: 20_000, below: 32_768 } as const;
export const HOOK_PORT_TRIES = 32;

export async function pickHookPort(_options: { readonly draw?: () => number } = {}): Promise<number | undefined> {
  return undefined;
}
