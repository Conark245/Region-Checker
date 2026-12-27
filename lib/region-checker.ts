import axios, { type AxiosInstance, type AxiosResponse } from "axios";
import https from "node:https";
import {
  CheckerApiError,
  GENSHIN_SERVER_LABELS,
  GENSHIN_SERVERS,
  type DoubleDiamondTier,
  type GameKind,
  type Session,
  type UnifiedCheckResult,
  asObject,
  buildCookieHeader,
  cleanPlayerName,
  extractCsrfToken,
  firstString,
  formatRegionCode,
  gameShortLabel,
  getSetCookies,
  isCloudflareHtmlOrHeaders,
  isSessionValid,
  mergeCookies,
  normalizeGenshinServer,
  statusToError,
  transportToError,
} from "./checker-shared";
import { fetchPassBundles } from "./pass-checker";

const UPSTREAM_ORIGIN = "https://buzzgamingshop.com";
const UPSTREAM_PAGE_URL = `${UPSTREAM_ORIGIN}/region-checker`;
const UPSTREAM_VALIDATE_URL = `${UPSTREAM_ORIGIN}/api/validate-account`;

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) " +
  "AppleWebKit/537.36 (KHTML, like Gecko) " +
  "Chrome/124.0.0.0 Safari/537.36";

const REQUEST_TIMEOUT_MS = 8_000;
const SESSION_TTL_MS = 3 * 60_000;
const MAX_UPSTREAM_BODY_BYTES = 1_500_000;
const DD_AMOUNTS = [50, 150, 250, 500] as const;

export type GameCheckerConfig = {
  game: GameKind;
  gameId: string;
  gameCode: string;
  label: string;
  shortLabel: string;
  needsZone: boolean;
  hasDoubleDiamond: boolean;
};

export const SUPPORTED_GAMES: Record<GameKind, GameCheckerConfig> = {
  mlbb: {
    game: "mlbb",
    gameId: "1",
    gameCode: "mlbb",
    label: "Mobile Legends: Bang Bang",
    shortLabel: "MLBB",
    needsZone: true,
    hasDoubleDiamond: true,
  },
  mcgg: {
    game: "mcgg",
    gameId: "14",
    gameCode: "magicchess",
    label: "Magic Chess: Go Go",
    shortLabel: "MCGG",
    needsZone: true,
    hasDoubleDiamond: true,
  },
  freefire: {
    game: "freefire",
    gameId: "2",
    gameCode: "freefire",
    label: "Free Fire",
    shortLabel: "Free Fire",
    needsZone: false,
    hasDoubleDiamond: false,
  },
  pubg: {
    game: "pubg",
    gameId: "3",
    gameCode: "pubg",
    label: "PUBG Mobile",
    shortLabel: "PUBG",
    needsZone: false,
    hasDoubleDiamond: false,
  },
  genshin: {
    game: "genshin",
    gameId: "4",
    gameCode: "genshin",
    label: "Genshin Impact",
    shortLabel: "Genshin",
    needsZone: false,
    hasDoubleDiamond: false,
  },
};

export { GENSHIN_SERVERS, GENSHIN_SERVER_LABELS, normalizeGenshinServer };

const httpsAgent = new https.Agent({
  keepAlive: true,
  maxSockets: 80,
  maxFreeSockets: 16,
});

const upstreamClient: AxiosInstance = axios.create({
  timeout: REQUEST_TIMEOUT_MS,
  httpsAgent,
  maxRedirects: 3,
  maxContentLength: MAX_UPSTREAM_BODY_BYTES,
  maxBodyLength: 32 * 1024,
  validateStatus: () => true,
  transitional: { clarifyTimeoutError: true },
  headers: {
    "User-Agent": USER_AGENT,
    Accept: "application/json, text/plain, */*",
  },
});

let cachedSession: Session | null = null;
let sessionInFlight: Promise<Session> | null = null;
const checksInFlight = new Map<string, Promise<UnifiedCheckResult>>();

export function extractUnavailableAmounts(variations: unknown): Set<number> {
  const amounts = new Set<number>();
  const items = Array.isArray(variations)
    ? variations
    : variations && typeof variations === "object"
      ? Object.values(variations as Record<string, unknown>)
      : null;

  if (!items) return amounts;

  for (const item of items) {
    const text = String(item);
    for (const amount of DD_AMOUNTS) {
      const pattern = new RegExp(`(?:^|_)${amount}(?:\\D|$)`);
      if (pattern.test(text)) {
        amounts.add(amount);
      }
    }
  }

  return amounts;
}

export function formatCheckerRegion(
  regionCodeRaw: string | undefined,
  regionNameRaw: string | undefined,
): string {
  const code = regionCodeRaw?.trim() ?? "";
  const name = regionNameRaw?.trim() ?? "";

  if (name && code && /^[A-Za-z]{2}$/.test(code)) {
    const upperCode = code.toUpperCase();
    if (name.toUpperCase() === upperCode) {
      return formatRegionCode(upperCode) || upperCode;
    }
    return `${name} (${upperCode})`;
  }

  if (name) return name;
  if (code) return formatRegionCode(code) || code;
  return "Unknown";
}

function buildDoubleDiamondSummary(unavailableVariations: unknown): {
  isDoubleDiamond: boolean;
  packs: DoubleDiamondTier[];
  rawFields: Record<string, unknown>;
} {
  const unavailableAmounts = extractUnavailableAmounts(unavailableVariations);
  const packs: DoubleDiamondTier[] = DD_AMOUNTS.map((amount) => {
    const isUnavailable = unavailableAmounts.has(amount);
    return {
      name: `${amount}+${amount} Diamonds`,
      category: "double_diamond",
      eligible: !isUnavailable,
      status: isUnavailable ? "Unavailable" : "Available",
    };
  });

  const eligiblePacks = packs.filter((pack) => pack.eligible);
  const usedPacks = packs.filter((pack) => !pack.eligible);
  const eligibleLabels = eligiblePacks.map((pack) =>
    pack.name.replace(/\s+Diamonds$/i, ""),
  );

  const rawFields: Record<string, unknown> = {
    double_diamond_summary:
      eligiblePacks.length > 0
        ? `${eligiblePacks.length}/${packs.length} Available (${eligibleLabels.join(", ")})`
        : `0/${packs.length} Available (All Unavailable)`,
  };

  if (usedPacks.length > 0) {
    rawFields.unavailable_double_diamond = usedPacks
      .map((pack) => pack.name.replace(/\s+Diamonds$/i, ""))
      .join(", ");
  }

  return {
    isDoubleDiamond: eligiblePacks.length > 0,
    packs,
    rawFields,
  };
}

function parseGenshinAdventureRank(message: string | undefined): string | null {
  if (!message) return null;
  const match = message.match(/\|\s*(AR\s*\d+)\b/i);
  return match ? match[1].replace(/\s+/g, "") : null;
}

export function normalizeCheckerResult(
  raw: unknown,
  game: GameKind,
  userId: string,
  zoneId = "",
): UnifiedCheckResult {
  const config = SUPPORTED_GAMES[game];
  const root = asObject(raw);

  if (!root) {
    throw new CheckerApiError(
      502,
      "UPSTREAM_BAD_RESPONSE",
      `${config.shortLabel} checker returned malformed data.`,
    );
  }

  const upstreamMessage = firstString(root.message, root.error);

  if (root.is_valid === false || root.success === false) {
    throw new CheckerApiError(
      404,
      "INVALID_PLAYER",
      upstreamMessage ||
        (config.needsZone
          ? `Invalid ${config.shortLabel} Player ID or Zone ID.`
          : `Invalid ${config.shortLabel} Player ID.`),
    );
  }

  const rawUsername = firstString(
    root.ign,
    root.username,
    root.nickname,
    root.name,
  );
  const username = rawUsername ? cleanPlayerName(rawUsername) : "";

  if (!username) {
    throw new CheckerApiError(
      404,
      "INVALID_PLAYER",
      upstreamMessage ||
        (config.needsZone
          ? `Invalid ${config.shortLabel} Player ID or Zone ID.`
          : `Invalid ${config.shortLabel} Player ID.`),
    );
  }

  let region = formatCheckerRegion(
    firstString(root.region),
    firstString(root.region_name),
  );

  if (
    game === "genshin" &&
    region.toLowerCase() === "global" &&
    zoneId &&
    GENSHIN_SERVER_LABELS[zoneId]
  ) {
    region = GENSHIN_SERVER_LABELS[zoneId];
  }

  const rawFields: Record<string, unknown> = {};
  let isDoubleDiamond: boolean | null = null;
  let eligiblePacks: DoubleDiamondTier[] = [];

  if (config.hasDoubleDiamond) {
    const dd = buildDoubleDiamondSummary(root.unavailable_variations);
    isDoubleDiamond = dd.isDoubleDiamond;
    eligiblePacks = dd.packs;
    Object.assign(rawFields, dd.rawFields);
  }

  if (game === "genshin") {
    const ar = parseGenshinAdventureRank(upstreamMessage);
    if (ar) {
      rawFields.adventure_rank = ar;
    }
    if (zoneId && GENSHIN_SERVER_LABELS[zoneId]) {
      rawFields.selected_server = `${GENSHIN_SERVER_LABELS[zoneId]} (${zoneId})`;
    }
  }

  return {
    game,
    userId,
    zoneId,
    username,
    region,
    isDoubleDiamond,
    eligiblePacks,
    rawFields,
    source: "region-checker",
  };
}

async function fetchSession(): Promise<Session> {
  try {
    const response = await upstreamClient.get<string>(UPSTREAM_PAGE_URL, {
      responseType: "text",
      headers: {
        Accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
    });

    if (
      isCloudflareHtmlOrHeaders(
        response.status,
        response.data,
        response.headers as Record<string, unknown>,
      )
    ) {
      throw new CheckerApiError(
        503,
        "CLOUDFLARE_PROTECTED",
        "Upstream checker temporarily challenged the automated request.",
      );
    }

    if (response.status < 200 || response.status >= 300) {
      throw statusToError(response.status, "session handshake", "Region Checker");
    }

    const html = typeof response.data === "string" ? response.data : "";
    const csrfToken = extractCsrfToken(html);
    const cookieHeader = buildCookieHeader(getSetCookies(response));

    if (!csrfToken || !cookieHeader) {
      throw new CheckerApiError(
        502,
        "UPSTREAM_BAD_RESPONSE",
        "Upstream checker returned an incomplete session handshake.",
      );
    }

    const session: Session = {
      csrfToken,
      cookieHeader,
      expiresAt: Date.now() + SESSION_TTL_MS,
    };

    cachedSession = session;
    return session;
  } catch (error) {
    throw transportToError(error, "Region Checker");
  }
}

function getSession(): Promise<Session> {
  if (isSessionValid(cachedSession)) {
    return Promise.resolve(cachedSession);
  }

  if (sessionInFlight) return sessionInFlight;

  sessionInFlight = fetchSession().finally(() => {
    sessionInFlight = null;
  });

  return sessionInFlight;
}

function invalidateSession(session: Session): void {
  if (cachedSession?.csrfToken === session.csrfToken) {
    cachedSession = null;
  }
}

function updateSessionCookies(
  session: Session,
  response: AxiosResponse,
): void {
  const setCookies = getSetCookies(response);
  if (setCookies.length === 0) return;
  if (cachedSession?.csrfToken !== session.csrfToken) return;

  cachedSession = {
    ...cachedSession,
    cookieHeader: mergeCookies(cachedSession.cookieHeader, setCookies),
  };
}

function isSessionRejected(status: number): boolean {
  return status === 401 || status === 403 || status === 419;
}

async function sendValidateAccount(
  config: GameCheckerConfig,
  userId: string,
  zoneId: string,
  session: Session,
): Promise<AxiosResponse<unknown>> {
  const body: Record<string, unknown> = {
    gameid: config.gameId,
    game_code: config.gameCode,
    user_id: userId,
    skip_region_check: 1,
  };

  if (zoneId) {
    body.server_id = zoneId;
  }

  return upstreamClient.post<unknown>(UPSTREAM_VALIDATE_URL, body, {
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-CSRF-TOKEN": session.csrfToken,
      Cookie: session.cookieHeader,
      Origin: UPSTREAM_ORIGIN,
      Referer: UPSTREAM_PAGE_URL,
      "X-Requested-With": "XMLHttpRequest",
    },
  });
}

async function performRegionCheck(
  game: GameKind,
  userId: string,
  zoneId = "",
): Promise<UnifiedCheckResult> {
  const config = SUPPORTED_GAMES[game];
  const label = gameShortLabel(game);

  let session = await getSession();
  let response = await sendValidateAccount(config, userId, zoneId, session);
  updateSessionCookies(session, response);

  if (
    isCloudflareHtmlOrHeaders(
      response.status,
      response.data,
      response.headers as Record<string, unknown>,
    )
  ) {
    throw new CheckerApiError(
      503,
      "CLOUDFLARE_PROTECTED",
      `${label} checker was temporarily challenged by Cloudflare.`,
    );
  }

  // Refresh session once when CSRF/session cookie expires.
  if (isSessionRejected(response.status)) {
    invalidateSession(session);
    session = await getSession();
    response = await sendValidateAccount(config, userId, zoneId, session);
    updateSessionCookies(session, response);
  }

  if (response.status === 404 && asObject(response.data)) {
    return normalizeCheckerResult(response.data, game, userId, zoneId);
  }

  if (response.status < 200 || response.status >= 300) {
    throw statusToError(response.status, "account check", label);
  }

  return normalizeCheckerResult(response.data, game, userId, zoneId);
}

async function performFullCheck(
  game: GameKind,
  userId: string,
  zoneId = "",
): Promise<UnifiedCheckResult> {
  const config = SUPPORTED_GAMES[game];
  const shouldFetchPasses = config.hasDoubleDiamond && Boolean(zoneId);

  const [regionResult, passResult] = await Promise.all([
    performRegionCheck(game, userId, zoneId),
    shouldFetchPasses
      ? fetchPassBundles(game, userId, zoneId)
      : Promise.resolve(null),
  ]);

  if (!passResult || passResult.packs.length === 0) {
    return regionResult;
  }

  return {
    ...regionResult,
    passes: passResult.packs,
    rawFields: {
      ...regionResult.rawFields,
      passes_summary: passResult.summary,
    },
    source: `${regionResult.source}+mobapay`,
  };
}

export function checkRegionAccount(
  game: GameKind,
  userId: string,
  zoneId = "",
): Promise<UnifiedCheckResult> {
  const key = `${game}:${userId}:${zoneId}`;
  const existing = checksInFlight.get(key);
  if (existing) return existing;

  const request = performFullCheck(game, userId, zoneId).finally(() => {
    checksInFlight.delete(key);
  });

  checksInFlight.set(key, request);
  return request;
}
