import axios from "axios";
import https from "node:https";
import { asObject, gameShortLabel, transportToError } from "./checker-shared";
import { checkGameAccount } from "./game-checker";
import {
  BOT_FATHER_COMMANDS,
  buildWebhookUrl,
  formatErrorReplyHtml,
  formatHelpReplyHtml,
  formatResultReplyHtml,
  formatStartReplyHtml,
  isValidWebhookSecret,
  normalizeBotToken,
  parseBotCommand,
  resolvePublicBaseUrl,
} from "./telegram-bot";

const TELEGRAM_API_TIMEOUT_MS = 10_000;
const POLL_TIMEOUT_SECONDS = 25;
const POLL_RETRY_DELAY_MS = 3_000;
const MAX_SEEN_UPDATES = 500;
const LIVE_CHECK_CACHE_MS = 10_000;
const WEBHOOK_RETRY_DELAYS_MS = [5_000, 15_000, 30_000];

const telegramHttpsAgent = new https.Agent({
  keepAlive: true,
  maxSockets: 40,
  maxFreeSockets: 8,
});

const telegramClient = axios.create({
  timeout: TELEGRAM_API_TIMEOUT_MS,
  httpsAgent: telegramHttpsAgent,
  validateStatus: () => true,
  headers: {
    "Content-Type": "application/json",
  },
});

const recentUpdateIds = new Set<number>();

export type TelegramRuntimeDiagnostics = {
  botTokenValid: boolean | null;
  botUsername: string | null;
  lastTokenError: string | null;
  webhookRegistered: boolean | null;
  registeredWebhookUrl: string | null;
  lastWebhookError: string | null;
  pollingActive: boolean;
  lastPollOkAt: string | null;
  lastPollError: string | null;
  lastIncomingUpdateAt: string | null;
  lastReplyError: string | null;
};

const runtimeState: TelegramRuntimeDiagnostics = {
  botTokenValid: null,
  botUsername: null,
  lastTokenError: null,
  webhookRegistered: null,
  registeredWebhookUrl: null,
  lastWebhookError: null,
  pollingActive: false,
  lastPollOkAt: null,
  lastPollError: null,
  lastIncomingUpdateAt: null,
  lastReplyError: null,
};

let webhookRegistrationInFlight: Promise<void> | null = null;
let lastAutoWebhookAttemptAt = 0;

let cachedLiveTelegramCheck: {
  expiresAt: number;
  data: {
    botTokenValid: boolean;
    botUsername: string | null;
    webhookUrl: string | null;
    pendingUpdateCount: number | null;
    lastTelegramWebhookError: string | null;
  };
} | null = null;

export function getTelegramRuntimeDiagnostics(): TelegramRuntimeDiagnostics {
  return { ...runtimeState };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function markUpdateSeen(update: Record<string, unknown>): boolean {
  const updateId = update.update_id;
  if (typeof updateId !== "number" || !Number.isSafeInteger(updateId)) {
    return false;
  }
  if (recentUpdateIds.has(updateId)) {
    return true;
  }
  recentUpdateIds.add(updateId);
  if (recentUpdateIds.size > MAX_SEEN_UPDATES) {
    const oldest = recentUpdateIds.values().next().value;
    if (oldest !== undefined) {
      recentUpdateIds.delete(oldest);
    }
  }
  return false;
}

function sendTypingAction(botToken: string, chatId: number | string): void {
  void telegramClient
    .post(
      `https://api.telegram.org/bot${botToken}/sendChatAction`,
      { chat_id: chatId, action: "typing" },
      { timeout: 3_000 },
    )
    .catch(() => undefined);
}

export async function verifyBotToken(botToken: string): Promise<boolean> {
  try {
    const response = await telegramClient.get(
      `https://api.telegram.org/bot${botToken}/getMe`,
    );
    const data = asObject(response.data);
    if (response.status === 200 && data?.ok === true) {
      const result = asObject(data.result);
      runtimeState.botTokenValid = true;
      runtimeState.botUsername =
        typeof result?.username === "string" ? result.username : null;
      runtimeState.lastTokenError = null;
      return true;
    }

    const description =
      typeof data?.description === "string"
        ? data.description
        : `Telegram getMe returned HTTP ${response.status}`;
    runtimeState.botTokenValid = false;
    runtimeState.lastTokenError = description;
    console.error("[Telegram Bot] Bot token check failed:", description);
    return false;
  } catch (error) {
    runtimeState.lastTokenError =
      error instanceof Error ? error.message : "Unable to reach Telegram API";
    return false;
  }
}

export async function syncBotCommands(botToken: string): Promise<void> {
  try {
    await telegramClient.post(
      `https://api.telegram.org/bot${botToken}/setMyCommands`,
      { commands: BOT_FATHER_COMMANDS },
    );
  } catch {
    // Non-fatal: bot works even if setMyCommands fails transiently.
  }
}

function stripHtmlTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"');
}

export async function sendTelegramMessage(
  botToken: string,
  chatId: number | string,
  htmlText: string,
  replyToMessageId?: number,
): Promise<void> {
  const basePayload: Record<string, unknown> = {
    chat_id: chatId,
    text: htmlText,
    parse_mode: "HTML",
    disable_web_page_preview: true,
  };

  const withReplyPayload: Record<string, unknown> =
    typeof replyToMessageId === "number" && Number.isSafeInteger(replyToMessageId)
      ? {
          ...basePayload,
          reply_parameters: {
            message_id: replyToMessageId,
            allow_sending_without_reply: true,
          },
        }
      : basePayload;

  let response = await telegramClient.post(
    `https://api.telegram.org/bot${botToken}/sendMessage`,
    withReplyPayload,
  );

  // Retry once without reply_parameters if Telegram rejected the quoted message reference.
  if (response.status === 400 && "reply_parameters" in withReplyPayload) {
    response = await telegramClient.post(
      `https://api.telegram.org/bot${botToken}/sendMessage`,
      basePayload,
    );
  }

  // Fallback to plain text if Telegram HTML entity parsing ever fails.
  if (response.status === 400) {
    response = await telegramClient.post(
      `https://api.telegram.org/bot${botToken}/sendMessage`,
      {
        chat_id: chatId,
        text: stripHtmlTags(htmlText),
        disable_web_page_preview: true,
      },
    );
  }

  if (response.status < 200 || response.status >= 300) {
    const data = asObject(response.data);
    const description =
      typeof data?.description === "string"
        ? data.description
        : `HTTP ${response.status}`;
    runtimeState.lastReplyError = description;
    console.error("[Telegram Bot] Failed to deliver reply", {
      status: response.status,
      description,
    });
  } else {
    runtimeState.lastReplyError = null;
  }
}

export async function processTelegramUpdate(
  botToken: string,
  update: Record<string, unknown>,
): Promise<void> {
  if (markUpdateSeen(update)) {
    return;
  }

  runtimeState.lastIncomingUpdateAt = new Date().toISOString();

  const message =
    asObject(update.message) ?? asObject(update.edited_message);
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

    sendTypingAction(botToken, rawChatId);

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

async function attemptSetWebhook(
  botToken: string,
  webhookUrl: string,
): Promise<boolean> {
  const payload: Record<string, unknown> = {
    url: webhookUrl,
    allowed_updates: ["message", "edited_message"],
  };

  const secret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (secret) {
    if (!isValidWebhookSecret(secret)) {
      const msg =
        "TELEGRAM_WEBHOOK_SECRET contains invalid characters. Telegram allows only A-Z, a-z, 0-9, _ and -.";
      runtimeState.webhookRegistered = false;
      runtimeState.lastWebhookError = msg;
      console.error(`[Telegram Bot] ${msg}`);
      return false;
    }
    payload.secret_token = secret;
  }

  try {
    const response = await telegramClient.post(
      `https://api.telegram.org/bot${botToken}/setWebhook`,
      payload,
    );
    const data = asObject(response.data);
    if (response.status === 200 && data?.ok === true) {
      runtimeState.webhookRegistered = true;
      runtimeState.registeredWebhookUrl = webhookUrl;
      runtimeState.lastWebhookError = null;
      cachedLiveTelegramCheck = null;
      console.info(`[Telegram Bot] Auto-registered webhook: ${webhookUrl}`);
      return true;
    }

    const description =
      typeof data?.description === "string"
        ? data.description
        : `HTTP ${response.status}`;
    runtimeState.webhookRegistered = false;
    runtimeState.lastWebhookError = description;
    console.warn("[Telegram Bot] Auto-register webhook failed", {
      status: response.status,
      description,
    });
    return false;
  } catch (error) {
    runtimeState.webhookRegistered = false;
    runtimeState.lastWebhookError =
      error instanceof Error ? error.message : "Unable to contact Telegram API";
    console.warn("[Telegram Bot] Unable to auto-register webhook.");
    return false;
  }
}

export async function registerWebhookOnBoot(
  fallbackOrigin?: string,
): Promise<void> {
  if (webhookRegistrationInFlight) {
    return webhookRegistrationInFlight;
  }

  const run = async () => {
    const botToken = normalizeBotToken(process.env.TELEGRAM_BOT_TOKEN);
    if (!botToken) {
      console.warn(
        "[Telegram Bot] TELEGRAM_BOT_TOKEN is not configured; bot is idle.",
      );
      return;
    }

    if (runtimeState.botTokenValid !== true) {
      const valid = await verifyBotToken(botToken);
      if (!valid && runtimeState.botTokenValid === false) {
        return;
      }
    }

    await syncBotCommands(botToken);

    if (process.env.AUTO_REGISTER_WEBHOOK === "0") return;

    const baseUrl = resolvePublicBaseUrl(process.env) ?? fallbackOrigin;
    const webhookUrl = buildWebhookUrl(baseUrl);
    if (!webhookUrl || webhookUrl.startsWith("http://localhost")) {
      runtimeState.lastWebhookError =
        "No public HTTPS URL detected yet (set APP_URL or RENDER_EXTERNAL_URL, or switch to TELEGRAM_MODE=polling).";
      console.warn(`[Telegram Bot] ${runtimeState.lastWebhookError}`);
      return;
    }

    if (await attemptSetWebhook(botToken, webhookUrl)) {
      return;
    }

    for (const delayMs of WEBHOOK_RETRY_DELAYS_MS) {
      await sleep(delayMs);
      if (await attemptSetWebhook(botToken, webhookUrl)) {
        return;
      }
    }
  };

  webhookRegistrationInFlight = run().finally(() => {
    webhookRegistrationInFlight = null;
  });
  return webhookRegistrationInFlight;
}

export function ensureWebhookFromRequestOrigin(
  fallbackOrigin?: string,
): void {
  const mode = process.env.TELEGRAM_MODE?.trim().toLowerCase();
  if (mode === "polling") return;
  if (process.env.AUTO_REGISTER_WEBHOOK === "0") return;

  const botToken = normalizeBotToken(process.env.TELEGRAM_BOT_TOKEN);
  if (!botToken) return;

  if (runtimeState.webhookRegistered === true) return;
  if (webhookRegistrationInFlight) return;

  const now = Date.now();
  if (now - lastAutoWebhookAttemptAt < 30_000) return;
  lastAutoWebhookAttemptAt = now;

  void registerWebhookOnBoot(fallbackOrigin);
}

export async function fetchLiveTelegramDiagnostics(botToken: string): Promise<{
  botTokenValid: boolean;
  botUsername: string | null;
  webhookUrl: string | null;
  pendingUpdateCount: number | null;
  lastTelegramWebhookError: string | null;
}> {
  const now = Date.now();
  if (cachedLiveTelegramCheck && cachedLiveTelegramCheck.expiresAt > now) {
    return cachedLiveTelegramCheck.data;
  }

  const [meRes, infoRes] = await Promise.allSettled([
    telegramClient.get(`https://api.telegram.org/bot${botToken}/getMe`, {
      timeout: 5_000,
    }),
    telegramClient.get(
      `https://api.telegram.org/bot${botToken}/getWebhookInfo`,
      { timeout: 5_000 },
    ),
  ]);

  let botTokenValid = runtimeState.botTokenValid ?? false;
  let botUsername = runtimeState.botUsername;

  if (meRes.status === "fulfilled") {
    const meData = asObject(meRes.value.data);
    if (meRes.value.status === 200 && meData?.ok === true) {
      const meResult = asObject(meData.result);
      botTokenValid = true;
      botUsername =
        typeof meResult?.username === "string" ? meResult.username : null;
      runtimeState.botTokenValid = true;
      runtimeState.botUsername = botUsername;
      runtimeState.lastTokenError = null;
    } else {
      botTokenValid = false;
      runtimeState.botTokenValid = false;
      runtimeState.lastTokenError =
        typeof meData?.description === "string"
          ? meData.description
          : `HTTP ${meRes.value.status}`;
    }
  }

  let webhookUrl: string | null = null;
  let pendingUpdateCount: number | null = null;
  let lastTelegramWebhookError: string | null = null;

  if (infoRes.status === "fulfilled") {
    const infoData = asObject(infoRes.value.data);
    if (infoRes.value.status === 200 && infoData?.ok === true) {
      const infoResult = asObject(infoData.result);
      const rawUrl =
        typeof infoResult?.url === "string" ? infoResult.url.trim() : "";
      webhookUrl = rawUrl || null;
      pendingUpdateCount =
        typeof infoResult?.pending_update_count === "number"
          ? infoResult.pending_update_count
          : null;
      lastTelegramWebhookError =
        typeof infoResult?.last_error_message === "string" &&
        infoResult.last_error_message.trim()
          ? infoResult.last_error_message.trim()
          : null;
      if (webhookUrl) {
        runtimeState.webhookRegistered = true;
        runtimeState.registeredWebhookUrl = webhookUrl;
      }
    }
  }

  const snapshot = {
    botTokenValid,
    botUsername,
    webhookUrl,
    pendingUpdateCount,
    lastTelegramWebhookError,
  };

  cachedLiveTelegramCheck = {
    expiresAt: now + LIVE_CHECK_CACHE_MS,
    data: snapshot,
  };

  return snapshot;
}

const globalForPolling = globalThis as unknown as {
  __telegramPollingStarted?: boolean;
};

async function clearWebhookForPolling(botToken: string): Promise<void> {
  try {
    await telegramClient.post(
      `https://api.telegram.org/bot${botToken}/deleteWebhook`,
      { drop_pending_updates: false },
    );
  } catch {
    // Proceed to polling; loop will re-clear if Telegram responds 409.
  }
}

export function startTelegramPollingIfEnabled(): void {
  const mode = process.env.TELEGRAM_MODE?.trim().toLowerCase();
  if (mode !== "polling") return;

  const botToken = normalizeBotToken(process.env.TELEGRAM_BOT_TOKEN);
  if (!botToken) {
    console.warn(
      "[Telegram Polling] TELEGRAM_MODE=polling is set, but TELEGRAM_BOT_TOKEN is missing.",
    );
    return;
  }

  if (globalForPolling.__telegramPollingStarted) return;
  globalForPolling.__telegramPollingStarted = true;
  runtimeState.pollingActive = true;

  void (async () => {
    await verifyBotToken(botToken);
    await clearWebhookForPolling(botToken);
    await syncBotCommands(botToken);
    console.info("[Telegram Polling] Started long-polling loop for bot updates.");
    let offset = 0;

    while (true) {
      try {
        const response = await telegramClient.post(
          `https://api.telegram.org/bot${botToken}/getUpdates`,
          {
            offset,
            timeout: POLL_TIMEOUT_SECONDS,
            allowed_updates: ["message", "edited_message"],
          },
          {
            timeout: (POLL_TIMEOUT_SECONDS + 10) * 1000,
          },
        );

        const data = asObject(response.data);
        if (response.status === 200 && data?.ok === true && Array.isArray(data.result)) {
          runtimeState.lastPollOkAt = new Date().toISOString();
          runtimeState.lastPollError = null;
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
          const description =
            typeof data?.description === "string"
              ? data.description
              : `HTTP ${response.status}`;
          runtimeState.lastPollError = description;
          console.warn("[Telegram Polling] Unexpected getUpdates response", {
            status: response.status,
            description,
          });
          if (
            response.status === 409 &&
            description.toLowerCase().includes("webhook")
          ) {
            await clearWebhookForPolling(botToken);
          }
          await sleep(POLL_RETRY_DELAY_MS);
        }
      } catch (error) {
        runtimeState.lastPollError =
          error instanceof Error ? error.message : "Polling network error";
        await sleep(POLL_RETRY_DELAY_MS);
      }
    }
  })();
}
