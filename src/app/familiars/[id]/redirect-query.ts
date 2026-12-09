export type FamiliarRedirectProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** Re-encode Next.js query parameters without dropping repeated values. */
export async function familiarRedirectQuery(searchParams: FamiliarRedirectProps["searchParams"]): Promise<string> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (Array.isArray(value)) for (const item of value) query.append(key, item);
    else if (value !== undefined) query.append(key, value);
  }
  return query.size > 0 ? `?${query.toString()}` : "";
}
