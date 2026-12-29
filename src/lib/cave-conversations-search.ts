import { unlinkSync } from "node:fs";
import { mkdir, readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { caveHome } from "./coven-paths.ts";
import { projectLegacyAssistantText } from "./server/legacy-reasoning-projection.ts";
import { BoundedLruCache } from "./server/bounded-lru-cache.ts";
import {
  CONV_DIR,
  type ConversationFile,
  type ConversationSearchHit,
} from "./cave-conversations-types.ts";

// ── Content search (CHAT-D9-02) ──────────────────────────────────────────────
// "Where did we discuss X" — scan stored transcripts for a case-insensitive
// substring and return one hit per conversation with a snippet around the
// first match. Pure-ish + bounded: cheap text pre-filter before JSON.parse,
// oversized files skipped, corrupt files skipped, result count capped.

const SEARCH_DEFAULT_LIMIT = 30;
const SEARCH_MAX_FILE_BYTES = 2 * 1024 * 1024;
const SEARCH_SNIPPET_RADIUS = 40;

function searchSnippet(text: string, index: number, matchLength: number): string {
  const start = Math.max(0, index - SEARCH_SNIPPET_RADIUS);
  const end = Math.min(text.length, index + matchLength + SEARCH_SNIPPET_RADIUS);
  let excerpt = text.slice(start, end).replace(/\s+/g, " ").trim();
  if (start > 0) excerpt = `…${excerpt}`;
  if (end < text.length) excerpt = `${excerpt}…`;
  return excerpt;
}

// Bounded per-file projected text cache, keyed by absolute path and invalidated
// by mtime. Stores only display-projected turn strings (never raw ConversationFile
// ASTs, attachments, or duplicated raw JSON) under strict byte + entry + TTL caps
// so repeated searches stay fast without pinning hundreds of MiB of V8 heap.
type SearchProjectedTurn = { text: string; lower: string };
type ConvSearchIndexEntry = {
  mtimeMs: number;
  sessionId: string;
  title?: string;
  updatedAt: string;
  turns: SearchProjectedTurn[];
  estimatedBytes: number;
};

const SEARCH_CACHE_MAX_ENTRIES = 500;
const SEARCH_CACHE_MAX_BYTES = 16 * 1024 * 1024;
const SEARCH_CACHE_MAX_ENTRY_BYTES = 512 * 1024;
const SEARCH_CACHE_TTL_MS = 10 * 60 * 1000;
const SEARCH_READ_CONCURRENCY = 16;
const CONV_SEARCH_INDEX_PATH = path.join(
  /* turbopackIgnore: true */ caveHome(),
  "conversation-search-index.sqlite",
);
const CONV_SEARCH_TURN_SEP = "\u001E";
const CONV_SEARCH_SCHEMA_VERSION = 1;

const searchCache = new BoundedLruCache<string, ConvSearchIndexEntry>({
  maxEntries: SEARCH_CACHE_MAX_ENTRIES,
  maxBytes: SEARCH_CACHE_MAX_BYTES,
  maxEntryBytes: SEARCH_CACHE_MAX_ENTRY_BYTES,
  ttlMs: SEARCH_CACHE_TTL_MS,
  sizeOf: (entry) => entry.estimatedBytes,
});

type ConvSearchDbHandle = {
  exec(sql: string): void;
  prepare(sql: string): {
    all(...params: unknown[]): Record<string, unknown>[];
    get(...params: unknown[]): Record<string, unknown> | undefined;
    run(...params: unknown[]): unknown;
  };
  close(): void;
};

let convSearchDb: ConvSearchDbHandle | null = null;
let convSearchDbOpening: Promise<ConvSearchDbHandle | null> | null = null;
let convSearchMeta = new Map<string, { mtimeMs: number; size: number }>();

const CONV_SEARCH_SCHEMA = `
CREATE TABLE IF NOT EXISTS conv_search_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS conv_search_docs (
  file_name TEXT PRIMARY KEY,
  mtime_ms REAL NOT NULL,
  file_size INTEGER NOT NULL,
  session_id TEXT NOT NULL,
  title TEXT,
  updated_at TEXT NOT NULL,
  projected_text TEXT NOT NULL
);
CREATE VIRTUAL TABLE IF NOT EXISTS conv_search_fts USING fts5(
  projected_text,
  content='conv_search_docs',
  content_rowid='rowid',
  tokenize='trigram'
);
CREATE TRIGGER IF NOT EXISTS conv_search_ai AFTER INSERT ON conv_search_docs BEGIN
  INSERT INTO conv_search_fts(rowid, projected_text) VALUES (new.rowid, new.projected_text);
END;
CREATE TRIGGER IF NOT EXISTS conv_search_ad AFTER DELETE ON conv_search_docs BEGIN
  INSERT INTO conv_search_fts(conv_search_fts, rowid, projected_text) VALUES ('delete', old.rowid, old.projected_text);
END;
CREATE TRIGGER IF NOT EXISTS conv_search_au AFTER UPDATE OF projected_text ON conv_search_docs BEGIN
  INSERT INTO conv_search_fts(conv_search_fts, rowid, projected_text) VALUES ('delete', old.rowid, old.projected_text);
  INSERT INTO conv_search_fts(rowid, projected_text) VALUES (new.rowid, new.projected_text);
END;
`;

function resetConversationSearchIndex(): void {
  if (convSearchDb) {
    try {
      convSearchDb.close();
    } catch {
      /* ignore close errors */
    }
    convSearchDb = null;
  }
  convSearchDbOpening = null;
  convSearchMeta.clear();
  for (const suffix of ["", "-wal", "-shm"]) {
    try {
      unlinkSync(`${CONV_SEARCH_INDEX_PATH}${suffix}`);
    } catch {
      /* absent is the goal */
    }
  }
}

export function clearConversationSearchCaches(): void {
  searchCache.clear();
  resetConversationSearchIndex();
}

async function openConversationSearchDb(): Promise<ConvSearchDbHandle | null> {
  if (convSearchDb) return convSearchDb;
  if (convSearchDbOpening) return convSearchDbOpening;
  convSearchDbOpening = (async () => {
    try {
      const { DatabaseSync } = (await import("node:sqlite")) as unknown as {
        DatabaseSync: new (file: string) => ConvSearchDbHandle;
      };
      await mkdir(path.dirname(CONV_SEARCH_INDEX_PATH), { recursive: true });
      const openFresh = () => {
        const db = new DatabaseSync(CONV_SEARCH_INDEX_PATH);
        db.exec("PRAGMA journal_mode = WAL");
        db.exec("PRAGMA cache_size = -4000");
        db.exec(CONV_SEARCH_SCHEMA);
        const ver = db
          .prepare("SELECT value FROM conv_search_meta WHERE key = 'version'")
          .get() as { value?: string } | undefined;
        if (Number(ver?.value ?? 0) !== CONV_SEARCH_SCHEMA_VERSION) {
          db.exec("DELETE FROM conv_search_docs");
          db.prepare("INSERT OR REPLACE INTO conv_search_meta (key, value) VALUES ('version', ?)").run(
            String(CONV_SEARCH_SCHEMA_VERSION),
          );
        }
        return db;
      };
      let db: ConvSearchDbHandle;
      try {
        db = openFresh();
      } catch {
        for (const suffix of ["", "-wal", "-shm"]) {
          try {
            unlinkSync(`${CONV_SEARCH_INDEX_PATH}${suffix}`);
          } catch {
            /* ignore */
          }
        }
        db = openFresh();
      }
      const nextMeta = new Map<string, { mtimeMs: number; size: number }>();
      for (const row of db
        .prepare("SELECT file_name, mtime_ms, file_size FROM conv_search_docs")
        .all() as { file_name: string; mtime_ms: number; file_size: number }[]) {
        nextMeta.set(row.file_name, { mtimeMs: Number(row.mtime_ms), size: Number(row.file_size) });
      }
      convSearchMeta = nextMeta;
      convSearchDb = db;
      return db;
    } catch {
      return null;
    } finally {
      convSearchDbOpening = null;
    }
  })();
  return convSearchDbOpening;
}

export function getConversationSearchCacheStats(): { entries: number; bytes: number; maxBytes: number; maxEntries: number } {
  return {
    entries: searchCache.size,
    bytes: searchCache.bytes,
    maxBytes: SEARCH_CACHE_MAX_BYTES,
    maxEntries: SEARCH_CACHE_MAX_ENTRIES,
  };
}

function projectConversationForSearch(
  name: string,
  raw: string,
): { sessionId: string; title?: string; updatedAt: string; turnTexts: string[] } | null {
  let conv: ConversationFile | null = null;
  try {
    conv = JSON.parse(raw) as ConversationFile;
  } catch {
    return null;
  }
  if (!conv || !Array.isArray(conv.turns)) return null;
  const turnTexts: string[] = [];
  for (const turn of conv.turns) {
    const stored = typeof turn?.text === "string" ? turn.text : "";
    // Search what the transcript shows. Legacy reasoning tags are removed
    // from assistant turns on display, so their content is neither matched
    // nor quoted here.
    const text = turn?.role === "assistant"
      ? projectLegacyAssistantText(stored, Boolean(turn.cancelled || turn.isError))
      : stored;
    if (!text) continue;
    turnTexts.push(text);
  }
  return {
    sessionId:
      typeof conv.sessionId === "string" && conv.sessionId
        ? conv.sessionId
        : name.replace(/\.json$/, ""),
    ...(typeof conv.title === "string" && conv.title ? { title: conv.title } : {}),
    updatedAt: typeof conv.updatedAt === "string" ? conv.updatedAt : "",
    turnTexts,
  };
}

function buildSearchIndexEntry(name: string, mtimeMs: number, raw: string): ConvSearchIndexEntry | null {
  const projected = projectConversationForSearch(name, raw);
  if (!projected) return null;
  const turns: SearchProjectedTurn[] = [];
  let estimatedBytes = 256;
  for (const text of projected.turnTexts) {
    const lower = text.toLowerCase();
    turns.push({ text, lower });
    // UTF-16 JS string estimate for both text and lower (~4 bytes per code unit).
    estimatedBytes += text.length * 4 + 32;
  }
  return {
    mtimeMs,
    sessionId: projected.sessionId,
    ...(projected.title ? { title: projected.title } : {}),
    updatedAt: projected.updatedAt,
    turns,
    estimatedBytes,
  };
}

function matchTurnsForQuery(
  turnTexts: string[],
  q: string,
  qLower: string,
): { matchCount: number; snippet: string } {
  let matchCount = 0;
  let snippet = "";
  for (const text of turnTexts) {
    const lower = text.toLowerCase();
    let idx = lower.indexOf(qLower);
    if (idx < 0) continue;
    if (!snippet) snippet = searchSnippet(text, idx, q.length);
    while (idx >= 0) {
      matchCount += 1;
      idx = lower.indexOf(qLower, idx + qLower.length);
    }
  }
  return { matchCount, snippet };
}

async function searchConversationsWithSqlite(
  db: ConvSearchDbHandle,
  jsonNames: string[],
  q: string,
  qLower: string,
  limit: number,
  maxFileBytes: number,
): Promise<ConversationSearchHit[]> {
  const liveNames = new Set(jsonNames);
  const removedNames: string[] = [];
  for (const name of convSearchMeta.keys()) {
    if (!liveNames.has(name)) removedNames.push(name);
  }

  type PendingUpsert = {
    fileName: string;
    mtimeMs: number;
    fileSize: number;
    sessionId: string;
    title: string | null;
    updatedAt: string;
    projectedText: string;
  };
  const pendingUpserts: PendingUpsert[] = [];
  const invalidNames: string[] = [];

  let cursor = 0;
  const workerCount = Math.min(SEARCH_READ_CONCURRENCY, jsonNames.length);
  async function syncWorker(): Promise<void> {
    while (cursor < jsonNames.length) {
      const name = jsonNames[cursor++];
      try {
        const file = path.join(/* turbopackIgnore: true */ CONV_DIR, name);
        const info = await stat(file);
        const cached = convSearchMeta.get(name);
        if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
          continue;
        }
        if (info.size > SEARCH_MAX_FILE_BYTES) {
          // Record oversized file metadata with empty projected text so future
          // searches skip re-reading it unless modified.
          pendingUpserts.push({
            fileName: name,
            mtimeMs: info.mtimeMs,
            fileSize: info.size,
            sessionId: name.replace(/\.json$/, ""),
            title: null,
            updatedAt: "",
            projectedText: "",
          });
          continue;
        }
        const raw = await readFile(file, "utf8");
        const projected = projectConversationForSearch(name, raw);
        if (!projected) {
          invalidNames.push(name);
          continue;
        }
        pendingUpserts.push({
          fileName: name,
          mtimeMs: info.mtimeMs,
          fileSize: info.size,
          sessionId: projected.sessionId,
          title: projected.title ?? null,
          updatedAt: projected.updatedAt,
          projectedText: projected.turnTexts.join(CONV_SEARCH_TURN_SEP),
        });
      } catch {
        invalidNames.push(name);
      }
    }
  }

  if (workerCount > 0) {
    await Promise.all(Array.from({ length: workerCount }, () => syncWorker()));
  }

  if (removedNames.length > 0 || invalidNames.length > 0 || pendingUpserts.length > 0) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const del = db.prepare("DELETE FROM conv_search_docs WHERE file_name = ?");
      for (const name of removedNames) {
        del.run(name);
        convSearchMeta.delete(name);
      }
      for (const name of invalidNames) {
        del.run(name);
        convSearchMeta.delete(name);
      }
      const upsert = db.prepare(
        `INSERT INTO conv_search_docs (
           file_name, mtime_ms, file_size, session_id, title, updated_at, projected_text
         ) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(file_name) DO UPDATE SET
           mtime_ms = excluded.mtime_ms,
           file_size = excluded.file_size,
           session_id = excluded.session_id,
           title = excluded.title,
           updated_at = excluded.updated_at,
           projected_text = excluded.projected_text`,
      );
      for (const row of pendingUpserts) {
        upsert.run(
          row.fileName,
          row.mtimeMs,
          row.fileSize,
          row.sessionId,
          row.title,
          row.updatedAt,
          row.projectedText,
        );
        convSearchMeta.set(row.fileName, { mtimeMs: row.mtimeMs, size: row.fileSize });
      }
      db.exec("COMMIT");
      if (pendingUpserts.length + removedNames.length + invalidNames.length >= 100) {
        db.exec("PRAGMA shrink_memory");
      }
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  let candidateRows: Record<string, unknown>[];
  if (q.length >= 3) {
    const escaped = `"${q.replaceAll('"', '""')}"`;
    candidateRows = db
      .prepare(
        `SELECT d.session_id, d.title, d.updated_at, d.projected_text
         FROM conv_search_fts f
         JOIN conv_search_docs d ON d.rowid = f.rowid
         WHERE conv_search_fts MATCH ? AND d.file_size <= ?`,
      )
      .all(escaped, maxFileBytes);
  } else {
    candidateRows = db
      .prepare(
        `SELECT session_id, title, updated_at, projected_text
         FROM conv_search_docs
         WHERE file_size <= ? AND instr(lower(projected_text), ?) > 0`,
      )
      .all(maxFileBytes, qLower);
  }

  const hits: Array<ConversationSearchHit & { updatedAt: string }> = [];
  for (const row of candidateRows) {
    const projectedText = typeof row.projected_text === "string" ? row.projected_text : "";
    if (!projectedText) continue;
    const { matchCount, snippet } = matchTurnsForQuery(
      projectedText.split(CONV_SEARCH_TURN_SEP),
      q,
      qLower,
    );
    if (matchCount === 0) continue;
    hits.push({
      sessionId: String(row.session_id ?? ""),
      ...(typeof row.title === "string" && row.title ? { title: row.title } : {}),
      snippet,
      matchCount,
      updatedAt: String(row.updated_at ?? ""),
    });
  }

  hits.sort((a, b) => {
    if (a.updatedAt < b.updatedAt) return 1;
    if (a.updatedAt > b.updatedAt) return -1;
    return a.sessionId.localeCompare(b.sessionId);
  });
  return hits.slice(0, limit).map(({ updatedAt: _updatedAt, ...hit }) => hit);
}

export async function searchConversations(
  query: string,
  opts: { limit?: number; maxFileBytes?: number } = {},
): Promise<ConversationSearchHit[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const qLower = q.toLowerCase();
  const limit = Math.max(1, opts.limit ?? SEARCH_DEFAULT_LIMIT);
  const maxFileBytes = opts.maxFileBytes ?? SEARCH_MAX_FILE_BYTES;

  let entries: string[];
  try {
    entries = await readdir(CONV_DIR);
  } catch {
    return [];
  }

  const jsonNames = entries.filter((n) => n.endsWith(".json"));
  const db = await openConversationSearchDb();
  if (db) {
    try {
      return await searchConversationsWithSqlite(db, jsonNames, q, qLower, limit, maxFileBytes);
    } catch {
      resetConversationSearchIndex();
    }
  }

  // Fallback path if SQLite is unavailable: bounded in-memory LRU scan.
  if (searchCache.size > 0) {
    const live = new Set(
      jsonNames.map((n) => path.join(/* turbopackIgnore: true */ CONV_DIR, n)),
    );
    for (const key of [...searchCache.keys()]) if (!live.has(key)) searchCache.delete(key);
  }

  const hits: Array<ConversationSearchHit & { updatedAt: string }> = [];
  let cursor = 0;
  const workerCount = Math.min(SEARCH_READ_CONCURRENCY, jsonNames.length);

  async function scanWorker(): Promise<void> {
    while (cursor < jsonNames.length) {
      const name = jsonNames[cursor++];
      try {
        const file = path.join(/* turbopackIgnore: true */ CONV_DIR, name);
        const info = await stat(file);
        if (info.size > maxFileBytes) {
          searchCache.delete(file); // too big now — don't keep a stale entry
          continue;
        }
        const now = Date.now();
        let entry = searchCache.getCached(file, now);
        if (!entry || entry.mtimeMs !== info.mtimeMs) {
          const raw = await readFile(file, "utf8");
          if (!raw.toLowerCase().includes(qLower)) continue;
          const built = buildSearchIndexEntry(name, info.mtimeMs, raw);
          if (!built) {
            searchCache.delete(file);
            continue;
          }
          entry = built;
          searchCache.setCached(file, entry, now);
        }
        let matchCount = 0;
        let snippet = "";
        for (const turn of entry.turns) {
          let idx = turn.lower.indexOf(qLower);
          if (idx < 0) continue;
          if (!snippet) snippet = searchSnippet(turn.text, idx, q.length);
          while (idx >= 0) {
            matchCount += 1;
            idx = turn.lower.indexOf(qLower, idx + qLower.length);
          }
        }
        if (matchCount === 0) continue;
        hits.push({
          sessionId: entry.sessionId,
          ...(entry.title ? { title: entry.title } : {}),
          snippet,
          matchCount,
          updatedAt: entry.updatedAt,
        });
      } catch {
        /* corrupt or unreadable file — skip */
      }
    }
  }

  if (workerCount > 0) {
    await Promise.all(Array.from({ length: workerCount }, () => scanWorker()));
  }

  hits.sort((a, b) => {
    if (a.updatedAt < b.updatedAt) return 1;
    if (a.updatedAt > b.updatedAt) return -1;
    return a.sessionId.localeCompare(b.sessionId);
  });
  return hits.slice(0, limit).map(({ updatedAt: _updatedAt, ...hit }) => hit);
}
