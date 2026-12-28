/**
 * The shared 60-second cache behind the Queue and Work surfaces' GitHub lists.
 *
 * Every mounted surface polls these lists, and each read spends GraphQL points
 * from one hourly budget the user shares with every agent signed in as them.
 * Lists are keyed by repository root, and simultaneous reads share one request.
 *
 * Three rules keep a cached list honest:
 *   - a failed read is handed to its callers and never stored;
 *   - a write detaches any read already in flight, so the list that read
 *     brings back cannot be stored over the change;
 *   - each answer carries the time its read STARTED, so a surface can report
 *     the age of the data instead of the age of its own request.
 *
 * This module imports nothing, so a route that only writes to GitHub can clear
 * the lists without loading the code that reads them.
 */

export const QUEUE_CACHE_TTL_MS = 60_000;

/**
 * How old a list may be when the user presses Refresh. Not zero: the readiness
 * check that runs just before may have read it moments ago, and a double click
 * should not pay twice.
 */
export const QUEUE_REFRESH_MAX_AGE_MS = 5_000;

export type QueueList = "issues" | "pull-requests";

const ALL_LISTS: readonly QueueList[] = ["issues", "pull-requests"];

export type QueueRead<T> = { value: T; readAtMs: number };

/** What a write touched. Without a repository, every repository's list is dropped. */
export type QueueWriteTarget = { repoRoot?: string; repository?: string | null };

type Entry = QueueRead<unknown> & { repository: string | null };
type Pending = { readAtMs: number; request: Promise<QueueRead<unknown>> };
type Store = { entries: Map<string, Entry>; inFlight: Map<string, Pending> };

/**
 * One store per process: Next can load a separate copy of this module for each
 * route, and a write in one route must clear what another route reads.
 */
function storeFor(list: QueueList): Store {
  const key = Symbol.for(`opencoven.cave.github-queue-cache.${list}`);
  const scope = globalThis as unknown as Record<symbol, Store | undefined>;
  return (scope[key] ??= { entries: new Map(), inFlight: new Map() });
}

export type QueueReadOptions<T> = {
  /** OWNER/REPO the value came from, or null when it cannot be told. */
  repositoryOf: (value: T) => string | null;
  /** Set for a refresh: accept nothing older than this. */
  maxAgeMs?: number;
  now?: () => number;
};

/** The list for `repoRoot`: the cached one, the one being read now, or a new read. */
export function readQueueList<T extends { ok: boolean }>(
  list: QueueList,
  repoRoot: string,
  load: () => Promise<T>,
  options: QueueReadOptions<T>,
): Promise<QueueRead<T>> {
  const now = options.now ?? Date.now;
  const { entries, inFlight } = storeFor(list);
  const maxAgeMs = Math.min(options.maxAgeMs ?? QUEUE_CACHE_TTL_MS, QUEUE_CACHE_TTL_MS);
  const recent = (read: { readAtMs: number }) => now() - read.readAtMs < maxAgeMs;

  const entry = entries.get(repoRoot);
  if (entry && recent(entry)) return Promise.resolve(entry as QueueRead<T>);

  // An ordinary read always joins one in flight. A refresh does not join one
  // that started too long ago to include what the user just changed.
  const pending = inFlight.get(repoRoot);
  if (pending && (options.maxAgeMs === undefined || recent(pending))) {
    return pending.request as Promise<QueueRead<T>>;
  }

  const readAtMs = now();
  // A write or a newer refresh takes this read out of `inFlight`. Its callers
  // still get their answer, but the answer is not stored.
  const isCurrent = () => inFlight.get(repoRoot)?.request === request;
  const request: Promise<QueueRead<T>> = Promise.resolve()
    .then(load)
    .then((value) => {
      if (value.ok && isCurrent()) {
        for (const [root, old] of entries) {
          if (now() - old.readAtMs >= QUEUE_CACHE_TTL_MS) entries.delete(root);
        }
        entries.set(repoRoot, { value, readAtMs, repository: options.repositoryOf(value) });
      }
      return { value, readAtMs };
    })
    .finally(() => {
      if (isCurrent()) inFlight.delete(repoRoot);
    });
  inFlight.set(repoRoot, { readAtMs, request });
  return request;
}

/** Call after a write to GitHub, whether or not it was confirmed. */
export function clearQueueLists(target: QueueWriteTarget = {}, lists: readonly QueueList[] = ALL_LISTS): void {
  const written = target.repository?.toLowerCase();
  for (const list of lists) {
    const { entries, inFlight } = storeFor(list);
    for (const [root, entry] of entries) {
      // Worktrees of one repository have their own roots and the same lists.
      const repository = entry.repository?.toLowerCase();
      if (root === target.repoRoot || !written || !repository || repository === written) entries.delete(root);
    }
    // Which repository a pending read is for is not known until it lands, so
    // all of them are detached.
    inFlight.clear();
  }
}
