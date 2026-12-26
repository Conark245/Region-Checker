import axios from "axios";
import { asObject, gameShortLabel, transportToError } from "./checker-shared";
import { checkGameAccount } from "./game-checker";
import {
  buildWebhookUrl,
  formatErrorReplyHtml,
  formatHelpReplyHtml,
  formatResultReplyHtml,
  formatStartReplyHtml,
  parseBotCommand,
  resolvePublicBaseUrl,
} from "./telegram-bot";

const TELEGRAM_API_TIMEOUT_MS = 8_000;
const POLL_TIMEOUT_SECONDS = 25;
const POLL_RETRY_DELAY_MS = 3_000;

export function getAllowedChatIds(): Set<string> | null {
  const raw = process.env.TELEGRAM_ALLOWED_CHAT_IDS?.trim();
  if (!raw) return null;

  const ids = raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => /^-?\d+$/.test(entry));

  return ids.length > 0 ? new Set(ids) : null;
}

export async function sendTelegramMessage(
  botToken: string,
  chatId: number | string,
  htmlText: string,
  replyToMessageId?: number,
): Promise<void> {
  const payload: Record<string, unknown> = {
    chat_id: chatId,
    text: htmlText,
    parse_mode: "HTML",
    disable_web_page_preview: true,
  };

  if (typeof replyToMessageId === "number" && Number.isSafeInteger(replyToMessageId)) {
    payload.reply_parameters = {
      message_id: replyToMessageId,
      allow_sending_without_reply: true,
    };
  }

  const response = await axios.post(
    `https://api.telegram.org/bot${botToken}/sendMessage`,
    payload,
    {
      timeout: TELEGRAM_API_TIMEOUT_MS,
      validateStatus: () => true,
      headers: {
        "Content-Type": "application/json",
      },
    },
  );

  if (response.status < 200 || response.status >= 300) {
    console.error("[Telegram Bot] Failed to deliver reply", {
      status: response.status,
    });
  }
}

export async function processTelegramUpdate(
  botToken: string,
  update: Record<string, unknown>,
): Promise<void> {
  const message = asObject(update.message);
  if (!message) return;

  const chat = asObject(message.chat);
  const rawChatId = chat?.id;
  const rawText =
    typeof message.text === "string"
      ? message.text
      : typeof message.caption === "string"
        ? message.caption
        : null;
  const messageId =
    typeof message.message_id === "number" ? message.message_id : undefined;

  if (
    (typeof rawChatId !== "number" && typeof rawChatId !== "string") ||
    typeof rawText !== "string"
  ) {
    return;
  }

  const chatId = String(rawChatId);
  const allowedChats = getAllowedChatIds();
  if (allowedChats && !allowedChats.has(chatId)) {
    return;
  }

  const parsed = parseBotCommand(rawText);
  if (parsed.type === "ignore") {
    return;
  }

  try {
    if (parsed.type === "start") {
      await sendTelegramMessage(
        botToken,
        rawChatId,
        formatStartReplyHtml(),
        messageId,
      );
      return;
    }

    if (parsed.type === "help") {
      await sendTelegramMessage(
        botToken,
        rawChatId,
        formatHelpReplyHtml(),
        messageId,
      );
      return;
    }

    if (parsed.type === "usage_error") {
      await sendTelegramMessage(
        botToken,
        rawChatId,
        formatErrorReplyHtml("USAGE_ERROR", parsed.message),
        messageId,
      );
      return;
    }

    const result = await checkGameAccount(
      parsed.game,
      parsed.userId,
      parsed.zoneId,
    );

    await sendTelegramMessage(
      botToken,
      rawChatId,
      formatResultReplyHtml(result),
      messageId,
    );
  } catch (error) {
    const gameLabel =
      parsed.type === "check" ? gameShortLabel(parsed.game) : "Game";
    const apiError = transportToError(error, gameLabel);

    console.error("[Telegram Bot] Lookup error", {
      game: gameLabel,
      code: apiError.code,
      status: apiError.status,
    });

    await sendTelegramMessage(
      botToken,
      rawChatId,
      formatErrorReplyHtml(apiError.code, apiError.message),
      messageId,
    ).catch(() => undefined);
  }
}

export async function registerWebhookOnBoot(): Promise<void> {
  if (process.env.AUTO_REGISTER_WEBHOOK !== "1") return;

  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!botToken) return;

  const webhookUrl = buildWebhookUrl(resolvePublicBaseUrl(process.env));
  if (!webhookUrl || webhookUrl.startsWith("http://localhost")) return;

  const payload: Record<string, unknown> = {
    url: webhookUrl,
    allowed_updates: ["message"],
  };

  const secret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (secret) {
    payload.secret_token = secret;
  }

  try {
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
    if (response.status === 200 && data?.ok === true) {
      console.info(`[Telegram Bot] Auto-registered webhook: ${webhookUrl}`);
    } else {
      console.warn("[Telegram Bot] Auto-register webhook failed", {
        status: response.status,
        description: data?.description,
      });
    }
  } catch {
    console.warn("[Telegram Bot] Unable to auto-register webhook on boot.");
  }
}

const globalForPolling = globalThis as unknown as {
  __telegramPollingStarted?: boolean;
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function startTelegramPollingIfEnabled(): void {
  const mode = process.env.TELEGRAM_MODE?.trim().toLowerCase();
  if (mode !== "polling") return;

  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!botToken) {
    console.warn(
      "[Telegram Polling] TELEGRAM_MODE=polling is set, but TELEGRAM_BOT_TOKEN is missing.",
    );
    return;
  }

  if (globalForPolling.__telegramPollingStarted) return;
  globalForPolling.__telegramPollingStarted = true;

  void (async () => {
    try {
      await axios.post(
        `https://api.telegram.org/bot${botToken}/deleteWebhook`,
        { drop_pending_updates: false },
        { timeout: TELEGRAM_API_TIMEOUT_MS, validateStatus: () => true },
      );
    } catch {
      // Proceed to polling; getUpdates will retry if transient.
    }

    console.info("[Telegram Polling] Started long-polling loop for bot updates.");
    let offset = 0;

    while (true) {
      try {
        const response = await axios.post(
          `https://api.telegram.org/bot${botToken}/getUpdates`,
          {
            offset,
            timeout: POLL_TIMEOUT_SECONDS,
            allowed_updates: ["message"],
          },
          {
            timeout: (POLL_TIMEOUT_SECONDS + 10) * 1000,
            validateStatus: () => true,
            headers: { "Content-Type": "application/json" },
          },
        );

        const data = asObject(response.data);
        if (response.status === 200 && data?.ok === true && Array.isArray(data.result)) {
          const batch: Array<Record<string, unknown>> = [];
          for (const rawUpdate of data.result) {
            const update = asObject(rawUpdate);
            if (!update) continue;

            const updateId = update.update_id;
            if (typeof updateId === "number" && Number.isSafeInteger(updateId)) {
              offset = Math.max(offset, updateId + 1);
            }
            batch.push(update);
          }

          if (batch.length > 0) {
            await Promise.allSettled(
              batch.map((update) => processTelegramUpdate(botToken, update)),
            );
          }
        } else {
          console.warn("[Telegram Polling] Unexpected getUpdates response", {
            status: response.status,
          });
          await sleep(POLL_RETRY_DELAY_MS);
        }
      } catch {
        await sleep(POLL_RETRY_DELAY_MS);
      }
    }
  })();
}
