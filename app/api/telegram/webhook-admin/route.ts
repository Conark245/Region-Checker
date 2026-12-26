import { NextRequest, NextResponse } from "next/server";
import axios from "axios";
import { asObject } from "@/lib/checker-shared";
import {
  buildWebhookUrl,
  extractPublicHttpsOrigin,
  isValidWebhookSecret,
  normalizeBotToken,
  resolvePublicBaseUrl,
} from "@/lib/telegram-bot";

export const runtime = "nodejs";

const TELEGRAM_API_TIMEOUT_MS = 8_000;

function isSameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;

  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  if (!host) return false;

  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isSameOrigin(req)) {
    return NextResponse.json(
      { ok: false, message: "Cross-origin requests are not allowed." },
      { status: 403 },
    );
  }

  const botToken = normalizeBotToken(process.env.TELEGRAM_BOT_TOKEN);
  if (!botToken) {
    return NextResponse.json(
      {
        ok: false,
        message:
          "TELEGRAM_BOT_TOKEN is not configured on the server. Add it to your environment variables and restart.",
      },
      { status: 503 },
    );
  }

  const body = asObject(await req.json().catch(() => null));
  const action = typeof body?.action === "string" ? body.action.trim() : "";

  try {
    if (action === "info") {
      const response = await axios.get(
        `https://api.telegram.org/bot${botToken}/getWebhookInfo`,
        {
          timeout: TELEGRAM_API_TIMEOUT_MS,
          validateStatus: () => true,
        },
      );

      const data = asObject(response.data);
      if (response.status !== 200 || data?.ok !== true) {
        return NextResponse.json(
          {
            ok: false,
            message:
              typeof data?.description === "string"
                ? data.description
                : "Failed to retrieve webhook info from Telegram.",
          },
          { status: 502 },
        );
      }

      return NextResponse.json({
        ok: true,
        action: "info",
        info: data.result ?? null,
      });
    }

    if (action === "register") {
      const derivedOrigin = extractPublicHttpsOrigin(
        req.headers.get("x-forwarded-host") || req.headers.get("host"),
        req.headers.get("x-forwarded-proto") || "https",
      );
      const effectiveAppUrl = resolvePublicBaseUrl(process.env);
      const webhookUrl = buildWebhookUrl(effectiveAppUrl, derivedOrigin);

      if (!webhookUrl || webhookUrl.startsWith("http://localhost")) {
        return NextResponse.json(
          {
            ok: false,
            message:
              "Telegram requires a public HTTPS URL (APP_URL, RENDER_EXTERNAL_URL, or RAILWAY_PUBLIC_DOMAIN) to register a webhook.",
          },
          { status: 400 },
        );
      }

      const payload: Record<string, unknown> = {
        url: webhookUrl,
        allowed_updates: ["message", "edited_message"],
      };

      const secret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
      if (secret) {
        if (!isValidWebhookSecret(secret)) {
          return NextResponse.json(
            {
              ok: false,
              message:
                "TELEGRAM_WEBHOOK_SECRET allows only A-Z, a-z, 0-9, _ and - (1-256 chars).",
            },
            { status: 400 },
          );
        }
        payload.secret_token = secret;
      }

      const response = await axios.post(
        `https://api.telegram.org/bot${botToken}/setWebhook`,
        payload,
        {
          timeout: TELEGRAM_API_TIMEOUT_MS,
          validateStatus: () => true,
          headers: { "Content-Type": "application/json" },
        },
      );

      const data = asObject(response.data);
      if (response.status !== 200 || data?.ok !== true) {
        return NextResponse.json(
          {
            ok: false,
            message:
              typeof data?.description === "string"
                ? data.description
                : "Telegram rejected the webhook registration request.",
          },
          { status: 502 },
        );
      }

      return NextResponse.json({
        ok: true,
        action: "register",
        webhookUrl,
        message: "Webhook registered with Telegram.",
      });
    }

    if (action === "delete") {
      const response = await axios.post(
        `https://api.telegram.org/bot${botToken}/deleteWebhook`,
        {},
        {
          timeout: TELEGRAM_API_TIMEOUT_MS,
          validateStatus: () => true,
        },
      );

      const data = asObject(response.data);
      if (response.status !== 200 || data?.ok !== true) {
        return NextResponse.json(
          {
            ok: false,
            message:
              typeof data?.description === "string"
                ? data.description
                : "Failed to remove webhook from Telegram.",
          },
          { status: 502 },
        );
      }

      return NextResponse.json({
        ok: true,
        action: "delete",
        message: "Webhook removed from Telegram.",
      });
    }

    return NextResponse.json(
      { ok: false, message: "Unsupported webhook action." },
      { status: 400 },
    );
  } catch {
    return NextResponse.json(
      { ok: false, message: "Unable to contact the Telegram Bot API." },
      { status: 502 },
    );
  }
}
