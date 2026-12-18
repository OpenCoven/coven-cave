export const dynamic = "force-dynamic";
export const runtime = "nodejs";

import { NextResponse } from "next/server";

import { rejectNonLocalRequest } from "../../../../lib/server/api-security.ts";
import {
  BackdropValidationError,
  deleteBackdropFile,
  readBackdropUpload,
  readBackdropFile,
  writeBackdropFile,
} from "../../../../lib/server/backdrop-store.ts";
import { patchPreferences } from "../../../../lib/server/preferences-store.ts";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

function jsonError(error: string, status: number) {
  return NextResponse.json(
    { ok: false, error },
    { status, headers: NO_STORE_HEADERS },
  );
}

/**
 * The global API proxy still performs normal sidecar authentication. This
 * additional guard keeps the personal backdrop unavailable through tailnet or
 * forwarded hosts even to otherwise authenticated mobile clients.
 */
export async function GET(req: Request) {
  const forbidden = rejectNonLocalRequest(req);
  if (forbidden) return forbidden;

  try {
    const image = await readBackdropFile();
    if (!image) {
      return new NextResponse(null, { status: 204, headers: NO_STORE_HEADERS });
    }
    const headers = {
      ...NO_STORE_HEADERS,
      "Content-Type": image.mime,
      "X-Content-Type-Options": "nosniff",
      ETag: image.etag,
    };
    if (req.headers.get("if-none-match") === image.etag) {
      return new NextResponse(null, { status: 304, headers });
    }
    return new NextResponse(new Uint8Array(image.bytes), { status: 200, headers });
  } catch {
    return jsonError("failed to read backdrop image", 500);
  }
}

export async function PUT(req: Request) {
  const forbidden = rejectNonLocalRequest(req);
  if (forbidden) return forbidden;

  try {
    const { bytes, mime } = await readBackdropUpload(req);
    const image = await writeBackdropFile(bytes, mime);
    const updatedAt = new Date().toISOString();
    await patchPreferences({
      appearance: {
        backdrop: {
          image: { present: true, mime: image.mime, updatedAt },
        },
      },
    });
    return NextResponse.json(
      {
        ok: true,
        backdrop: { mime: image.mime, bytes: image.bytes.byteLength, etag: image.etag },
      },
      { headers: NO_STORE_HEADERS },
    );
  } catch (error) {
    if (error instanceof BackdropValidationError) {
      return jsonError(error.message, error.status);
    }
    return jsonError("failed to save backdrop image", 500);
  }
}

export async function DELETE(req: Request) {
  const forbidden = rejectNonLocalRequest(req);
  if (forbidden) return forbidden;

  try {
    await deleteBackdropFile();
    await patchPreferences({
      appearance: {
        backdrop: {
          image: { present: false, mime: null, updatedAt: new Date().toISOString() },
        },
      },
    });
    return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
  } catch {
    return jsonError("failed to delete backdrop image", 500);
  }
}
