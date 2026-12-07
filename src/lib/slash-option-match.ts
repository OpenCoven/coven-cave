/** Resolve an exact option id or label before the first substring match. */
export function resolveSlashOption<Key extends "name" | "label", Option extends { id: string } & Record<Key, string>>(
  arg: string,
  options: readonly Option[],
  label: Key,
): Option | null {
  const query = arg.trim().toLowerCase();
  if (!query) return null;
  return options.find((option) => option.id.toLowerCase() === query || option[label].toLowerCase() === query)
    ?? options.find((option) => option.id.toLowerCase().includes(query) || option[label].toLowerCase().includes(query))
    ?? null;
}
