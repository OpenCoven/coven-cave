"use client";

/**
 * Compact inline "Connect Asana" form — POSTs the PAT to /api/asana/pat and
 * reports back. Extracted from board-inspector's attach section so the Queue's
 * Asana strip can offer the same reconnect path when a stored token is
 * rejected (cave-d6zq) instead of dead-ending.
 */

import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import { Input as CovenInput } from "@opencoven/ui/components/ui/input";
import { useState } from "react";
import { Icon } from "@/lib/icon";
import { openExternalUrl } from "@/lib/open-external";

export const ASANA_PAT_URL = "https://app.asana.com/0/my-apps";

export function InlineAsanaPATSetup({ onSaved }: { onSaved: () => void }) {
  const [pat, setPat] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (saving) return;
    const trimmed = pat.trim();
    if (!trimmed) { setError("Enter an Asana personal access token."); return; }
    setSaving(true); setError(null);
    try {
      const res = await fetch("/api/asana/pat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pat: trimmed }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) { setError(data?.error ?? "Failed to save."); return; }
      onSaved();
    } catch { setError("Network error — please try again."); }
    finally { setSaving(false); }
  }

  return (
    <div className="[padding:10px_10px_var(--space-2)]! [display:flex]! [flex-direction:column]! [gap:var(--space-2)]!">
      <div className="[display:flex]! [align-items:center]! [gap:6px]! [margin-bottom:2px]!">
        <Icon name="ph:check-circle" width={14} className="text-[var(--text-muted)]" />
        <span className="[font-size:var(--text-xs)]! [font-weight:600]! [color:var(--text-secondary)]!">Connect Asana</span>
      </div>
      <div className="[display:flex]! [flex-direction:column]! [gap:var(--space-1)]!">
        <label className="[font-size:var(--text-2xs)]! [color:var(--text-muted)]! [font-weight:500]!">Personal Access Token</label>
        <CovenInput density="compact" aria-label="Personal access token" type="password" value={pat} onChange={(e) => setPat(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void save()} placeholder="1/1234…:abcd…" />
      </div>
      {error && <p className="[font-size:var(--text-2xs)]! [color:var(--color-danger)]! [margin:0]!">{error}</p>}
      <div className="[display:flex]! [align-items:center]! [justify-content:space-between]! [margin-top:2px]!">
        <CovenButton variant="link" density="compact" type="button" onClick={() => void openExternalUrl(ASANA_PAT_URL)}>
          Generate token →
        </CovenButton>
        <CovenButton variant="presence" density="compact" type="button" disabled={!pat.trim() || saving} onClick={() => void save()}>
          {saving ? "Verifying…" : "Save"}
        </CovenButton>
      </div>
    </div>
  );
}
