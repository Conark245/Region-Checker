import axios, { type AxiosError, type AxiosResponse } from "axios";

export type GameKind = "mlbb" | "mcgg" | "pubg" | "genshin" | "freefire";

export const ALL_GAMES: readonly GameKind[] = [
  "mlbb",
  "mcgg",
  "pubg",
  "freefire",
  "genshin",
];

export type JsonObject = Record<string, unknown>;

export type Session = {
  csrfToken: string;
  cookieHeader: string;
  expiresAt: number;
};

export type DoubleDiamondTier = {
  name: string;
  category: "double_diamond";
  eligible: boolean;
  status: "Available" | "Unavailable";
};

export type PassPackTier = {
  name: string;
  category: "pass_bundle";
  eligible: boolean;
  status: "Available" | "Unavailable";
  limitChecked?: boolean;
  sku?: string;
};

export type EligiblePack = {
  name?: string;
  label?: string;
  category?: string;
  diamonds?: number | string;
  bonus?: number | string;
  eligible?: boolean;
  status?: string;
  [key: string]: unknown;
};

export type UnifiedCheckResult = {
  game: GameKind;
  userId: string;
  zoneId: string;
  username: string;
  region: string;
  isDoubleDiamond: boolean | null;
  eligiblePacks: EligiblePack[];
  passes?: PassPackTier[];
  rawFields: Record<string, unknown>;
  source: string;
};

export type CheckerErrorCode =
  | "BAD_REQUEST"
  | "INVALID_PLAYER"
  | "CLOUDFLARE_PROTECTED"
  | "UPSTREAM_RATE_LIMITED"
  | "UPSTREAM_TIMEOUT"
  | "UPSTREAM_UNAVAILABLE"
  | "UPSTREAM_BAD_RESPONSE";

export class CheckerApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: CheckerErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "CheckerApiError";
  }
}

export const SESSION_SAFETY_WINDOW_MS = 5_000;
export const MAX_BODY_BYTES = 4_096;

export const GAME_LABELS: Record<GameKind, string> = {
  mlbb: "Mobile Legends: Bang Bang",
  mcgg: "Magic Chess: Go Go",
  pubg: "PUBG Mobile",
  freefire: "Free Fire",
  genshin: "Genshin Impact",
};

export const GAME_SHORT_LABELS: Record<GameKind, string> = {
  mlbb: "MLBB",
  mcgg: "MCGG",
  pubg: "PUBG",
  freefire: "Free Fire",
  genshin: "Genshin",
};

export function gameDisplayLabel(game: GameKind): string {
  return GAME_LABELS[game];
}

export function gameShortLabel(game: GameKind): string {
  return GAME_SHORT_LABELS[game];
}

export const GENSHIN_SERVERS = [
  { value: "", label: "Auto-detect from UID" },
  { value: "os_asia", label: "Asia" },
  { value: "os_usa", label: "America (NA)" },
  { value: "os_euro", label: "Europe" },
  { value: "os_cht", label: "TW / HK / MO" },
] as const;

export const GENSHIN_SERVER_LABELS: Record<string, string> = {
  os_asia: "Asia",
  os_usa: "America (NA)",
  os_euro: "Europe",
  os_cht: "TW / HK / MO",
};

const regionDisplayNames = new Intl.DisplayNames(["en"], { type: "region" });

export function formatRegionCode(rawCode: string | undefined | null): string {
  const trimmed = (rawCode ?? "").trim();
  if (!trimmed) return "";

  const upper = trimmed.toUpperCase();
  if (/^[A-Z]{2}$/.test(upper)) {
    try {
      const name = regionDisplayNames.of(upper);
      if (name && name.toUpperCase() !== upper) {
        return `${name} (${upper})`;
      }
    } catch {
      return upper;
    }
    return upper;
  }

  return trimmed;
}

export function cleanPlayerName(raw: string): string {
  const stripped = raw.replace(/[\u0000-\u001F\u007F]/g, "").trim();
  if (!stripped) return "";

  try {
    return decodeURIComponent(stripped.replace(/\+/g, " ")).trim();
  } catch {
    return stripped.replace(/\+/g, " ").trim();
  }
}

/**
 * Normalizes optional Genshin server selection / Telegram aliases.
 * Empty input -> "" (auto-detect from UID).
 * Unrecognized non-empty input -> null.
 */
export function normalizeGenshinServer(raw?: string | null): string | null {
  const cleaned = (raw ?? "").trim().toLowerCase();
  if (!cleaned || cleaned === "auto" || cleaned === "autodetect") {
    return "";
  }

  if (cleaned === "os_asia" || cleaned === "asia") return "os_asia";
  if (
    cleaned === "os_usa" ||
    cleaned === "usa" ||
    cleaned === "na" ||
    cleaned === "america" ||
    cleaned === "us"
  ) {
    return "os_usa";
  }
  if (
    cleaned === "os_euro" ||
    cleaned === "euro" ||
    cleaned === "eu" ||
    cleaned === "europe"
  ) {
    return "os_euro";
  }
  if (
    cleaned === "os_cht" ||
    cleaned === "cht" ||
    cleaned === "tw" ||
    cleaned === "hk" ||
    cleaned === "mo" ||
    cleaned === "sar"
  ) {
    return "os_cht";
  }

  return null;
}

export function isGameKind(value: unknown): value is GameKind {
  return (
    typeof value === "string" &&
    (ALL_GAMES as readonly string[]).includes(value)
  );
}

export function asObject(value: unknown): JsonObject | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as JsonObject;
  }

  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as JsonObject)
        : null;
    } catch {
      return null;
    }
  }

  return null;
}

export function normalizeId(value: unknown): string | null {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value >= 0 ? String(value) : null;
  }

  if (typeof value !== "string") return null;

  const id = value.trim();
  return /^\d{1,32}$/.test(id) ? id : null;
}

export function firstString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) {
      return String(value);
    }
  }
  return undefined;
}

export function getSetCookies(response: AxiosResponse): string[] {
  const value = response.headers["set-cookie"] as unknown;

  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string");
  }

  return typeof value === "string" ? [value] : [];
}

export function buildCookieHeader(setCookies: string[]): string {
  return setCookies
    .map((cookie) => cookie.split(";", 1)[0]?.trim())
    .filter((cookie): cookie is string => Boolean(cookie))
    .join("; ");
}

export function mergeCookies(current: string, setCookies: string[]): string {
  const cookies = new Map<string, string>();

  const add = (pair: string) => {
    const index = pair.indexOf("=");
    if (index <= 0) return;
    cookies.set(pair.slice(0, index).trim(), pair.slice(index + 1).trim());
  };

  current
    .split(";")
    .map((item) => item.trim())
    .filter(Boolean)
    .forEach(add);

  setCookies.forEach((cookie) => {
    const pair = cookie.split(";", 1)[0]?.trim();
    if (pair) add(pair);
  });

  return [...cookies.entries()]
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
}

export function extractCsrfToken(html: string): string | null {
  const patterns = [
    /<meta[^>]*name=["']csrf-token["'][^>]*content=["']([^"']+)["'][^>]*>/i,
    /<meta[^>]*content=["']([^"']+)["'][^>]*name=["']csrf-token["'][^>]*>/i,
    /X-CSRF-TOKEN["']?\s*:\s*["']([^"']+)["']/i,
  ];

  for (const pattern of patterns) {
    const token = html.match(pattern)?.[1];
    if (token) return token;
  }

  return null;
}

export function isSessionValid(session: Session | null): session is Session {
  return Boolean(
    session &&
      session.csrfToken &&
      session.cookieHeader &&
      session.expiresAt - SESSION_SAFETY_WINDOW_MS > Date.now(),
  );
}

export function isCloudflareHtmlOrHeaders(
  status: number,
  body: unknown,
  headers?: Record<string, unknown>,
): boolean {
  const serverHeader = String(headers?.server ?? headers?.Server ?? "").toLowerCase();
  const text = typeof body === "string" ? body.toLowerCase() : "";

  if (
    text.includes("attention required! | cloudflare") ||
    text.includes("cf-browser-verification") ||
    text.includes("just a moment...") ||
    text.includes("cdn-cgi/challenge-platform") ||
    text.includes("__cf_chl_")
  ) {
    return true;
  }

  if ((status === 403 || status === 503) && serverHeader.includes("cloudflare")) {
    return true;
  }

  return false;
}

export function statusToError(
  status: number,
  context: string,
  gameLabel = "Region Checker",
): CheckerApiError {
  if ([400, 404, 422].includes(status)) {
    return new CheckerApiError(
      404,
      "INVALID_PLAYER",
      `Invalid ${gameLabel} Player ID or Server/Zone ID.`,
    );
  }

  if (status === 429) {
    return new CheckerApiError(
      503,
      "UPSTREAM_RATE_LIMITED",
      `${gameLabel} checker is temporarily busy. Please try again shortly.`,
    );
  }

  if ([408, 504].includes(status)) {
    return new CheckerApiError(
      504,
      "UPSTREAM_TIMEOUT",
      `${gameLabel} checker timed out during ${context}.`,
    );
  }

  if (status >= 500) {
    return new CheckerApiError(
      502,
      "UPSTREAM_UNAVAILABLE",
      `${gameLabel} checker is unavailable during ${context}.`,
    );
  }

  return new CheckerApiError(
    502,
    "UPSTREAM_BAD_RESPONSE",
    `${gameLabel} checker returned an unexpected response during ${context}.`,
  );
}

export function transportToError(
  error: unknown,
  gameLabel = "Region Checker",
): CheckerApiError {
  if (error instanceof CheckerApiError) return error;

  if (axios.isAxiosError(error)) {
    const axiosError = error as AxiosError;
    const code = axiosError.code ?? "";

    if (
      code === "ETIMEDOUT" ||
      code === "ECONNABORTED" ||
      axiosError.message.toLowerCase().includes("timeout")
    ) {
      return new CheckerApiError(
        504,
        "UPSTREAM_TIMEOUT",
        `${gameLabel} checker request timed out.`,
      );
    }

    if (axiosError.response) {
      return statusToError(
        axiosError.response.status,
        "upstream request",
        gameLabel,
      );
    }
  }

  return new CheckerApiError(
    502,
    "UPSTREAM_UNAVAILABLE",
    `Failed to communicate with the ${gameLabel} checker service.`,
  );
}
