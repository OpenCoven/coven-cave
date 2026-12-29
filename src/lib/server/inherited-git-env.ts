/**
 * Git settings Cave must not inherit from whatever started it (#6303).
 *
 * Git exports these inside a hook, an alias or `git rebase --exec`. With
 * `GIT_DIR` set, every Git call in Cave would read and change that repository
 * instead of the project it was started in, and a config override would change
 * how each of them behaves. Cave always names the folder it means, so none of
 * them is ever wanted. A person's own setup (their config file, SSH command,
 * name and editor) is not in the list.
 */

/** `git rev-parse --local-env-vars`: everything Git ties to one repository. */
const REPOSITORY_VARIABLES = new Set([
  "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_COMMON_DIR", "GIT_CONFIG", "GIT_CONFIG_COUNT",
  "GIT_CONFIG_PARAMETERS", "GIT_DIR", "GIT_GRAFT_FILE", "GIT_IMPLICIT_WORK_TREE",
  "GIT_INDEX_FILE", "GIT_NO_REPLACE_OBJECTS", "GIT_OBJECT_DIRECTORY", "GIT_PREFIX",
  "GIT_REPLACE_REF_BASE", "GIT_SHALLOW_FILE", "GIT_WORK_TREE",
]);
/** The settings `GIT_CONFIG_COUNT` counts. */
const CONFIG_OVERRIDE = /^GIT_CONFIG_(?:KEY|VALUE)_\d+$/;

/** Removes them from `env` in place, and returns the names it removed. */
export function dropInheritedGitEnv(env: Record<string, string | undefined>): string[] {
  const dropped = Object.keys(env).filter((key) => {
    const name = key.toUpperCase();
    return REPOSITORY_VARIABLES.has(name) || CONFIG_OVERRIDE.test(name);
  });
  for (const key of dropped) delete env[key];
  return dropped;
}
