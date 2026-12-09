import { readFile } from "node:fs/promises";
import { waitFor } from "./wait-for.ts";

export async function readFixtureJsonLines(file: string): Promise<unknown[]> {
  try {
    return (await readFile(file, "utf8")).trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
  } catch {
    return [];
  }
}

export function waitForFixtureMarker(file: string): Promise<void> {
  return waitFor(
    () => readFile(file).then(() => true, () => false),
    { timeoutMs: 5_000, intervalMs: 25, describe: `fixture marker ${file}` },
  );
}
