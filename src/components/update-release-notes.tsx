"use client";

import { disclosureCount, Disclosure, DisclosureSection } from "@/components/ui/disclosure";
import "@/styles/update-release-notes.css";

/** Release text is untrusted. React escapes it; no HTML/Markdown execution. */
export function ReleaseNotesText({ notes }: { notes: string }) {
  return <div className="update-release-notes__text" tabIndex={0} role="region" aria-label="Release notes">{notes}</div>;
}

export function UpdateReleaseNotes({ notes }: { notes?: string }) {
  if (typeof notes !== "string" || !notes.trim()) return null;
  return (
    <Disclosure className="update-release-notes" summary="Release notes" preview={disclosureCount(notes.trimEnd().split("\n").length, "line")}>
      <DisclosureSection>
        <ReleaseNotesText notes={notes} />
      </DisclosureSection>
    </Disclosure>
  );
}
