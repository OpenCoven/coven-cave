import { realpath, stat } from "node:fs/promises";
import path from "node:path";

/**
 * Identify the exact program a launch would run: its real path, size, times and
 * inode, plus the same for any file among its fixed arguments. An update or a
 * swapped binary changes the value. Null means it can't be identified yet, which
 * includes a file written in the last two seconds.
 */
export async function resolveExecutableStatIdentity(
  command: string,
  env: NodeJS.ProcessEnv,
  fixedArgs: readonly string[] = [],
): Promise<string | null> {
  try {
    const hasSep = command.includes("/") || command.includes("\\");
    let candidate: string | null = null;
    if (hasSep) {
      candidate = command;
    } else {
      const pathValue = env.PATH ?? env.Path ?? "";
      for (const dir of pathValue.split(path.delimiter)) {
        if (!dir) continue;
        const probePath = path.join(/* turbopackIgnore: true */ dir, command);
        try {
          const st = await stat(/* turbopackIgnore: true */ probePath);
          if (st.isFile()) {
            candidate = probePath;
            break;
          }
        } catch {
          /* continue searching PATH */
        }
      }
    }
    if (!candidate) return null;
    const resolved = await realpath(/* turbopackIgnore: true */ candidate);
    const info = await stat(/* turbopackIgnore: true */ resolved);
    if (!info.isFile()) return null;
    const now = Date.now();
    if (now - info.mtimeMs < 2_000) return null;
    const parts = [`${resolved}\0${info.size}\0${info.mtimeMs}\0${info.ctimeMs}\0${info.ino}`];
    for (const arg of fixedArgs) {
      if (arg.includes("/") || arg.includes("\\")) {
        try {
          const argReal = await realpath(/* turbopackIgnore: true */ arg);
          const argStat = await stat(/* turbopackIgnore: true */ argReal);
          if (argStat.isFile()) {
            if (now - argStat.mtimeMs < 2_000) return null;
            parts.push(`${argReal}\0${argStat.size}\0${argStat.mtimeMs}\0${argStat.ctimeMs}\0${argStat.ino}`);
            continue;
          }
        } catch {
          /* non-file arg */
        }
      }
      parts.push(arg);
    }
    return parts.join("\0");
  } catch {
    return null;
  }
}
