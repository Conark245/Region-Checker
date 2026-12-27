import axios, { type AxiosInstance } from "axios";
import https from "node:https";
import {
  asObject,
  firstString,
  type GameKind,
  type JsonObject,
  type PassPackTier,
} from "./checker-shared";

const MOBAPAY_API_URL = "https://api.mobapay.com/api/app_shop";
const MOBAPAY_ORIGIN = "https://www.mobapay.com";
const REQUEST_TIMEOUT_MS = 5_500;
const MAX_BODY_BYTES = 1_500_000;

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) " +
  "AppleWebKit/537.36 (KHTML, like Gecko) " +
  "Chrome/124.0.0.0 Safari/537.36";

type MobaPayGameConfig = {
  appId: string;
  country: string;
  shopId: string;
};

const MOBAPAY_GAMES: Partial<Record<GameKind, MobaPayGameConfig>> = {
  mlbb: {
    appId: "100000",
    // RU exposes Weekly Diamond Pass, Weekly Elite Bundle, Monthly Epic Bundle, and Twilight Pass.
    country: "RU",
    shopId: "1001",
  },
  mcgg: {
    appId: "124526",
    // ID exposes Weekly Card and MCGG pass/growthplan bundles alongside Double Diamond shelves.
    country: "ID",
    shopId: "1001",
  },
};

const httpsAgent = new https.Agent({
  keepAlive: true,
  maxSockets: 40,
  maxFreeSockets: 8,
});

const mobapayClient: AxiosInstance = axios.create({
  timeout: REQUEST_TIMEOUT_MS,
  httpsAgent,
  maxRedirects: 2,
  maxContentLength: MAX_BODY_BYTES,
  validateStatus: () => true,
  transitional: { clarifyTimeoutError: true },
  headers: {
    "User-Agent": USER_AGENT,
    Accept: "application/json, text/plain, */*",
    Origin: MOBAPAY_ORIGIN,
    Referer: `${MOBAPAY_ORIGIN}/`,
  },
});

export type PassBundleLookupResult = {
  packs: PassPackTier[];
  summary: string;
};

const PASS_TITLE_PATTERN =
  /\b(?:weekly|monthly|pass|twilight|elite|epic|bundle|card|bounty|starlight|membership|subscription)\b/i;

const PASS_SKU_PATTERN =
  /(?:weekly_diamond|growthplan_|twilight|skin_69|skin_70|one_time_weekly|starlight|membership)/i;

const EXCLUDED_SKU_PATTERN = /(?:redenvelops_|firstcharge_)/i;
const PLAIN_DIAMOND_TITLE_PATTERN = /^\d+(?:\s*\+\s*\d+)?$/;

function normalizePassTitle(raw: string): string {
  return raw
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function isPassOrBundleGood(item: JsonObject, title: string, sku: string): boolean {
  if (!title) return false;
  if (EXCLUDED_SKU_PATTERN.test(sku)) return false;
  if (PLAIN_DIAMOND_TITLE_PATTERN.test(title)) return false;
  if (PASS_SKU_PATTERN.test(sku)) return true;
  if (PASS_TITLE_PATTERN.test(title)) return true;

  const limit = asObject(item.goods_limit);
  return limit?.game_limit === true;
}

function sortOrderForPass(title: string): number {
  const lower = title.toLowerCase();
  if (lower.includes("weekly diamond pass") || lower.includes("weekly card")) {
    return 10;
  }
  if (lower.includes("weekly elite")) return 20;
  if (lower.includes("monthly epic")) return 30;
  if (lower.includes("twilight pass")) return 40;
  if (lower.includes("starlight")) return 50;
  return 100;
}

export function buildPassesSummary(packs: PassPackTier[]): string {
  if (packs.length === 0) return "";
  const available = packs.filter((p) => p.eligible).length;
  const label = available > 0 ? "Available" : "Unavailable";
  return `${label} (${available}/${packs.length})`;
}

/**
 * Extracts MLBB / MCGG passes and limited bundles (e.g. Weekly Diamond Pass,
 * Weekly Elite Bundle, Monthly Epic Bundle, Twilight Pass, Weekly Card,
 * Battle Bounty) from a MobaPay app_shop JSON payload.
 */
export function extractPassBundlesFromMobaPay(
  raw: unknown,
  game: GameKind,
): PassBundleLookupResult | null {
  if (game !== "mlbb" && game !== "mcgg") return null;

  const root = asObject(raw);
  if (!root || root.code !== 0) return null;

  const data = asObject(root.data);
  if (!data) return null;

  const userInfo = asObject(data.user_info);
  if (!userInfo || userInfo.code !== 0) return null;

  const shopInfo = asObject(data.shop_info);
  const rawGoodList = shopInfo?.good_list;
  if (!Array.isArray(rawGoodList)) return null;

  const seenNames = new Set<string>();
  const packs: PassPackTier[] = [];

  for (const entry of rawGoodList) {
    const item = asObject(entry);
    if (!item) continue;

    const rawTitle = firstString(item.title, item.name) ?? "";
    const title = normalizePassTitle(rawTitle);
    const sku = firstString(item.sku) ?? "";

    if (!isPassOrBundleGood(item, title, sku)) continue;

    const dedupeKey = title.toLowerCase();
    if (seenNames.has(dedupeKey)) continue;
    seenNames.add(dedupeKey);

    const limit = asObject(item.goods_limit);
    const reachedLimit = limit?.reached_limit === true;
    const appLimitOver = limit?.app_limit_is_over === true;
    const eligible = !reachedLimit && !appLimitOver;
    const limitChecked =
      limit?.game_limit === true || reachedLimit || appLimitOver;

    const pack: PassPackTier = {
      name: title,
      category: "pass_bundle",
      eligible,
      status: eligible ? "Available" : "Unavailable",
      limitChecked,
    };
    if (sku) {
      pack.sku = sku;
    }

    packs.push(pack);
  }

  if (packs.length === 0) return null;

  packs.sort((a, b) => sortOrderForPass(a.name) - sortOrderForPass(b.name));

  return {
    packs,
    summary: buildPassesSummary(packs),
  };
}

/**
 * Fetches pass/bundle availability from MobaPay for MLBB and MCGG.
 * Returns null cleanly on unsupported games, invalid accounts, or upstream errors
 * so the primary region & double-diamond lookup never fails.
 */
export async function fetchPassBundles(
  game: GameKind,
  userId: string,
  zoneId: string,
): Promise<PassBundleLookupResult | null> {
  const config = MOBAPAY_GAMES[game];
  if (!config || !userId || !zoneId) return null;

  try {
    const response = await mobapayClient.get<unknown>(MOBAPAY_API_URL, {
      params: {
        app_id: config.appId,
        game_user_key: userId,
        game_server_key: zoneId,
        country: config.country,
        language: "en",
        scene: "normal",
        net: "android",
        shop_id: config.shopId,
      },
    });

    if (response.status < 200 || response.status >= 300) {
      return null;
    }

    return extractPassBundlesFromMobaPay(response.data, game);
  } catch {
    return null;
  }
}
