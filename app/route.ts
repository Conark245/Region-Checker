import { NextRequest, NextResponse } from "next/server";
import { extractPublicHttpsOrigin } from "@/lib/telegram-bot";
import { ensureWebhookFromRequestOrigin } from "@/lib/telegram-runtime";

export const runtime = "nodejs";

export function GET(req: NextRequest): NextResponse {
  const derivedOrigin = extractPublicHttpsOrigin(
    req.headers.get("x-forwarded-host") || req.headers.get("host"),
    req.headers.get("x-forwarded-proto") || "https",
  );
  if (derivedOrigin) {
    ensureWebhookFromRequestOrigin(derivedOrigin);
  }

  return new NextResponse("OK", {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store, max-age=0",
    },
  });
}
