import {
  SUPPORTED_GAMES,
  checkRegionAccount,
  normalizeGenshinServer,
} from "./region-checker";
import {
  CheckerApiError,
  type GameKind,
  type UnifiedCheckResult,
  normalizeId,
} from "./checker-shared";

export function checkGameAccount(
  game: GameKind,
  rawUserId: unknown,
  rawZoneId?: unknown,
): Promise<UnifiedCheckResult> {
  const userId = normalizeId(rawUserId);
  if (!userId) {
    return Promise.reject(
      new CheckerApiError(
        400,
        "BAD_REQUEST",
        "Bad Request: userId must be a numeric string or safe integer.",
      ),
    );
  }

  const config = SUPPORTED_GAMES[game];

  if (config.needsZone) {
    const zoneId = normalizeId(rawZoneId);
    if (!zoneId) {
      return Promise.reject(
        new CheckerApiError(
          400,
          "BAD_REQUEST",
          `Bad Request: ${config.shortLabel} requires a numeric zoneId.`,
        ),
      );
    }

    return checkRegionAccount(game, userId, zoneId);
  }

  if (game === "genshin") {
    const rawServer =
      typeof rawZoneId === "string"
        ? rawZoneId
        : rawZoneId === undefined || rawZoneId === null
          ? ""
          : String(rawZoneId);
    const server = normalizeGenshinServer(rawServer);
    if (server === null) {
      return Promise.reject(
        new CheckerApiError(
          400,
          "BAD_REQUEST",
          "Bad Request: Genshin server must be auto, os_asia, os_usa, os_euro, or os_cht.",
        ),
      );
    }
    return checkRegionAccount("genshin", userId, server);
  }

  return checkRegionAccount(game, userId, "");
}
