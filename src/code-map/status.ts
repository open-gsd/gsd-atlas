/** The state of the Code Map (plan 06-35). Not written yet. */
import type { BackEnd } from './types.ts';

export async function mapStatus(_deps: { readonly backEnds: object; readonly routing?: unknown }, _worktree: string) {
  const back_ends: object[] & { state?: string }[] = [];
  const routing: { kind: string; back_ends: string[] }[] = [];
  return Promise.resolve({ back_ends, routing }) as Promise<{ back_ends: any[]; routing: any[] }>;
}
export type Unused = BackEnd;
