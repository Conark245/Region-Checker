import { NextRequest, NextResponse } from "next/server";
import { ALL_GAMES } from "@/lib/checker-shared";
import { buildWebhookUrl, resolvePublicBaseUrl } from "@/lib/telegram-bot";

export const runtime = "nodejs";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const botTokenConfigured = Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim());
  const webhookSecretConfigured = Boolean(
    process.env.TELEGRAM_WEBHOOK_SECRET?.trim(),
  );
  const effectiveAppUrl = resolvePublicBaseUrl(process.env);
  const appUrlConfigured = Boolean(effectiveAppUrl);
  const allowedChatsRestricted = Boolean(
    process.env.TELEGRAM_ALLOWED_CHAT_IDS?.trim(),
  );
  const telegramMode =
    process.env.TELEGRAM_MODE?.trim().toLowerCase() === "polling"
      ? "polling"
      : "webhook";

  const requestHost = req.headers.get("x-forwarded-host") || req.headers.get("host");
  const requestProto = req.headers.get("x-forwarded-proto") || "https";
  const derivedOrigin = requestHost ? `${requestProto}://${requestHost}` : undefined;

  const recommendedWebhookUrl = buildWebhookUrl(effectiveAppUrl, derivedOrigin);

  return NextResponse.json(
    {
      ok: true,
      service: "telegram-region-checker-backend",
      supportedGames: ALL_GAMES,
      telegramMode,
      botTokenConfigured,
      webhookSecretConfigured,
      appUrlConfigured,
      allowedChatsRestricted,
      recommendedWebhookUrl,
    },
    {
      headers: {
        "Cache-Control": "no-store, max-age=0",
      },
    },
  );
}
