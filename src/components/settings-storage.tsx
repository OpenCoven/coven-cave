"use client";

/**
 * Settings → General → Storage: how much space each of Cave's folders uses on
 * this computer, ranked largest first, with the same numbers as a table.
 *
 * The scan is the bounded, allow-listed walk behind GET /api/space-usage. It
 * runs when this group mounts and again on Rescan, never on a timer.
 */

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { ChartEmpty, ChartError, ChartLoading } from "@/components/ui/charts/chart-states";
import { Disclosure, DisclosureSection, disclosureCount } from "@/components/ui/disclosure";
import { useAnnouncer } from "@/components/ui/live-region";
import { SettingsGroup } from "@/components/ui/settings-group";
import { spaceUsageRows } from "@/lib/dashboard-analytics";
import { relativeTime } from "@/lib/relative-time";
import type { SpaceUsageArea } from "@/lib/server/space-usage";
import { STORAGE_ROW_HEIGHT, storageChartRows, storageTotalText, summarizeStorage } from "@/lib/settings-storage-chart";
import "@/styles/settings-storage.css";

const StorageChartBody = dynamic(() => import("./settings-storage-chart.recharts"), {
  ssr: false,
  loading: () => <ChartLoading subject="storage chart" />,
});

type StorageLoad =
  | { status: "loading" }
  | { status: "error"; detail: string }
  | { status: "ready"; areas: SpaceUsageArea[]; scannedAt: string | null };

const SCAN_FAILED = "The storage scan didn't finish. Try again.";

export function StorageSettingsGroup() {
  const [load, setLoad] = useState<StorageLoad>({ status: "loading" });
  const controllerRef = useRef<AbortController | null>(null);
  const { announce } = useAnnouncer();

  // Sets state only after the request settles, so the mount effect never
  // updates state synchronously.
  const scan = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    try {
      const response = await fetch("/api/space-usage", { signal: controller.signal, cache: "no-store" });
      const json = (await response.json().catch(() => null)) as { ok?: boolean; areas?: unknown; scannedAt?: unknown } | null;
      if (controller.signal.aborted) return;
      if (!response.ok || !json || json.ok === false || !Array.isArray(json.areas)) {
        setLoad({ status: "error", detail: SCAN_FAILED });
        return;
      }
      setLoad({
        status: "ready",
        areas: json.areas as SpaceUsageArea[],
        scannedAt: typeof json.scannedAt === "string" ? json.scannedAt : null,
      });
    } catch {
      if (controller.signal.aborted) return;
      setLoad({ status: "error", detail: SCAN_FAILED });
    }
  }, []);

  useEffect(() => {
    void scan();
    return () => controllerRef.current?.abort();
  }, [scan]);

  const rescan = useCallback(async () => {
    setLoad({ status: "loading" });
    await scan();
    announce("Storage rescanned.");
  }, [announce, scan]);

  const rows = useMemo(() => (load.status === "ready" ? storageChartRows(spaceUsageRows(load.areas)) : []), [load]);
  const summary = useMemo(() => summarizeStorage(rows), [rows]);
  const plotHeight = Math.max(rows.length, 3) * STORAGE_ROW_HEIGHT;

  return (
    <SettingsGroup
      label="Storage"
      variant="ruled"
      panel={false}
      action={
        <Button
          size="xs"
          variant="ghost"
          leadingIcon="ph:arrow-clockwise"
          onClick={() => void rescan()}
          disabled={load.status === "loading"}
        >
          Rescan
        </Button>
      }
    >
      <div className="settings-storage">
        <p className="settings-storage__intro">
          {load.status === "ready" && rows.length > 0
            ? `Cave's folders use ${storageTotalText(rows)} on this computer. Largest first.`
            : "Space Cave's folders use on this computer."}
        </p>
        <div className="settings-storage__plot" style={{ minHeight: plotHeight }}>
          {load.status === "loading" ? (
            <ChartLoading subject="storage" />
          ) : load.status === "error" ? (
            <ChartError subject="storage" detail={load.detail} onRetry={() => void rescan()} />
          ) : rows.length === 0 ? (
            <ChartEmpty
              headline="Nothing stored yet"
              hint="Cave's folders fill in as you chat, save memories and install skills. Rescan after your first session."
            />
          ) : (
            <StorageChartBody rows={rows} summary={summary} />
          )}
        </div>
        {load.status === "ready" && rows.length > 0 ? (
          <Disclosure summary="Data table" preview={disclosureCount(rows.length, "area")}>
            <DisclosureSection>
              <div className="settings-storage__table-frame">
              <table className="settings-storage__table">
                <thead>
                  <tr>
                    <th scope="col">Area</th>
                    <th scope="col">Size</th>
                    <th scope="col">Files</th>
                    <th scope="col">Last changed</th>
                    <th scope="col">
                      <span className="sr-only">Manage</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.key}>
                      <th scope="row">{row.label}</th>
                      <td>{row.sizeText}</td>
                      <td>{row.filesText}</td>
                      <td>{row.lastModifiedMs === null ? "Never" : relativeTime(new Date(row.lastModifiedMs).toISOString())}</td>
                      <td>
                        {row.href && row.actionLabel ? (
                          <Link className="settings-storage__action focus-ring" href={row.href}>
                            {row.actionLabel}
                          </Link>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
              {load.scannedAt ? <p className="settings-storage__scanned">Scanned {relativeTime(load.scannedAt)}.</p> : null}
            </DisclosureSection>
          </Disclosure>
        ) : null}
      </div>
    </SettingsGroup>
  );
}
