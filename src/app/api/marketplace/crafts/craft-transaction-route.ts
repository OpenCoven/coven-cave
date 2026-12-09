import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/server/api-security";
import { CraftTransactionError, craftTransactionStatus } from "@/lib/server/craft-install";
import { craftInstallService } from "@/lib/server/craft-install-service";

const failureMessages = {
  install: "Craft installation failed",
  uninstall: "Craft removal failed",
};

export async function applyCraftTransaction(req: Request, operation: keyof typeof failureMessages) {
  const parsed = await readJsonBody<{ id?: unknown }>(req, 4 * 1024);
  if (!parsed.ok) return parsed.response;
  const id = typeof parsed.body.id === "string" ? parsed.body.id.trim() : "";
  if (!id) return NextResponse.json({ ok: false, error: "id required" }, { status: 400 });

  try {
    return NextResponse.json(await craftInstallService[operation](id));
  } catch (error) {
    if (error instanceof CraftTransactionError) {
      return NextResponse.json(
        { ok: false, error: error.message, code: error.code, diagnostic: error.diagnostic },
        { status: craftTransactionStatus(error.code) },
      );
    }
    return NextResponse.json({ ok: false, error: failureMessages[operation] }, { status: 500 });
  }
}
