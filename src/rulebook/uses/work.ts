/**
 * The bound on what reading one file may cost beyond one pass over it (T-05-26). The size cap alone does not bound it: a
 * name bound to a long member chain has the chain copied for each use of the name, and what is remembered by name or by
 * scope can grow with each declaration. Over the bound the file is not read, which is said as `parse_failed`.
 */

/** One unit is about one character of a key that is built. */
export const MAX_USE_WORK = 32 * 1024 * 1024;

/** What one entry of a set or a map costs, in units: the bound lets through some millions of them. */
export const ENTRY_WORK = 2;

/** Takes `units` from the bound of one file, and throws when none are left. */
export type Spend = (units: number) => void;

export function workBound(max: number = MAX_USE_WORK): Spend {
  let left = max;
  return (units) => {
    left -= units;
    if (left < 0) throw new Error('use_work_exceeded');
  };
}
