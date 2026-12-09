import { redirect } from "next/navigation";
import { familiarRedirectQuery, type FamiliarRedirectProps } from "../redirect-query";

/** Preserve legacy deep links into the canonical Dashboard. */
export default async function FamiliarProfileRedirectPage({ params, searchParams }: FamiliarRedirectProps) {
  const { id } = await params;
  const suffix = await familiarRedirectQuery(searchParams);
  redirect(`/dashboard/familiars/${encodeURIComponent(id)}/profile${suffix}`);
}
