import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { asObject } from "@/lib/checker-shared";
import { normalizeBotToken } from "@/lib/telegram-bot";
import { processTelegramUpdate } from "@/lib/telegram-runtime";

export const runtime = "nodejs";

const MAX_UPDATE_BYTES = 32 * 1024;

function verifySecretToken(req: NextRequest): boolean {
  const expected = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (!expected) {
    return true;
  }

  const provided = req.headers.get("x-telegram-bot-api-secret-token") ?? "";
  const expectedBuf = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");

  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

export function GET(): NextResponse {
  return NextResponse.json({
    ok: true,
    endpoint: "/api/telegram/webhook",
    method: "POST",
  });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!verifySecretToken(req)) {
    console.warn(
      "[Telegram Webhook] Rejected request due to mismatched X-Telegram-Bot-Api-Secret-Token.",
    );
    return NextResponse.json(
      { ok: false, error: "Unauthorized webhook request." },
      { status: 401 },
    );
  }

  const botToken = normalizeBotToken(process.env.TELEGRAM_BOT_TOKEN);
  if (!botToken) {
    return NextResponse.json(
      { ok: false, error: "TELEGRAM_BOT_TOKEN is not configured." },
      { status: 503 },
    );
  }

  const contentLength = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_UPDATE_BYTES) {
    return NextResponse.json(
      { ok: false, error: "Payload too large." },
      { status: 413 },
    );
  }

  const update = asObject(await req.json().catch(() => null));
  if (!update) {
    return NextResponse.json({ ok: false, error: "Invalid JSON." }, { status: 400 });
  }

  await processTelegramUpdate(botToken, update);
  return NextResponse.json({ ok: true });
}
