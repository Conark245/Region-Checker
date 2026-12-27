import {
  normalizeGenshinServer,
  type CheckerErrorCode,
  type EligiblePack,
  type GameKind,
  type PassPackTier,
  type UnifiedCheckResult,
} from "./checker-shared";

export type { GameKind, UnifiedCheckResult };

export type ParsedBotCommand =
  | { type: "start" }
  | { type: "help" }
  | { type: "check"; game: GameKind; userId: string; zoneId: string }
  | { type: "usage_error"; game: GameKind; message: string }
  | { type: "ignore" };

export type BotReplyTemplateOptions = {
  headerMlbb: string;
  headerMcgg: string;
  headerPubg: string;
  headerFreeFire: string;
  headerGenshin: string;
  showCopyableId: boolean;
  showDoubleDiamond: boolean;
  showEligiblePacks: boolean;
  showPasses?: boolean;
  showAllFields: boolean;
  showSource: boolean;
  compactMode: boolean;
};

export const DEFAULT_TEMPLATE_OPTIONS: BotReplyTemplateOptions = {
  headerMlbb: "MLBB Account Info",
  headerMcgg: "MCGG Account Info",
  headerPubg: "PUBG Mobile Account Info",
  headerFreeFire: "Free Fire Account Info",
  headerGenshin: "Genshin Impact Account Info",
  showCopyableId: true,
  showDoubleDiamond: true,
  showEligiblePacks: true,
  showPasses: true,
  showAllFields: true,
  showSource: false,
  compactMode: false,
};

export const BOT_FATHER_COMMANDS = [
  { command: "ml", description: "Check MLBB region, Double Diamond & passes" },
  { command: "mcgg", description: "Check MCGG region, Double Diamond & passes" },
  { command: "pubg", description: "Check PUBG Mobile player region (.pubg ID)" },
  { command: "ff", description: "Check Free Fire player region (.ff ID)" },
  { command: "genshin", description: "Check Genshin Impact UID & server (.gi UID)" },
  { command: "check", description: "Alias for MLBB region, Double Diamond & passes" },
  { command: "help", description: "Show command examples and usage" },
  { command: "start", description: "Start the region checker bot" },
] as const;

export function formatBotFatherCommandsText(): string {
  return BOT_FATHER_COMMANDS.map(
    (entry) => `${entry.command} - ${entry.description}`,
  ).join("\n");
}

export function humanizeFieldKey(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

export function formatFieldValue(value: unknown): string {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) {
    if (value.length === 0) return "None";
    return value
      .map((item) =>
        typeof item === "object" && item !== null
          ? JSON.stringify(item)
          : String(item),
      )
      .join(", ");
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function normalizeAvailabilityStatus(raw: string): "Available" | "Unavailable" | string {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (
    ["used", "false", "no", "0", "purchased"].includes(lower) ||
    lower.includes("unavailable") ||
    lower.includes("not available") ||
    lower.includes("limit reached") ||
    lower.includes("ineligible")
  ) {
    return "Unavailable";
  }
  if (
    ["true", "yes", "1"].includes(lower) ||
    lower.includes("available") ||
    lower.includes("eligible")
  ) {
    return "Available";
  }
  return trimmed;
}

function getTierStatus(pack: EligiblePack): "Available" | "Unavailable" | null {
  if (typeof pack.eligible === "boolean") {
    return pack.eligible ? "Available" : "Unavailable";
  }
  if (typeof pack.status === "string" && pack.status.trim()) {
    const normalized = normalizeAvailabilityStatus(pack.status);
    if (normalized === "Available" || normalized === "Unavailable") {
      return normalized;
    }
  }
  return null;
}

function getTierName(pack: EligiblePack): string {
  if (typeof pack.name === "string" && pack.name.trim()) {
    return pack.name.trim();
  }
  if (typeof pack.label === "string" && pack.label.trim()) {
    return pack.label.trim();
  }
  if (pack.diamonds !== undefined) {
    return `${pack.diamonds} Diamonds`;
  }
  return "Double Diamond Tier";
}

function formatDoubleDiamondTierHtml(pack: unknown): string {
  if (!pack || typeof pack !== "object" || Array.isArray(pack)) {
    return `• ${escapeTelegramHtml(String(pack))}`;
  }

  const obj = pack as EligiblePack;
  const name = escapeTelegramHtml(getTierName(obj));
  const status = getTierStatus(obj);

  if (status === "Available") {
    return `🟢 ${name}: <b>Available</b>`;
  }
  if (status === "Unavailable") {
    return `🔴 ${name}: <b>Unavailable</b>`;
  }
  return `• ${name}`;
}

function formatPassTierHtml(pack: PassPackTier): string {
  const name = escapeTelegramHtml(pack.name);
  return pack.eligible
    ? `🟢 ${name}: <b>Available</b>`
    : `🔴 ${name}: <b>Unavailable</b>`;
}

function normalizeNumericToken(raw: string): string | null {
  const cleaned = raw.trim();
  return /^\d{1,32}$/.test(cleaned) ? cleaned : null;
}

function parseIdZonePair(
  rawArgs: string,
): { userId: string; zoneId: string } | null {
  const trimmed = rawArgs.trim();
  if (!trimmed) return null;

  const match = trimmed.match(
    /^(\d{1,32})\s*(?:\(\s*(\d{1,32})\s*\)|[,|\-/\s]+\s*(\d{1,32}))$/,
  );
  if (!match) return null;

  const userId = normalizeNumericToken(match[1]);
  const zoneId = normalizeNumericToken(match[2] ?? match[3] ?? "");

  if (!userId || !zoneId) return null;
  return { userId, zoneId };
}

function parseSingleNumericId(rawArgs: string): string | null {
  const trimmed = rawArgs.trim();
  return /^\d{1,32}$/.test(trimmed) ? trimmed : null;
}

function parseGenshinArgs(
  rawArgs: string,
): { userId: string; zoneId: string } | null {
  const trimmed = rawArgs.trim();
  if (!trimmed) return null;

  const match = trimmed.match(/^(\d{1,32})(?:\s+\(?([^\s()]+)\)?)?$/);
  if (!match) return null;

  const userId = normalizeNumericToken(match[1]);
  if (!userId) return null;

  const server = normalizeGenshinServer(match[2]);
  if (server === null) return null;

  return { userId, zoneId: server };
}

function usageMessageForGame(game: GameKind): string {
  switch (game) {
    case "mcgg":
      return (
        "Please enter a valid MCGG Player ID and Zone ID.\n" +
        "Examples:\n" +
        ".mcgg 12345 1001\n" +
        ".mcgg 12345 (1001)"
      );
    case "pubg":
      return (
        "Please enter a valid PUBG Mobile Player ID.\n" +
        "Examples:\n" +
        ".pubg 5123456789\n" +
        "/pubg 5123456789"
      );
    case "freefire":
      return (
        "Please enter a valid Free Fire Player ID.\n" +
        "Examples:\n" +
        ".ff 1234567890\n" +
        "/ff 1234567890"
      );
    case "genshin":
      return (
        "Please enter a valid Genshin Impact UID (and optional server: asia, na, eu, cht).\n" +
        "Examples:\n" +
        ".gi 800000001\n" +
        ".genshin 800000001 asia"
      );
    case "mlbb":
    default:
      return (
        "Please enter a valid MLBB Player ID and Zone ID.\n" +
        "Examples:\n" +
        ".ml 123456789 2345\n" +
        ".ml 123456789 (2345)"
      );
  }
}

/**
 * Parses incoming Telegram text messages for all five supported games:
 * - .ml / .mlbb / /ml / /check <userId> <zoneId>
 * - .mcgg / /mcgg <userId> <zoneId>
 * - .pubg / /pubg <userId>
 * - .ff / .freefire / /ff / /freefire <userId>
 * - .genshin / .gi / /genshin / /gi <uid> [server]
 * Also supports /start, /help, .help.
 */
export function parseBotCommand(text: string): ParsedBotCommand {
  const input = text
    .replace(/[\u200B-\u200F\uFEFF]/g, "")
    .replace(/\u00A0/g, " ")
    .trim();
  if (!input) return { type: "ignore" };

  const cmdMatch = input.match(
    /^([./])([a-zA-Z][a-zA-Z0-9_]*)(?:@[a-zA-Z0-9_]+)?(?:\s+([\s\S]*))?$/,
  );

  if (!cmdMatch) {
    return { type: "ignore" };
  }

  const command = cmdMatch[2].toLowerCase();
  const args = (cmdMatch[3] ?? "").trim();

  if (command === "start") {
    return { type: "start" };
  }

  if (command === "help") {
    return { type: "help" };
  }

  if (command === "ml" || command === "mlbb" || command === "check") {
    const pair = parseIdZonePair(args);
    if (!pair) {
      return {
        type: "usage_error",
        game: "mlbb",
        message: usageMessageForGame("mlbb"),
      };
    }
    return { type: "check", game: "mlbb", ...pair };
  }

  if (command === "mcgg") {
    const pair = parseIdZonePair(args);
    if (!pair) {
      return {
        type: "usage_error",
        game: "mcgg",
        message: usageMessageForGame("mcgg"),
      };
    }
    return { type: "check", game: "mcgg", ...pair };
  }

  if (command === "pubg") {
    const userId = parseSingleNumericId(args);
    if (!userId) {
      return {
        type: "usage_error",
        game: "pubg",
        message: usageMessageForGame("pubg"),
      };
    }
    return { type: "check", game: "pubg", userId, zoneId: "" };
  }

  if (command === "ff" || command === "freefire") {
    const userId = parseSingleNumericId(args);
    if (!userId) {
      return {
        type: "usage_error",
        game: "freefire",
        message: usageMessageForGame("freefire"),
      };
    }
    return { type: "check", game: "freefire", userId, zoneId: "" };
  }

  if (command === "genshin" || command === "gi") {
    const parsed = parseGenshinArgs(args);
    if (!parsed) {
      return {
        type: "usage_error",
        game: "genshin",
        message: usageMessageForGame("genshin"),
      };
    }
    return { type: "check", game: "genshin", ...parsed };
  }

  return { type: "ignore" };
}

/**
 * Escapes untrusted text for Telegram HTML parse_mode.
 */
export function escapeTelegramHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function formatStartReplyHtml(): string {
  return [
    "<b>Multi-Game Region Checker Bot</b>",
    "",
    "Check player nickname, account region, Double Diamond, and pass/bundle status across MLBB, MCGG, PUBG Mobile, Free Fire, and Genshin Impact.",
    "",
    "<b>Commands</b>",
    "• <code>.ml 1234567 2002</code> — Mobile Legends: Bang Bang",
    "• <code>.mcgg 12345 1001</code> — Magic Chess: Go Go",
    "• <code>.pubg 5123456789</code> — PUBG Mobile",
    "• <code>.ff 1234567890</code> — Free Fire",
    "• <code>.gi 800000001 asia</code> — Genshin Impact",
    "• <code>/help</code> — Show all supported input formats",
  ].join("\n");
}

export function formatHelpReplyHtml(): string {
  return [
    "<b>How to Check an Account</b>",
    "",
    "<b>Mobile Legends: Bang Bang</b> (Region, Double Diamond &amp; Passes)",
    "• <code>.ml 1234567 2002</code> or <code>.ml 1234567 (2002)</code>",
    "• <code>/ml 1234567 2002</code> or <code>/check 1234567 2002</code>",
    "",
    "<b>Magic Chess: Go Go</b> (Region, Double Diamond &amp; Passes)",
    "• <code>.mcgg 12345 1001</code> or <code>.mcgg 12345 (1001)</code>",
    "",
    "<b>PUBG Mobile &amp; Free Fire</b>",
    "• <code>.pubg 5123456789</code> or <code>/pubg 5123456789</code>",
    "• <code>.ff 1234567890</code> or <code>.freefire 1234567890</code>",
    "",
    "<b>Genshin Impact</b> (server is optional: asia, na, eu, cht)",
    "• <code>.gi 800000001</code> (auto-detect from UID)",
    "• <code>.genshin 800000001 asia</code>",
    "",
    "Tip: In Telegram groups, disable BotFather Group Privacy (/setprivacy) so dot commands reach the bot.",
  ].join("\n");
}

function resolveHeaderForGame(
  game: GameKind,
  options: BotReplyTemplateOptions,
): string {
  switch (game) {
    case "mcgg":
      return options.headerMcgg || DEFAULT_TEMPLATE_OPTIONS.headerMcgg;
    case "pubg":
      return options.headerPubg || DEFAULT_TEMPLATE_OPTIONS.headerPubg;
    case "freefire":
      return options.headerFreeFire || DEFAULT_TEMPLATE_OPTIONS.headerFreeFire;
    case "genshin":
      return options.headerGenshin || DEFAULT_TEMPLATE_OPTIONS.headerGenshin;
    case "mlbb":
    default:
      return options.headerMlbb || DEFAULT_TEMPLATE_OPTIONS.headerMlbb;
  }
}

function summarizeDoubleDiamondCount(
  isDoubleDiamond: boolean,
  packs: EligiblePack[],
): string {
  if (packs.length === 0) {
    return isDoubleDiamond ? "Available" : "Unavailable";
  }

  let availableCount = 0;
  let counted = 0;
  for (const pack of packs) {
    const status = getTierStatus(pack);
    if (status) {
      counted += 1;
      if (status === "Available") availableCount += 1;
    }
  }

  if (counted === 0) {
    return isDoubleDiamond ? "Available" : "Unavailable";
  }

  const label = availableCount > 0 ? "Available" : "Unavailable";
  return `${label} (${availableCount}/${counted})`;
}

export function formatResultReplyHtml(
  result: UnifiedCheckResult,
  options: BotReplyTemplateOptions = DEFAULT_TEMPLATE_OPTIONS,
): string {
  const header = escapeTelegramHtml(resolveHeaderForGame(result.game, options));
  const safeUsername = escapeTelegramHtml(result.username);
  const safeRegion = escapeTelegramHtml(result.region);
  const safeId = escapeTelegramHtml(result.userId);
  const safeZone = escapeTelegramHtml(result.zoneId);

  const hasZone = Boolean(result.zoneId && result.zoneId.trim());
  const idDisplay = options.showCopyableId
    ? hasZone
      ? `<code>${safeId}</code> (<code>${safeZone}</code>)`
      : `<code>${safeId}</code>`
    : hasZone
      ? `${safeId} (${safeZone})`
      : safeId;

  const idLabel = result.game === "genshin" ? "UID" : "User ID";

  const showPassesSection =
    (options.showPasses ?? true) &&
    Array.isArray(result.passes) &&
    result.passes.length > 0;

  if (options.compactMode) {
    const parts = [
      `<b>${header}</b>`,
      `Name: <b>${safeUsername}</b> | ${idLabel}: ${idDisplay} | Region: <b>${safeRegion}</b>`,
    ];

    if (options.showDoubleDiamond && result.isDoubleDiamond !== null) {
      const ddSummary = summarizeDoubleDiamondCount(
        result.isDoubleDiamond,
        result.eligiblePacks,
      );
      const ddIcon = ddSummary.startsWith("Available") ? "🟢" : "🔴";
      parts.push(`Double Diamond: ${ddIcon} <b>${escapeTelegramHtml(ddSummary)}</b>`);
    }

    if (showPassesSection && result.passes) {
      const passSummary = result.passes
        .map((p) => `${p.eligible ? "🟢" : "🔴"} ${p.name}: ${p.eligible ? "Available" : "Unavailable"}`)
        .join(" | ");
      parts.push(`Passes: <b>${escapeTelegramHtml(passSummary)}</b>`);
    }

    if (options.showSource) {
      parts.push(`Source: ${escapeTelegramHtml(result.source)}`);
    }

    return parts.join("\n");
  }

  const lines = [
    `<b>${header}</b>`,
    "",
    `Player Name: <b>${safeUsername}</b>`,
    `${idLabel}: ${idDisplay}`,
    `Region: <b>${safeRegion}</b>`,
  ];

  if (options.showDoubleDiamond && result.isDoubleDiamond !== null) {
    const ddSummary = summarizeDoubleDiamondCount(
      result.isDoubleDiamond,
      result.eligiblePacks,
    );
    const ddIcon = ddSummary.startsWith("Available") ? "🟢" : "🔴";
    lines.push(`Double Diamond: ${ddIcon} <b>${escapeTelegramHtml(ddSummary)}</b>`);
  }

  const showTiers =
    options.showDoubleDiamond &&
    options.showEligiblePacks &&
    result.eligiblePacks.length > 0;

  if (showTiers) {
    lines.push("");
    lines.push("<b>Double Diamond Tiers</b>");
    for (const pack of result.eligiblePacks) {
      lines.push(formatDoubleDiamondTierHtml(pack));
    }
  }

  if (showPassesSection && result.passes) {
    lines.push("");
    lines.push("<b>Passes &amp; Bundles</b>");
    for (const pass of result.passes) {
      lines.push(formatPassTierHtml(pass));
    }
  }

  if (options.showAllFields) {
    const hiddenKeys = new Set<string>();
    if (showTiers || result.isDoubleDiamond !== null) {
      hiddenKeys.add("double_diamond_summary");
      hiddenKeys.add("unavailable_double_diamond");
    }
    if (showPassesSection) {
      hiddenKeys.add("passes_summary");
    }

    const extraEntries = Object.entries(result.rawFields).filter(
      ([key]) => !hiddenKeys.has(key),
    );

    if (extraEntries.length > 0) {
      lines.push("");
      lines.push("<b>Additional Details</b>");
      for (const [key, value] of extraEntries) {
        const formattedValue = formatFieldValue(value);
        if (!formattedValue) continue;
        lines.push(
          `${escapeTelegramHtml(humanizeFieldKey(key))}: <b>${escapeTelegramHtml(formattedValue)}</b>`,
        );
      }
    }
  }

  if (options.showSource) {
    lines.push("");
    lines.push(`Source: ${escapeTelegramHtml(result.source)}`);
  }

  const joined = lines.join("\n");
  return joined.length > 4000 ? `${joined.slice(0, 3990)}\n...` : joined;
}

export function formatErrorReplyHtml(
  code: CheckerErrorCode | "USAGE_ERROR",
  message: string,
): string {
  const heading =
    code === "CLOUDFLARE_PROTECTED"
      ? "Upstream Blocked by Cloudflare"
      : code === "INVALID_PLAYER"
        ? "Account Not Found"
        : code === "UPSTREAM_RATE_LIMITED"
          ? "Service Temporarily Busy"
          : code === "UPSTREAM_TIMEOUT"
            ? "Request Timed Out"
            : code === "USAGE_ERROR"
              ? "Invalid Command Format"
              : "Lookup Failed";

  return [`<b>${escapeTelegramHtml(heading)}</b>`, escapeTelegramHtml(message)].join("\n");
}

export function normalizeBotToken(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  let cleaned = raw.trim();
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  cleaned = cleaned.replace(/^bot(?=\d+:)/i, "");
  return cleaned || undefined;
}

export function isValidWebhookSecret(secret: string): boolean {
  return /^[A-Za-z0-9_-]{1,256}$/.test(secret);
}

function normalizeHttpOriginCandidate(raw?: string): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed || trimmed === "MY_APP_URL") return undefined;

  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : /^(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(trimmed)
      ? `http://${trimmed}`
      : `https://${trimmed}`;

  try {
    const parsed = new URL(withScheme);
    return parsed.origin;
  } catch {
    return undefined;
  }
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === "localhost" ||
    lower === "127.0.0.1" ||
    lower === "0.0.0.0" ||
    lower === "::1" ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal")
  ) {
    return true;
  }

  if (/^10\./.test(lower) || /^192\.168\./.test(lower)) {
    return true;
  }
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(lower)) {
    return true;
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(lower)) {
    return true;
  }
  return !lower.includes(".");
}

export function extractPublicHttpsOrigin(
  hostHeader?: string | null,
  protoHeader?: string | null,
): string | undefined {
  const rawHost = hostHeader?.split(",")[0]?.trim();
  if (!rawHost) return undefined;

  const rawProto = protoHeader?.split(",")[0]?.trim().toLowerCase() || "https";
  if (rawProto !== "https") return undefined;

  try {
    const parsed = new URL(`https://${rawHost}`);
    if (isPrivateOrLocalHostname(parsed.hostname)) {
      return undefined;
    }
    return parsed.origin;
  } catch {
    return undefined;
  }
}

/**
 * Resolves the deployment's public HTTPS URL across custom VPS APP_URL,
 * Render (RENDER_EXTERNAL_URL / RENDER_EXTERNAL_HOSTNAME), and Railway (RAILWAY_PUBLIC_DOMAIN).
 */
export function resolvePublicBaseUrl(
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  return (
    normalizeHttpOriginCandidate(env.APP_URL) ??
    normalizeHttpOriginCandidate(env.RENDER_EXTERNAL_URL) ??
    normalizeHttpOriginCandidate(env.RENDER_EXTERNAL_HOSTNAME) ??
    normalizeHttpOriginCandidate(env.RAILWAY_PUBLIC_DOMAIN)
  );
}

export function buildWebhookUrl(
  envAppUrl?: string,
  requestOrigin?: string,
): string | null {
  const candidates = [envAppUrl, requestOrigin].filter(
    (value): value is string => Boolean(value && value.trim()),
  );

  for (const candidate of candidates) {
    const trimmed = candidate.trim();
    if (trimmed === "MY_APP_URL") continue;
    try {
      const normalized = normalizeHttpOriginCandidate(trimmed);
      if (!normalized) continue;
      const parsed = new URL(normalized);
      if (parsed.protocol === "https:" || parsed.hostname === "localhost") {
        return `${parsed.origin}/api/telegram/webhook`;
      }
    } catch {
      continue;
    }
  }

  return null;
}
