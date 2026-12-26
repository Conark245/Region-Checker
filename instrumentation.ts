export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { registerWebhookOnBoot, startTelegramPollingIfEnabled } =
      await import("./lib/telegram-runtime");

    const mode = process.env.TELEGRAM_MODE?.trim().toLowerCase();
    if (mode === "polling") {
      startTelegramPollingIfEnabled();
      return;
    }

    await registerWebhookOnBoot();
  }
}
