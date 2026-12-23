/** What a resident host loads at its start, so that the first hook call finds it loaded (plan 05-21). */
import type { GrammarEngine } from '../grammar-engine/index.ts';

/** How long an edit waits for the load of the start before it goes ahead unchecked. */
export const WARM_WAIT_MS = 1_000;
