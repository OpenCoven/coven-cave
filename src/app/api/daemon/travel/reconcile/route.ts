import { NextResponse } from "next/server";
import { daemonConnectionErrorCode, loadDaemonConnectionSnapshot } from "@/lib/server/daemon-connection-snapshot";
import {
  reconcileDaemonTravelHeartbeatSnapshot,
} from "@/lib/server/daemon-travel-reconcile";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type DaemonTravelReconcileRouteDependencies = {
  loadDaemonConnectionSnapshot: typeof loadDaemonConnectionSnapshot;
  reconcileDaemonTravelHeartbeatSnapshot: typeof reconcileDaemonTravelHeartbeatSnapshot;
};

function failureResponse() {
  return NextResponse.json(
    { ok: false, error: "daemon travel reconciliation failed" },
    { status: 503 },
  );
}

export function createDaemonTravelReconcilePostHandler(
  dependencies: DaemonTravelReconcileRouteDependencies,
) {
  return async function POST(_request: Request) {
    try {
      const snapshot = await dependencies.loadDaemonConnectionSnapshot();
      const result = await dependencies.reconcileDaemonTravelHeartbeatSnapshot(snapshot);
      if (result?.failure) {
        console.warn(result.failure.code);
        return failureResponse();
      }
      return NextResponse.json({ ok: true });
    } catch (error) {
      console.warn(daemonConnectionErrorCode(error, "daemon-travel-reconcile"));
      return failureResponse();
    }
  };
}

const postHandler = createDaemonTravelReconcilePostHandler({
  loadDaemonConnectionSnapshot,
  reconcileDaemonTravelHeartbeatSnapshot,
});

export async function POST(request: Request) {
  return postHandler(request);
}
