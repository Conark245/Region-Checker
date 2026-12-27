import axios, { type AxiosError, type AxiosInstance } from "axios";
import https from "node:https";
import {
  asObject,
  cleanPlayerName,
  firstString,
  type DoubleDiamondTier,
  type GameKind,
  type JsonObject,
  type PassPackTier,
} from "./checker-shared";

const MOBAPAY_API_URL = "https://api.mobapay.com/api/app_shop";
const MOBAPAY_ORIGIN = "https://www.mobapay.com";
const REQUEST_TIMEOUT_MS = 8_000;
const RETRY_DELAY_MS = 250;
const MAX_BODY_BYTES = 1_500_000;
const DD_AMOUNTS = [50, 150, 250, 500] as const;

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
  keepAliveMsecs: 1_000,
  scheduling: "lifo",
  maxSockets: 40,
  maxFreeSockets: 8,
  timeout: REQUEST_TIMEOUT_MS,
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
  username: string;
  packs: PassPackTier[];
  summary: string;
  doubleDiamondTiers: DoubleDiamondTier[];
  isDoubleDiamond: boolean | null;
  doubleDiamondSummary: string;
};

const PASS_TITLE_PATTERN =
  /\b(?:weekly|monthly|pass|twilight|elite|epic|bundle|card|bounty|starlight|membership|subscription)\b/i;

const PASS_SKU_PATTERN =
  /(?:weekly_diamond|growthplan_|twilight|skin_69|skin_70|one_time_weekly|starlight|membership)/i;

const EXCLUDED_SKU_PATTERN = /(?:redenvelops_|firstcharge_)/i;
const PLAIN_DIAMOND_TITLE_PATTERN = /^\d+(?:\s*\+\s*\d+)?$/;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableMobaPayError(error: unknown): boolean {
  if (!axios.isAxiosError(error)) return false;
  const axiosErr = error as AxiosError;
  const code = axiosErr.code ?? "";
  const msg = axiosErr.message.toLowerCase();
  return (
    code === "ETIMEDOUT" ||
    code === "ECONNABORTED" ||
    code === "ECONNRESET" ||
    code === "EPIPE" ||
    code === "EAI_AGAIN" ||
    msg.includes("timeout") ||
    msg.includes("socket hang up")
  );
}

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

function extractDoubleDiamondTiersFromShelves(
  shopInfo: JsonObject | null,
): {
  tiers: DoubleDiamondTier[];
  isDoubleDiamond: boolean | null;
  summary: string;
} {
  const shelves = shopInfo?.shelf_location;
  if (!Array.isArray(shelves)) {
    return { tiers: [], isDoubleDiamond: null, summary: "" };
  }

  const found = new Map<number, boolean>();

  for (const rawShelf of shelves) {
    const shelf = asObject(rawShelf);
    const goods = shelf?.goods;
    if (!Array.isArray(goods)) continue;

    for (const rawGood of goods) {
      const good = asObject(rawGood);
      if (!good) continue;

      const title = firstString(good.title, good.name) ?? "";
      const sku = firstString(good.sku) ?? "";

      for (const amount of DD_AMOUNTS) {
        const titleMatch = new RegExp(`^${amount}\\s*\\+\\s*${amount}$`).test(title.trim());
        const skuMatch = new RegExp(`(?:^|_)${amount}(?:\\D|$)`).test(sku);
        if (titleMatch || skuMatch) {
          const limit = asObject(good.goods_limit);
          const unavailable =
            limit?.reached_limit === true || limit?.app_limit_is_over === true;
          found.set(amount, !unavailable);
          break;
        }
      }
    }
  }

  if (found.size === 0) {
    return { tiers: [], isDoubleDiamond: null, summary: "" };
  }

  const tiers: DoubleDiamondTier[] = DD_AMOUNTS.filter((amt) => found.has(amt)).map(
    (amount) => {
      const eligible = Boolean(found.get(amount));
      return {
        name: `${amount}+${amount} Diamonds`,
        category: "double_diamond",
        eligible,
        status: eligible ? "Available" : "Unavailable",
      };
    },
  );

  const eligibleTiers = tiers.filter((t) => t.eligible);
  const eligibleLabels = eligibleTiers.map((t) =>
    t.name.replace(/\s+Diamonds$/i, ""),
  );

  return {
    tiers,
    isDoubleDiamond: eligibleTiers.length > 0,
    summary:
      eligibleTiers.length > 0
        ? `${eligibleTiers.length}/${tiers.length} Available (${eligibleLabels.join(", ")})`
        : `0/${tiers.length} Available (All Unavailable)`,
  };
}

/**
 * Extracts MLBB / MCGG player name, passes/bundles, and Double Diamond tiers
 * from a MobaPay app_shop JSON payload.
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

  const rawName = firstString(userInfo.user_name, userInfo.username, userInfo.name) ?? "";
  const username = rawName ? cleanPlayerName(rawName) : "";

  const shopInfo = asObject(data.shop_info);
  const rawGoodList = shopInfo?.good_list;
  const seenNames = new Set<string>();
  const packs: PassPackTier[] = [];

  if (Array.isArray(rawGoodList)) {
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
  }

  packs.sort((a, b) => sortOrderForPass(a.name) - sortOrderForPass(b.name));
  const dd = extractDoubleDiamondTiersFromShelves(shopInfo);

  if (packs.length === 0 && dd.tiers.length === 0) return null;

  return {
    username,
    packs,
    summary: buildPassesSummary(packs),
    doubleDiamondTiers: dd.tiers,
    isDoubleDiamond: dd.isDoubleDiamond,
    doubleDiamondSummary: dd.summary,
  };
}

/**
 * Fetches pass/bundle (and fallback IGN / Double Diamond) availability from MobaPay
 * for MLBB and MCGG. Retries once with a fresh TCP/TLS connection on transient errors.
 * Returns null cleanly on unsupported games, invalid accounts, or upstream errors.
 */
export async function fetchPassBundles(
  game: GameKind,
  userId: string,
  zoneId: string,
): Promise<PassBundleLookupResult | null> {
  const config = MOBAPAY_GAMES[game];
  if (!config || !userId || !zoneId) return null;

  const params = {
    app_id: config.appId,
    game_user_key: userId,
    game_server_key: zoneId,
    country: config.country,
    language: "en",
    scene: "normal",
    net: "android",
    shop_id: config.shopId,
  };

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await mobapayClient.get<unknown>(MOBAPAY_API_URL, {
        params,
        timeout: attempt === 0 ? REQUEST_TIMEOUT_MS : REQUEST_TIMEOUT_MS + 2_000,
        headers: attempt === 0 ? undefined : { Connection: "close" },
      });

      if (response.status >= 500 && attempt === 0) {
        await sleep(RETRY_DELAY_MS);
        continue;
      }

      if (response.status < 200 || response.status >= 300) {
        return null;
      }

      return extractPassBundlesFromMobaPay(response.data, game);
    } catch (error) {
      if (attempt === 0 && isRetryableMobaPayError(error)) {
        await sleep(RETRY_DELAY_MS);
        continue;
      }
      return null;
    }
  }

  return null;
}
