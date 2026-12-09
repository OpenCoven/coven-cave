import { chmodSync, closeSync, existsSync, lstatSync, mkdirSync, openSync, type Stats } from "node:fs";

const DIRECTORY_MODE = 0o700;
const FILE_MODE = 0o600;

export function createResearchIndexFileAccess(
  indexKind: "lexical" | "semantic",
  PathError: new (code: "unsafe-path", message: string) => Error,
) {
  function assertOwner(metadata: { uid?: number }, label: string): void {
    if (process.platform === "win32" || typeof process.getuid !== "function") return;
    if (metadata.uid !== process.getuid()) {
      throw new PathError("unsafe-path", `${label} is not owned by the current user`);
    }
  }

  function assertPrivateDirectory(metadata: Stats, label: string): void {
    if (!metadata.isDirectory() || metadata.isSymbolicLink()) {
      throw new PathError("unsafe-path", `${label} is unsafe`);
    }
    assertOwner(metadata, label);
    if (process.platform !== "win32" && (metadata.mode & 0o777) !== DIRECTORY_MODE) {
      throw new PathError("unsafe-path", `${label} must be private`);
    }
  }

  function ensureDirectory(directory: string): void {
    mkdirSync(directory, { recursive: true, mode: DIRECTORY_MODE });
    assertPrivateDirectory(lstatSync(directory), `${indexKind} index directory`);
  }

  function assertPrivateFileIdentity(metadata: Stats, label: string): void {
    if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.nlink !== 1) {
      throw new PathError("unsafe-path", `${label} is unsafe`);
    }
    assertOwner(metadata, label);
  }

  function ensurePrivateFile(file: string): boolean {
    if (!existsSync(file)) {
      closeSync(openSync(file, "wx", FILE_MODE));
      return true;
    }
    const metadata = lstatSync(file);
    const label = `${indexKind} index file`;
    assertPrivateFileIdentity(metadata, label);
    if (process.platform !== "win32" && (metadata.mode & 0o777) !== FILE_MODE) {
      throw new PathError("unsafe-path", `${label} must be private`);
    }
    return false;
  }

  function hardenSqliteFiles(file: string, safetyCheck: () => void = () => {}): void {
    for (const candidate of [file, `${file}-wal`, `${file}-shm`]) {
      safetyCheck();
      if (!existsSync(/* turbopackIgnore: true */ candidate)) continue;
      const metadata = lstatSync(/* turbopackIgnore: true */ candidate);
      assertPrivateFileIdentity(metadata, `${indexKind} SQLite sidecar`);
      if (process.platform !== "win32" && (metadata.mode & 0o777) !== FILE_MODE) {
        safetyCheck();
        chmodSync(/* turbopackIgnore: true */ candidate, FILE_MODE);
      }
    }
  }

  return { assertOwner, assertPrivateDirectory, ensureDirectory, ensurePrivateFile, hardenSqliteFiles };
}
