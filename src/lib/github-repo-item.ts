/** A GitHub repository, from /api/github/repos. */
export type RepoItem = {
  /** Stable key — the `owner/name` full name. */
  id: string;
  name: string;
  owner: string;
  fullName: string;
  description: string | null;
  stars: number;
  language: string | null;
  url: string;
  /** ISO timestamp of the last push (for "active Nd ago"). */
  pushedAt: string | null;
};
