import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const STATE_DIR = fileURLToPath(
  new URL("../../apps/ios/CovenCave/CovenCave/State", import.meta.url),
);

/**
 * Reads AppModel.swift together with all AppModel+*.swift domain extension
 * files in stable order for iOS source-contract tests.
 */
export function readIosAppModelSource() {
  const extensions = readdirSync(STATE_DIR)
    .filter((name) => name.startsWith("AppModel+") && name.endsWith(".swift"))
    .sort();
  return ["AppModel.swift", ...extensions]
    .map((name) => readFileSync(path.join(STATE_DIR, name), "utf8"))
    .join("\n");
}
