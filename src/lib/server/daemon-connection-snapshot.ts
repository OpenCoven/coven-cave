import { loadConfig, type CaveConfig } from "../cave-config.ts";
import {
  callDaemonTarget,
  daemonTargetForConfig,
  extractDaemonError,
  type DaemonRequest,
  type DaemonResponse,
  type DaemonTarget,
} from "../coven-daemon.ts";
import type { DaemonLifecycle } from "../daemon-lifecycle.ts";
import {
  classifyDaemonFailureAvailability,
  type DaemonAvailability,
} from "../daemon-status-classification.ts";
import { daemonHealthRequest, daemonHealthResponseSucceeded } from "./daemon-health-request.ts";
import { beginDaemonLifecycleObservation, type DaemonLifecycleProbeInput } from "./daemon-lifecycle-owner.ts";
import { classifyHubFailure } from "./daemon-probe.ts";

const CACHE_TTL_MS = 1_000;

/** Log the connection error code without retaining the exception or its message. */
export function daemonConnectionErrorCode(error: unknown, fallback: string): string {
  const code = typeof error === "object" && error !== null && "code" in error
    ? error.code
    : undefined;
  return String(code ?? fallback);
}

type DaemonConnectionTargetSummary =
  | { mode: "local"; label: "Local daemon"; socket: string }
  | { mode: "hub"; label: "Server hub"; url: string }
  | { mode: "unconfigured-hub"; label: "Server hub"; error: string };

export type DaemonConnectionSnapshot = {
  running: boolean;
  availability: DaemonAvailability;
  checkedAt: string;
  target: DaemonConnectionTargetSummary;
  reason?: string;
  /** The owner's projected lifecycle state for this probe (#6298). */
  lifecycle: DaemonLifecycle;
};

type DaemonConnectionSnapshotReadOptions = { fresh?: boolean };

type DaemonConnectionSnapshotBroker = {
  read(options?: DaemonConnectionSnapshotReadOptions): Promise<DaemonConnectionSnapshot>;
  clear(): void;
};

type CreateDaemonConnectionSnapshotBrokerDependencies = {
  loadConfig: () => Promise<Pick<CaveConfig, "multiHost">>;
  callTarget: (
    target: DaemonTarget,
    request: Pick<DaemonRequest, "path" | "timeoutMs" | "retryTransportFailure">,
  ) => Promise<DaemonResponse<unknown>>;
  now?: () => number;
  observeLifecycle?: (input: DaemonLifecycleProbeInput) => DaemonLifecycle;
};

type CacheEntry = {
  generation: number;
  pending: Promise<DaemonConnectionSnapshot> | null;
  value: DaemonConnectionSnapshot | null;
  expiresAt: number | null;
};

type ProbedSnapshot = {
  snapshot: DaemonConnectionSnapshot;
  completedAt: number;
};

function sanitizedHubSnapshotUrl(targetUrl: string): string {
  const url = new URL(targetUrl);
  url.username = "";
  url.password = "";
  return url.toString().replace(/\/+$/, "");
}

export function daemonConnectionTargetSummary(target: DaemonTarget): DaemonConnectionTargetSummary {
  if (target.mode === "local") {
    return { mode: target.mode, label: target.label, socket: target.socketPath };
  }
  if (target.mode === "hub") {
    return { mode: target.mode, label: target.label, url: sanitizedHubSnapshotUrl(target.url) };
  }
  return { mode: target.mode, label: target.label, error: target.error };
}

export function daemonConnectionTargetKey(target: DaemonTarget): string {
  if (target.mode === "local") return `local:${target.socketPath}`;
  if (target.mode === "hub") return `hub:${sanitizedHubSnapshotUrl(target.url)}`;
  return `unconfigured-hub:${target.error}`;
}

function failureReason(target: DaemonTarget, response: DaemonResponse<unknown>): string {
  const detail = extractDaemonError(response) ?? `http ${response.status}`;
  if (target.mode === "hub") return classifyHubFailure(response);
  return detail;
}

function failureAvailability(target: DaemonTarget, response: DaemonResponse<unknown>) {
  return classifyDaemonFailureAvailability({
    targetMode: target.mode,
    responseStatus: response.status,
    reason: extractDaemonError(response),
  });
}

function buildSnapshot(
  target: DaemonTarget,
  checkedAtMs: number,
  fields: Pick<DaemonConnectionSnapshot, "running" | "availability"> & { reason?: string },
  observeLifecycle: (input: DaemonLifecycleProbeInput) => DaemonLifecycle,
): DaemonConnectionSnapshot {
  return {
    running: fields.running,
    availability: fields.availability,
    checkedAt: new Date(checkedAtMs).toISOString(),
    target: daemonConnectionTargetSummary(target),
    ...(fields.reason ? { reason: fields.reason } : {}),
    // The snapshot never spawns or inspects a service, so it offers no
    // ownership evidence; the owner adds the in-flight operation and the
    // runtime answer the status route last proved.
    lifecycle: observeLifecycle({
      targetMode: target.mode,
      availability: fields.availability,
      serviceConflict: null,
      reason: fields.reason ?? null,
    }),
  };
}

export function createDaemonConnectionSnapshotBroker(
  dependencies: CreateDaemonConnectionSnapshotBrokerDependencies,
): DaemonConnectionSnapshotBroker {
  const entries = new Map<string, CacheEntry>();
  const now = dependencies.now ?? Date.now;

  function entryFor(key: string): CacheEntry {
    const existing = entries.get(key);
    if (existing) return existing;
    const created: CacheEntry = {
      generation: 0,
      pending: null,
      value: null,
      expiresAt: null,
    };
    entries.set(key, created);
    return created;
  }

  async function probe(target: DaemonTarget): Promise<ProbedSnapshot> {
    const observeLifecycle = dependencies.observeLifecycle ?? beginDaemonLifecycleObservation();
    if (target.mode === "unconfigured-hub") {
      const completedAt = now();
      return {
        completedAt,
        snapshot: buildSnapshot(target, completedAt, {
          running: false,
          availability: "misconfigured",
          reason: target.error,
        }, observeLifecycle),
      };
    }

    const response = await dependencies.callTarget(target, daemonHealthRequest());
    const completedAt = now();
    if (daemonHealthResponseSucceeded(response)) {
      return {
        completedAt,
        snapshot: buildSnapshot(target, completedAt, {
          running: true,
          availability: "online",
        }, observeLifecycle),
      };
    }
    return {
      completedAt,
      snapshot: buildSnapshot(target, completedAt, {
        running: false,
        availability: failureAvailability(target, response),
        reason: failureReason(target, response),
      }, observeLifecycle),
    };
  }

  function isCurrentGeneration(key: string, entry: CacheEntry, generation: number): boolean {
    return entries.get(key) === entry && entry.generation === generation;
  }

  function startProbe(key: string, target: DaemonTarget): Promise<DaemonConnectionSnapshot> {
    const entry = entryFor(key);
    const generation = entry.generation + 1;
    entry.generation = generation;
    const pending = (async () => {
      try {
        const { snapshot, completedAt } = await probe(target);
        if (isCurrentGeneration(key, entry, generation)) {
          entry.value = snapshot;
          entry.expiresAt = completedAt + CACHE_TTL_MS;
          entry.pending = null;
        }
        return snapshot;
      } catch (error) {
        if (isCurrentGeneration(key, entry, generation)) {
          entries.delete(key);
        }
        throw error;
      }
    })();
    entry.pending = pending;
    entry.value = null;
    entry.expiresAt = null;
    return pending;
  }

  return {
    async read(options = {}) {
      const config = await dependencies.loadConfig();
      const target = daemonTargetForConfig(config);
      const key = daemonConnectionTargetKey(target);
      const entry = entries.get(key);
      const fresh = options.fresh === true;
      const currentTime = now();

      if (!fresh && entry?.value && entry.expiresAt !== null && currentTime < entry.expiresAt) {
        return entry.value;
      }
      if (!fresh && entry?.pending) {
        return entry.pending;
      }
      return startProbe(key, target);
    },
    clear() {
      entries.clear();
    },
  };
}

const daemonConnectionSnapshotBroker = createDaemonConnectionSnapshotBroker({
  loadConfig,
  callTarget: callDaemonTarget,
});

export function loadDaemonConnectionSnapshot(
  options?: DaemonConnectionSnapshotReadOptions,
): Promise<DaemonConnectionSnapshot> {
  return daemonConnectionSnapshotBroker.read(options);
}
