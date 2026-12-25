"use client";

import { useState } from "react";

import { FamiliarDailyNotes } from "@/components/familiar-daily-notes";
import { FamiliarsMemoryView } from "@/components/familiars-memory-view";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import type { ResolvedFamiliar } from "@/lib/familiar-resolve";
import type { Familiar } from "@/lib/types";

type Props = {
  familiar: ResolvedFamiliar;
  allFamiliars: Familiar[];
};

export function FamiliarStudioMemoryTab({
  familiar,
  allFamiliars,
}: Props) {
  const [noteOpen, setNoteOpen] = useState(false);

  return (
    <>
      <div className="familiar-studio-memory">
        <FamiliarsMemoryView
          familiars={allFamiliars}
          activeFamiliar={familiar}
          lockToFamiliar
          embedded
          actions={(
            <Button variant="secondary" size="sm" leadingIcon="ph:plus" onClick={() => setNoteOpen(true)}>
              Add note
            </Button>
          )}
        />
      </div>

      <Modal
        open={noteOpen}
        wide
        onClose={() => setNoteOpen(false)}
        breadcrumb={["Familiars", familiar.display_name, "Add note"]}
        footerActions={(
          <Button variant="secondary" onClick={() => setNoteOpen(false)}>
            Close
          </Button>
        )}
      >
        <div className="familiar-studio-note-editor">
          <FamiliarDailyNotes familiar={familiar} />
        </div>
      </Modal>
    </>
  );
}
