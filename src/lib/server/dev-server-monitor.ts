import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";

/**
 * Development-only warnings for memory the heap monitor cannot see (#7233).
 *
 * Turbopack's memory is native, so the V8 heap looks normal while it grows, and
 * the system swaps it out, so resident memory looks normal too: a server with a
 * 150 GB footprint reported 4 GB resident. Turbopack also keeps memory for every
 * live-reload connection, so a page stuck reconnecting is worth naming.
 */

const MB = 1024 ** 2;
const GB = 1024 ** 3;

/** A fresh server uses 3-5 GB and its JavaScript heap stops at 4 GB. */
const TOTAL_WARN_BYTES = 12 * GB;
/** One page opens one connection. Next retries 25 times before it reloads. */
const RECONNECT_WARN_COUNT = 30;
const MAX_TRACKED_PAGES = 500;
const MAX_BROWSER_LENGTH = 160;

const execFileAsync = promisify(execFile);

/** `footprint -p <pid>` on macOS counts swapped and compressed memory. */
export function parseFootprint(output: string): number | null {
  const match = /\bFootprint:\s*([\d.]+)\s*(KB|MB|GB)\b/.exec(output);
  if (!match) return null;
  const unit = match[2] === "GB" ? GB : match[2] === "MB" ? MB : 1024;
  return Number(match[1]) * unit;
}

/** `/proc/<pid>/status` on Linux reports resident and swapped memory apart. */
export function parseProcStatus(status: string): number | null {
  const resident = Number(/^VmRSS:\s*(\d+) kB/m.exec(status)?.[1] ?? 0);
  const swapped = Number(/^VmSwap:\s*(\d+) kB/m.exec(status)?.[1] ?? 0);
  return (resident + swapped) * 1024 || null;
}

export async function readTotalMemory(): Promise<number | null> {
  try {
    if (process.platform === "darwin") {
      const { stdout } = await execFileAsync("/usr/bin/footprint", ["-p", String(process.pid)], {
        timeout: 20_000,
        windowsHide: true,
      });
      return parseFootprint(stdout);
    }
    if (process.platform === "linux") return parseProcStatus(await readFile("/proc/self/status", "utf8"));
  } catch {
    // Fall back to resident memory: a low reading only delays the warning.
  }
  return process.memoryUsage().rss;
}

const gb = (bytes: number): string => `${(bytes / GB).toFixed(1)} GB`;

type DevServerMonitorOptions = {
  readTotal?: () => Promise<number | null>;
  heapUsed?: () => number;
  warn?: (line: string) => void;
};

export function createDevServerMonitor({
  readTotal = readTotalMemory,
  heapUsed = () => process.memoryUsage().heapUsed,
  warn = (line) => console.warn(line),
}: DevServerMonitorOptions = {}) {
  // Keyed by Next's per-document request id, so reloading a page many times is
  // not mistaken for one page reconnecting.
  let pages = new Map<string, { connections: number; browser: string }>();

  return {
    noteLiveReload(pageId: string, browser: string | undefined): void {
      const page = pages.get(pageId);
      if (page) page.connections += 1;
      else if (pages.size < MAX_TRACKED_PAGES) pages.set(pageId, { connections: 1, browser: browser ?? "unknown" });
    },

    trackedPages: (): number => pages.size,

    async check(): Promise<void> {
      const looping = [...pages.values()].filter((page) => page.connections >= RECONNECT_WARN_COUNT);
      pages = new Map();
      for (const { connections, browser } of looping) {
        warn(
          `[dev-monitor] One page opened ${connections} live-reload connections since the last check. ` +
            `Each one uses memory that is never freed. Reload or close that tab. ` +
            `Browser: ${JSON.stringify(browser.slice(0, MAX_BROWSER_LENGTH))}`,
        );
      }

      const total = await readTotal();
      if (total === null || total < TOTAL_WARN_BYTES) return;
      warn(
        `[dev-monitor] This development server is using ${gb(total)} of memory, including swapped memory ` +
          `(JavaScript ${gb(heapUsed())}). It gets slower as this grows. Restart it to free the memory.`,
      );
    },
  };
}
