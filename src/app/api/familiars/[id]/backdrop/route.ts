export const dynamic = "force-dynamic";
export const runtime = "nodejs";

import { NextResponse } from "next/server";

import { rejectNonLocalRequest } from "../../../../../lib/server/api-security.ts";
import {
  BackdropValidationError,
  deleteFamiliarBackdropFile,
  readBackdropUpload,
  readFamiliarBackdropFile,
  writeFamiliarBackdropFile,
} from "../../../../../lib/server/backdrop-store.ts";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

type RouteContext = { params: Promise<{ id: string }> };

function jsonError(error: string, status: number) {
  return NextResponse.json(
    { ok: false, error },
    { status, headers: NO_STORE_HEADERS },
  );
}

/**
 * Per-familiar backdrop override. Same local-origin discipline as the
 * app-wide `/api/preferences/backdrop`: the personal image never travels to
 * tailnet or forwarded hosts, even for authenticated mobile clients.
 */
export async function GET(req: Request, { params: rawParams }: RouteContext) {
  const forbidden = rejectNonLocalRequest(req);
  if (forbidden) return forbidden;
  const params = await rawParams;

  try {
    const image = await readFamiliarBackdropFile(params.id);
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
  } catch (error) {
    if (error instanceof BackdropValidationError) {
      return jsonError(error.message, error.status);
    }
    return jsonError("failed to read familiar backdrop image", 500);
  }
}

export async function PUT(req: Request, { params: rawParams }: RouteContext) {
  const forbidden = rejectNonLocalRequest(req);
  if (forbidden) return forbidden;
  const params = await rawParams;

  try {
    const { bytes, mime } = await readBackdropUpload(req);
    const image = await writeFamiliarBackdropFile(params.id, bytes, mime);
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
    return jsonError("failed to save familiar backdrop image", 500);
  }
}

export async function DELETE(req: Request, { params: rawParams }: RouteContext) {
  const forbidden = rejectNonLocalRequest(req);
  if (forbidden) return forbidden;
  const params = await rawParams;

  try {
    await deleteFamiliarBackdropFile(params.id);
    return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    if (error instanceof BackdropValidationError) {
      return jsonError(error.message, error.status);
    }
    return jsonError("failed to delete familiar backdrop image", 500);
  }
}
