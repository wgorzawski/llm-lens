/** A copy of `set` with `value` added or removed, so refs holding a Set pick up the change */
export function toggleInSet<T>(set: Set<T>, value: T): Set<T> {
  const next = new Set(set);
  if (!next.delete(value)) next.add(value);
  return next;
}
