type HomeTaskOrigin = {
  title: string;
  suggestions?: string[];
  projectRoot?: string | null;
  familiarId?: string | null;
};

function optionalString(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  return typeof value === "string" ? value : undefined;
}

export function parseHomeTaskOrigin(value: unknown): HomeTaskOrigin | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const candidate = value as Record<string, unknown>;
  const title = typeof candidate.title === "string" ? candidate.title.trim() : "";
  if (!title) return null;
  const suggestions = Array.isArray(candidate.suggestions)
    ? candidate.suggestions
        .filter((suggestion): suggestion is string => typeof suggestion === "string")
        .map((suggestion) => suggestion.trim())
        .filter(Boolean)
        .slice(0, 3)
    : undefined;
  const projectRoot = optionalString(candidate.projectRoot);
  const familiarId = optionalString(candidate.familiarId);
  if (candidate.projectRoot !== undefined && projectRoot === undefined) return null;
  if (candidate.familiarId !== undefined && familiarId === undefined) return null;
  return {
    title,
    ...(suggestions?.length ? { suggestions } : {}),
    ...(projectRoot !== undefined ? { projectRoot } : {}),
    ...(familiarId !== undefined ? { familiarId } : {}),
  };
}
