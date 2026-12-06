import { constants, mkdirSync, lstatSync, realpathSync, openSync, closeSync, fstatSync, readFileSync, writeSync, fsyncSync } from "node:fs";
import path from "node:path";
import { digestEvidence } from "./evidence.mjs";
import { refuse } from "./git.mjs";

// This is local crash evidence, not an authorization token. Hold the maintenance
// fence while using it. Hash chaining detects accidental edits/truncated writes;
// it does not authenticate a hostile writer with the same filesystem authority.
export function openJournal(manifest, { create = true } = {}) {
  if (!/^[a-f0-9]{64}$/.test(manifest.digest ?? "") || realpathSync(manifest.commonDir) !== manifest.commonDir) refuse("journal-scope-invalid", "Journal requires an exact canonical proposal identity.");
  const container = path.join(manifest.commonDir, "coven-lifecycle");
  if (create) try { mkdirSync(container, { mode: 0o700 }); } catch (error) { if (error.code !== "EEXIST") throw error; }
  const parentInfo = lstatSync(container);
  if (!parentInfo.isDirectory() || realpathSync(container) !== container || (parentInfo.mode & 0o022) || (process.getuid && parentInfo.uid !== process.getuid())) refuse("journal-parent-unsafe", "Lifecycle container is symbolic, foreign or writable by other users.");
  const directory = path.join(container, "journals");
  if (create) try { mkdirSync(directory, { mode: 0o700 }); } catch (error) { if (error.code !== "EEXIST") throw error; }
  const dir = lstatSync(directory);
  if (!dir.isDirectory() || realpathSync(directory) !== directory || (dir.mode & 0o077) || (process.getuid && dir.uid !== process.getuid()) || manifest.candidates.some(unit => directory === unit.path || directory.startsWith(`${unit.path}${path.sep}`))) refuse("journal-directory-unsafe", "Journal directory is unsafe or inside a candidate.");
  const file = path.join(directory, `${manifest.digest}.jsonl`);
  const fd = openSync(file, constants.O_RDWR | constants.O_APPEND | (create ? constants.O_CREAT : 0) | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0), 0o600);
  let events = [], hash = manifest.digest, original, expectedRaw;
  try {
    const info = fstatSync(fd);
    original = info;
    if (!info.isFile() || info.nlink !== 1 || (info.mode & 0o077) || (process.getuid && info.uid !== process.getuid()) || info.size > 32 * 1024 * 1024) refuse("journal-file-unsafe", "Journal is not one bounded private regular file.");
    const raw = readFileSync(fd, "utf8");
    expectedRaw = Buffer.from(raw);
    if (raw && !raw.endsWith("\n")) refuse("journal-incomplete", "Journal has an interrupted record; inspect the mutation before recovery.");
    for (const line of raw.split("\n").filter(Boolean)) {
      let record;
      try { record = JSON.parse(line); } catch { refuse("journal-malformed", "Journal record is malformed."); }
      if (record.sequence !== events.length || record.previous !== hash || record.manifest !== manifest.digest || record.hash !== digestEvidence([record.sequence, record.previous, record.manifest, record.event]) || !record.event || typeof record.event.phase !== "string") refuse("journal-chain-invalid", "Journal chain no longer matches the exact proposal.");
      hash = record.hash; events.push(record.event);
    }
  } finally { closeSync(fd); }
  return {
    path: file, events,
    append(event) {
      const record = { sequence: events.length, previous: hash, manifest: manifest.digest, event };
      record.hash = digestEvidence([record.sequence, record.previous, record.manifest, event]);
      const data = Buffer.from(`${JSON.stringify(record)}\n`);
      const writer = openSync(file, constants.O_RDWR | constants.O_APPEND | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
      try {
        const info = fstatSync(writer), named = lstatSync(file);
        if (!info.isFile() || info.nlink !== 1 || info.ino !== named.ino || info.dev !== named.dev || info.ino !== original.ino || info.dev !== original.dev || info.size !== expectedRaw.length || info.size + data.length > 32 * 1024 * 1024 || (info.mode & 0o077) || realpathSync(directory) !== directory || lstatSync(directory).ino !== dir.ino || !readFileSync(writer).equals(expectedRaw)) refuse("journal-file-drift", "Journal identity or history changed before recording a transaction.");
        if (writeSync(writer, data) !== data.length) refuse("journal-short-write", "Journal record was interrupted; stop the batch.");
        fsyncSync(writer);
      } finally { closeSync(writer); }
      const parent = openSync(directory, constants.O_RDONLY);
      try { fsyncSync(parent); } finally { closeSync(parent); }
      hash = record.hash; events.push(event);
      expectedRaw = Buffer.concat([expectedRaw, data]);
    },
  };
}
