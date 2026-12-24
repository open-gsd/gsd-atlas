/** How many answers about names one memo holds: the names come from repository text. */
const KEPT_NAMES = 50_000;

/** What `memo` holds under `key`, else what `read` gives, which it then holds. A full memo is emptied first. */
export function kept<T>(memo: Map<string, T>, key: string, read: () => T): T {
  const known = memo.get(key);
  if (known !== undefined) return known;
  if (memo.size >= KEPT_NAMES) memo.clear();
  const value = read();
  memo.set(key, value);
  return value;
}
