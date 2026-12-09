import { upstreamFetch, type UpstreamFetchOptions } from "./upstream-fetch.ts";

export const GITHUB_API_ORIGIN = "https://api.github.com";

/** Fetch a GitHub REST path through the shared provider health ledger. */
export async function readGitHubRest(
  path: string,
  token: string | null,
  { signal, ...options }: Pick<UpstreamFetchOptions, "fetchImpl" | "retries"> & { signal?: AbortSignal } = {},
) {
  if (!path.startsWith("/")) throw new TypeError("Expected a GitHub REST path");
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await upstreamFetch("github", `${GITHUB_API_ORIGIN}${path}`, { headers, cache: "no-store", signal }, options);
  const data = await res.json().catch(() => null);
  return { res, data };
}
