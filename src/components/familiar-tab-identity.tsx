"use client";

/**
 * FamiliarIdentitySection — the Identity tab of the chat surface's Familiar
 * view (skills-page design handoff, cave-moig).
 *
 * About and Roles span the profile. Runtime and Voice share a row when
 * space permits. Contract files are listed, not folded away. Every fact
 * shown is a real field from the section model — the design mock's "Summoned"
 * and lifetime session-count facts have no backing field on the Familiar
 * record, so they are deliberately omitted rather than fabricated.
 *
 * The Identity contract card is honest about scanning: it fetches the real
 * adherence report (GET /api/familiars/{id}/contract — SOUL.md / IDENTITY.md /
 * ward.toml / MEMORY.md presence plus the v0.1.0 five-property check) and only
 * renders per-file rows once that response lands. No file is ever shown as if
 * scanned when it wasn't.
 */

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { DisclosurePanel } from "@/components/ui/disclosure";
import { Card } from "@opencoven/ui/components/ui/card";
import { Button } from "@/components/ui/button";
import { RuntimeLogo } from "@/components/runtime-logo";
import { Icon, type IconName } from "@/lib/icon";
import type { FamiliarSectionData } from "@/lib/familiar-tab-section-model";
import type { ContractReport } from "@/lib/familiar-contract";
import type { RoleEntry } from "@/app/api/roles/route";
import { relativeTime } from "@/lib/relative-time";
import { getVoiceProvider } from "@/lib/voice/registry";
import { openFamiliarStudioSettingsTab } from "@/lib/familiar-studio-context";
import { navigateFamiliarSurface } from "@/lib/familiar-surface-navigation";
import "@/styles/familiar-tab-identity.css";

// ── Identity contract fetch ──────────────────────────────────────────────────

type ContractFileKey = "soul" | "identity" | "ward" | "memory";

/** Shape of GET /api/familiars/{id}/contract (route.ts). */
type ContractPayload = {
  ok: boolean;
  present?: Record<ContractFileKey, boolean>;
  report?: ContractReport;
};

type ContractState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; present: Record<ContractFileKey, boolean>; report: ContractReport };

/** The four identity files the contract checker actually reads (the design
 *  mock's `memory/` row is really MEMORY.md in the v0.1.0 convention). */
const CONTRACT_FILES: Array<{ key: ContractFileKey; name: string; blurb: string }> = [
  { key: "soul", name: "SOUL.md", blurb: "Voice, temperament, and reasoning style" },
  { key: "identity", name: "IDENTITY.md", blurb: "Name, pronouns, avatar, and the public bio" },
  { key: "ward", name: "ward.toml", blurb: "Workspace access and boundaries" },
  { key: "memory", name: "MEMORY.md", blurb: "Long-term observations and preferences" },
];

function useFamiliarContract(familiarId: string): ContractState {
  const [state, setState] = useState<ContractState>({ status: "loading" });

  useEffect(() => {
    let alive = true;
    setState({ status: "loading" });
    void fetch(`/api/familiars/${encodeURIComponent(familiarId)}/contract`, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error(res.statusText);
        return (await res.json()) as ContractPayload;
      })
      .then((json) => {
        if (!alive) return;
        if (json.ok && json.present && json.report) {
          setState({ status: "ready", present: json.present, report: json.report });
        } else {
          setState({ status: "error" });
        }
      })
      .catch(() => {
        if (alive) setState({ status: "error" });
      });
    return () => {
      alive = false;
    };
  }, [familiarId]);

  return state;
}

// ── Shared bits ──────────────────────────────────────────────────────────────

function CardTitle({ children, icon, mark }: { children: ReactNode; icon: IconName; mark?: ReactNode }) {
  return (
    <h2 className="familiar-identity__title familiar-tab__card-title">
      <span className="familiar-tab__tile" aria-hidden>{mark ?? <Icon name={icon} width={16} />}</span>
      {children}
    </h2>
  );
}

function Fact({ label, value, mono, title }: { label: string; value: string; mono?: boolean; title?: string }) {
  return (
    <li>
      <span className="familiar-tab__fact-label">{label}</span>
      <span
        className={mono ? "familiar-identity__value font-mono" : "familiar-identity__value"}
        title={title}
      >
        {value}
      </span>
    </li>
  );
}

function QuietCta({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button variant="ghost" size="sm" onClick={onClick}>
      {label}
    </Button>
  );
}

// ── Cards ────────────────────────────────────────────────────────────────────

function AboutCard({ data }: { data: FamiliarSectionData }) {
  const { familiar } = data;
  const lastSeen = familiar.last_seen ? relativeTime(familiar.last_seen) : "";
  return (
    <Card role="region" className="familiar-tab__card familiar-identity__about" aria-label="About">
      <div className="familiar-tab__card-head">
        <CardTitle icon="ph:user-circle">About</CardTitle>
        <Link
          href={`/dashboard/familiars/${encodeURIComponent(familiar.id)}/profile`}
          aria-label={`Open profile for ${familiar.display_name}`}
          className="familiar-identity__cta focus-ring"
        >
          Profile <Icon name="ph:arrow-up-right" width={12} aria-hidden />
        </Link>
      </div>
      {familiar.description ? (
        <p className="familiar-identity__desc">{familiar.description}</p>
      ) : (
        <div className="familiar-identity__desc familiar-identity__desc--empty">
          <p>No profile description yet.</p>
          <QuietCta
            label="Edit description"
            onClick={() => openFamiliarStudioSettingsTab("identity", familiar.id)}
          />
        </div>
      )}
      <ul className="familiar-tab__facts familiar-identity__facts">

        {familiar.pronouns ? <Fact label="Pronouns" value={familiar.pronouns} /> : null}
        {lastSeen ? <Fact label="Last seen" value={lastSeen} /> : null}
        {typeof familiar.active_sessions === "number" && familiar.active_sessions > 0 ? (
          <Fact label="Active" value={`${familiar.active_sessions} session${familiar.active_sessions === 1 ? "" : "s"}`} />
        ) : null}
      </ul>

    </Card>
  );
}

function RuntimeCard({ data }: { data: FamiliarSectionData }) {
  const { familiar, harnessReport, manifest } = data;
  const scanned = manifest?.scanned_at ? relativeTime(manifest.scanned_at) : "";
  const runtimeLabel = harnessReport
    ? `${harnessReport.label}${harnessReport.version ? ` ${harnessReport.version}` : ""}`
    : data.harnessId;
  return (
    <Card role="region" className="familiar-tab__card" aria-label="Runtime">
      <div className="familiar-tab__card-head">
        <CardTitle icon="ph:terminal-window" mark={<RuntimeLogo runtime={data.harnessId} size={16} />}>Runtime</CardTitle>
        {scanned ? <span className="familiar-tab__card-note">Checked {scanned}</span> : null}
      </div>
      <ul className="familiar-tab__facts">
        <Fact label="Version" value={runtimeLabel} />
        {familiar.model ? <Fact label="Model" value={familiar.model} mono /> : null}
        {harnessReport?.path ? (
          <Fact label="Binary" value={harnessReport.path} mono title={harnessReport.path} />
        ) : null}
      </ul>
    </Card>
  );
}

function VoiceCard({ data }: { data: FamiliarSectionData }) {
  const { familiar } = data;
  if (!familiar.voiceProvider) {
    return (
      <Card role="region" className="familiar-tab__card" aria-label="Voice">
        <div className="familiar-tab__card-head">
          <CardTitle icon="ph:waveform">Voice</CardTitle>
        </div>
        <div className="familiar-tab__empty">
          <p>No voice bound yet.</p>
          <QuietCta
            label="Choose a voice"
            onClick={() => openFamiliarStudioSettingsTab("brain", familiar.id)}
          />
        </div>
      </Card>
    );
  }
  const providerLabel = getVoiceProvider(familiar.voiceProvider)?.label ?? familiar.voiceProvider;
  return (
    <Card role="region" className="familiar-tab__card" aria-label="Voice">
      <div className="familiar-tab__card-head">
        <CardTitle icon="ph:waveform">Voice</CardTitle>
        <span className="familiar-tab__card-note">
          <QuietCta label="Change voice" onClick={() => openFamiliarStudioSettingsTab("brain", familiar.id)} />
        </span>
      </div>
      <ul className="familiar-tab__facts">
        <Fact label="Provider" value={providerLabel} />
        {familiar.voiceName ? <Fact label="Voice" value={familiar.voiceName} title={familiar.voiceName} /> : null}
        {familiar.voiceModel ? <Fact label="Model" value={familiar.voiceModel} mono title={familiar.voiceModel} /> : null}
      </ul>
    </Card>
  );
}

function RoleRow({ role }: { role: RoleEntry }) {
  return (
    <li className="familiar-identity__role">
      <DisclosurePanel summary={role.name} preview={`${role.skills.length} ${role.skills.length === 1 ? "skill" : "skills"}`}>
        {role.description && <p className="familiar-identity__role-description">{role.description}</p>}
        {role.skills.length > 0 && (
          <ul className="familiar-identity__chips">
            {role.skills.map(id => <li key={id} className="familiar-identity__chip font-mono">{id}</li>)}
          </ul>
        )}
        {!role.description && !role.skills.length && <p>No description or skills recorded.</p>}
      </DisclosurePanel>
    </li>
  );
}

function RolesCard({ data, available }: { data: FamiliarSectionData; available: boolean }) {
  const roles = data.activeRoles;
  return (
    <Card role="region" className="familiar-tab__card" aria-label="Roles">
      <div className="familiar-tab__card-head">
        <CardTitle icon="ph:users-three">Roles</CardTitle>
        {roles.length > 0 ? (
          <span className="familiar-identity__pill--active">{roles.length} active</span>
        ) : null}
      </div>
      {roles.length === 0 ? (
        <div className="familiar-tab__empty">
          <p>{available ? "No roles active for this familiar." : "Role assignments are unavailable."}</p>
          <QuietCta label="Open roles" onClick={() => navigateFamiliarSurface("roles")} />
        </div>
      ) : (
        <ul className="familiar-identity__roles">
          {roles.map((role) => (
            <RoleRow key={role.id} role={role} />
          ))}
        </ul>
      )}
    </Card>
  );
}

function ContractCard({ data }: { data: FamiliarSectionData }) {
  const { familiar } = data;
  const contract = useFamiliarContract(familiar.id);
  return (
    <Card role="region" className="familiar-tab__card" aria-label="Identity contract">
      <div className="familiar-tab__card-head">
        <CardTitle icon="ph:book-open">Identity contract</CardTitle>
        {contract.status === "ready" ? (
          <span
            className={`familiar-identity__contract-pill${contract.report.pass ? "" : " familiar-identity__contract-pill--fail"}`}
          >
            {contract.report.pass
              ? "All checks pass"
              : `${contract.report.violations.length} to fix`}
          </span>
        ) : null}
        <span className="familiar-tab__card-note">
          <QuietCta
            label="Open contract"
            onClick={() => openFamiliarStudioSettingsTab("contract", familiar.id)}
          />
        </span>
      </div>

      {contract.status === "loading" ? (
        <div className="familiar-tab__empty">
          <p>Checking the contract…</p>
        </div>
      ) : contract.status === "error" ? (
        <div className="familiar-tab__empty">
          <p>Contract check unavailable.</p>
        </div>
      ) : (
        <ul className="familiar-identity__files">
          {CONTRACT_FILES.map(({ key, name, blurb }) => {
            const present = contract.present[key];
            const issues = contract.report.violations.filter((v) => v.file === name).length;
            return (
              <li key={key} className="familiar-identity__file" data-ok={present && issues === 0}>
                <Icon className="familiar-identity__file-mark" name={present && issues === 0 ? "ph:check-circle" : "ph:warning-circle"} width={18} aria-hidden />
                <span className="familiar-identity__file-name">
                  <span className="font-mono">{name}</span>
                  <span
                    className={`familiar-identity__file-tag${present ? "" : " familiar-identity__file-tag--missing"}`}
                  >
                    {present ? "Found" : "Missing"}
                  </span>
                  {issues > 0 ? (
                    <span className="familiar-identity__file-tag familiar-identity__file-tag--missing">
                      {issues} issue{issues === 1 ? "" : "s"}
                    </span>
                  ) : null}
                </span>
                <span className="familiar-identity__file-blurb">{blurb}</span>
              </li>
            );
          })}
          {(() => {
            // Violations spanning multiple files carry file: "cross-file" and
            // belong to no row above — without this they'd count in the pill
            // but be impossible to locate.
            const crossFile = contract.report.violations.filter((v) => v.file === "cross-file");
            if (crossFile.length === 0) return null;
            return (
              <li className="familiar-identity__file familiar-identity__file--wide" data-ok={false}>
                <Icon className="familiar-identity__file-mark" name="ph:warning-circle" width={18} aria-hidden />
                <span className="familiar-identity__file-name">
                  Across files
                  <span className="familiar-identity__file-tag familiar-identity__file-tag--missing">
                    {crossFile.length} issue{crossFile.length === 1 ? "" : "s"}
                  </span>
                </span>
                <span className="familiar-identity__file-blurb">{crossFile[0].message}</span>
              </li>
            );
          })()}
        </ul>
      )}
    </Card>
  );
}

// ── Section ──────────────────────────────────────────────────────────────────

export function FamiliarIdentitySection({ data, rolesAvailable = true }: { data: FamiliarSectionData; rolesAvailable?: boolean }) {
  return (
    <div className="familiar-identity__stack">
      <AboutCard data={data} />
      <div className="familiar-identity__grid">
        <RuntimeCard data={data} />
        <VoiceCard data={data} />
      </div>
      <RolesCard data={data} available={rolesAvailable} />
      <ContractCard data={data} />
    </div>
  );
}
