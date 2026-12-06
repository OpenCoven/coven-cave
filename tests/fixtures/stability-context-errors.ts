export type ContextErrorEvidence = { phase: string; url: string | null; name: string; message: string };

export function isOpaqueFixtureBootstrapError(error: ContextErrorEvidence): boolean {
  return error.phase === "before-origin" && error.url === "about:blank" && error.name === "SecurityError" &&
    error.message === "Failed to read the 'localStorage' property from 'Window': Access is denied for this document.";
}
