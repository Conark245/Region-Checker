import { NextRequest, NextResponse } from "next/server";
import { ALL_GAMES } from "@/lib/checker-shared";
import {
  buildWebhookUrl,
  extractPublicHttpsOrigin,
  normalizeBotToken,
  resolvePublicBaseUrl,
} from "@/lib/telegram-bot";
import {
  ensureWebhookFromRequestOrigin,
  fetchLiveTelegramDiagnostics,
  getTelegramRuntimeDiagnostics,
} from "@/lib/telegram-runtime";

export const runtime = "nodejs";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const botToken = normalizeBotToken(process.env.TELEGRAM_BOT_TOKEN);
  const botTokenConfigured = Boolean(botToken);
  const webhookSecretConfigured = Boolean(
    process.env.TELEGRAM_WEBHOOK_SECRET?.trim(),
  );
  const effectiveAppUrl = resolvePublicBaseUrl(process.env);
  const appUrlConfigured = Boolean(effectiveAppUrl);
  const telegramMode =
    process.env.TELEGRAM_MODE?.trim().toLowerCase() === "polling"
      ? "polling"
      : "webhook";

  const derivedOrigin = extractPublicHttpsOrigin(
    req.headers.get("x-forwarded-host") || req.headers.get("host"),
    req.headers.get("x-forwarded-proto") || "https",
  );

  if (derivedOrigin) {
    ensureWebhookFromRequestOrigin(derivedOrigin);
  }

  const recommendedWebhookUrl = buildWebhookUrl(effectiveAppUrl, derivedOrigin);
  const runtimeDiagnostics = getTelegramRuntimeDiagnostics();
  const liveTelegram = botToken
    ? await fetchLiveTelegramDiagnostics(botToken)
    : null;

  return NextResponse.json(
    {
      ok: true,
      service: "telegram-region-checker-backend",
      supportedGames: ALL_GAMES,
      publicAccess: true,
      telegramMode,
      botTokenConfigured,
      botTokenValid: liveTelegram?.botTokenValid ?? runtimeDiagnostics.botTokenValid,
      botUsername: liveTelegram?.botUsername ?? runtimeDiagnostics.botUsername,
      webhookSecretConfigured,
      appUrlConfigured,
      recommendedWebhookUrl,
      activeWebhookUrl:
        liveTelegram?.webhookUrl ?? runtimeDiagnostics.registeredWebhookUrl,
      pendingUpdateCount: liveTelegram?.pendingUpdateCount ?? null,
      lastTelegramWebhookError: liveTelegram?.lastTelegramWebhookError ?? null,
      lastWebhookError: runtimeDiagnostics.lastWebhookError,
      lastTokenError: runtimeDiagnostics.lastTokenError,
      lastReplyError: runtimeDiagnostics.lastReplyError,
      lastIncomingUpdateAt: runtimeDiagnostics.lastIncomingUpdateAt,
      pollingActive: runtimeDiagnostics.pollingActive,
      lastPollOkAt: runtimeDiagnostics.lastPollOkAt,
      lastPollError: runtimeDiagnostics.lastPollError,
    },
    {
      headers: {
        "Cache-Control": "no-store, max-age=0",
      },
    },
  );
}
