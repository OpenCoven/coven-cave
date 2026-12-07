/** Toggle one member while preserving the original set and the order of its other members. */
export function toggleSetMember<T>(current: Iterable<T>, member: T): Set<T> {
  const next = new Set(current);
  if (!next.delete(member)) next.add(member);
  return next;
}

/** Copy a selection with one member's presence set explicitly. */
export function setMemberPresence<T>(current: Iterable<T>, member: T, present: boolean): Set<T> {
  const next = new Set(current);
  if (present) next.add(member);
  else next.delete(member);
  return next;
}
