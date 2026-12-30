export const PROJECT_ROOT_OUTSIDE_ALLOWED_WORKSPACE_CODE =
  "PROJECT_ROOT_OUTSIDE_ALLOWED_WORKSPACE";

/** This device's own check that a person is there, or null when Cave has none. */
export function folderConfirmationMethod(platform: NodeJS.Platform): "Touch ID" | "Windows Hello" | null {
  return platform === "darwin" ? "Touch ID" : platform === "win32" ? "Windows Hello" : null;
}

/** Why that check couldn't be offered. Finishes with ", so the folder can’t be …". */
export function folderConfirmationMissing(platform: NodeJS.Platform): string {
  if (platform === "win32") return "Windows Hello isn’t set up on this computer";
  if (platform === "darwin") return "Touch ID isn’t available on this device";
  return "Cave can’t check that it’s you on this computer";
}

/** No prompt can appear on this device, so folder pins cannot change here. */
export const PROJECT_FOLDER_AUTHENTICATION_UNAVAILABLE_CODE =
  "project_folder_authentication_unavailable";

export const PROJECT_ROOT_WORKSPACE_HELP =
  "Project folders can live anywhere on this computer — any folder works except your home folder itself or the top of a drive.";

export const PROJECT_ROOT_OUTSIDE_ALLOWED_WORKSPACE_ERROR =
  "Choose a specific folder for this project — your home folder itself or the top of a drive can't be a project root.";

/** True when a project creation/grant failure carries the out-of-workspace code. */
export function isProjectRootOutsideAllowedWorkspace(code: string | null | undefined): boolean {
  return code === PROJECT_ROOT_OUTSIDE_ALLOWED_WORKSPACE_CODE;
}
