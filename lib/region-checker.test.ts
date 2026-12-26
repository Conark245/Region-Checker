import test from "node:test";
import assert from "node:assert/strict";
import {
  SUPPORTED_GAMES,
  extractUnavailableAmounts,
  formatCheckerRegion,
  normalizeCheckerResult,
  normalizeGenshinServer,
} from "./region-checker";
import {
  buildCookieHeader,
  cleanPlayerName,
  extractCsrfToken,
  formatRegionCode,
  mergeCookies,
  normalizeId,
} from "./checker-shared";

test("normalizeId accepts valid numeric IDs and rejects invalid values", () => {
  assert.equal(normalizeId("123456789"), "123456789");
  assert.equal(normalizeId(" 2345 "), "2345");
  assert.equal(normalizeId(12345), "12345");
  assert.equal(normalizeId(""), null);
  assert.equal(normalizeId("12a34"), null);
  assert.equal(normalizeId(-1), null);
  assert.equal(normalizeId("1".repeat(33)), null);
});

test("extractCsrfToken and cookie helpers parse session handshake headers cleanly", () => {
  assert.equal(
    extractCsrfToken('<meta name="csrf-token" content="abc123token">'),
    "abc123token",
  );
  assert.equal(
    extractCsrfToken("<meta content='xyz789' name='csrf-token' />"),
    "xyz789",
  );

  const initial = buildCookieHeader([
    "XSRF-TOKEN=abc; Path=/; Secure",
    "app_session=111; HttpOnly",
  ]);
  assert.equal(initial, "XSRF-TOKEN=abc; app_session=111");

  const merged = mergeCookies(initial, [
    "app_session=222; Path=/",
    "extra=xyz; SameSite=Lax",
  ]);
  assert.equal(merged, "XSRF-TOKEN=abc; app_session=222; extra=xyz");
});

test("cleanPlayerName and formatRegionCode normalize names and country codes", () => {
  assert.equal(cleanPlayerName("\u0000Chloe+Einzbern"), "Chloe Einzbern");
  assert.equal(cleanPlayerName("Xaviera.Clever&62"), "Xaviera.Clever&62");
  assert.equal(formatRegionCode("id"), "Indonesia (ID)");
  assert.equal(formatRegionCode("PH"), "Philippines (PH)");
  assert.equal(formatRegionCode("mm"), "Myanmar (Burma) (MM)");
  assert.equal(formatRegionCode("sg"), "Singapore (SG)");
});

test("SUPPORTED_GAMES maps all five expected game IDs and codes", () => {
  assert.deepEqual(
    {
      mlbb: [SUPPORTED_GAMES.mlbb.gameId, SUPPORTED_GAMES.mlbb.gameCode, SUPPORTED_GAMES.mlbb.needsZone],
      mcgg: [SUPPORTED_GAMES.mcgg.gameId, SUPPORTED_GAMES.mcgg.gameCode, SUPPORTED_GAMES.mcgg.needsZone],
      freefire: [SUPPORTED_GAMES.freefire.gameId, SUPPORTED_GAMES.freefire.gameCode, SUPPORTED_GAMES.freefire.needsZone],
      pubg: [SUPPORTED_GAMES.pubg.gameId, SUPPORTED_GAMES.pubg.gameCode, SUPPORTED_GAMES.pubg.needsZone],
      genshin: [SUPPORTED_GAMES.genshin.gameId, SUPPORTED_GAMES.genshin.gameCode, SUPPORTED_GAMES.genshin.needsZone],
    },
    {
      mlbb: ["1", "mlbb", true],
      mcgg: ["14", "magicchess", true],
      freefire: ["2", "freefire", false],
      pubg: ["3", "pubg", false],
      genshin: ["4", "genshin", false],
    },
  );
});

test("normalizeGenshinServer maps friendly aliases and auto-detect cleanly", () => {
  assert.equal(normalizeGenshinServer(undefined), "");
  assert.equal(normalizeGenshinServer(""), "");
  assert.equal(normalizeGenshinServer("auto"), "");
  assert.equal(normalizeGenshinServer("asia"), "os_asia");
  assert.equal(normalizeGenshinServer("os_asia"), "os_asia");
  assert.equal(normalizeGenshinServer("NA"), "os_usa");
  assert.equal(normalizeGenshinServer("europe"), "os_euro");
  assert.equal(normalizeGenshinServer("TW"), "os_cht");
  assert.equal(normalizeGenshinServer("mars"), null);
});

test("extractUnavailableAmounts detects Double Diamond tier tokens reliably", () => {
  const amounts = extractUnavailableAmounts([
    "com.moonton.diamond_mt_ph_500_mcgg_web",
    "com.moonton.diamond_mt_id_150",
  ]);
  assert.equal(amounts.has(500), true);
  assert.equal(amounts.has(150), true);
  assert.equal(amounts.has(50), false);
  assert.equal(amounts.has(250), false);

  const objectAmounts = extractUnavailableAmounts({
    1: "com.moonton.diamond_mt_ph_250",
    3: 50,
  });
  assert.equal(objectAmounts.has(250), true);
  assert.equal(objectAmounts.has(50), true);
  assert.equal(objectAmounts.has(500), false);
});

test("formatCheckerRegion formats country codes and names consistently", () => {
  assert.equal(formatCheckerRegion("PH", "Philippines"), "Philippines (PH)");
  assert.equal(formatCheckerRegion("id", "Indonesia"), "Indonesia (ID)");
  assert.equal(formatCheckerRegion("Asia", "Asia"), "Asia");
  assert.equal(formatCheckerRegion("GLOBAL", "Global"), "Global");
});

test("normalizeCheckerResult parses MLBB account and marks all 4 Double Diamond tiers Available", () => {
  const result = normalizeCheckerResult(
    {
      success: true,
      is_valid: true,
      ign: "l VRM l RYPHER",
      region: "PH",
      region_flag: "🇵🇭",
      region_name: "Philippines",
      message: "Account verified: l VRM l RYPHER",
      unavailable_products: [],
      unavailable_variations: [],
    },
    "mlbb",
    "1234567",
    "2002",
  );

  assert.equal(result.game, "mlbb");
  assert.equal(result.username, "l VRM l RYPHER");
  assert.equal(result.region, "Philippines (PH)");
  assert.equal(result.isDoubleDiamond, true);
  assert.equal(result.eligiblePacks.length, 4);
  assert.equal(
    result.rawFields.double_diamond_summary,
    "4/4 Available (50+50, 150+150, 250+250, 500+500)",
  );
  assert.equal(result.source, "region-checker");
});

test("normalizeCheckerResult marks used MCGG Double Diamond tiers strictly as Unavailable", () => {
  const result = normalizeCheckerResult(
    {
      success: true,
      is_valid: true,
      ign: "Xaviera.Clever&62",
      region: "ID",
      region_name: "Indonesia",
      unavailable_variations: ["com.moonton.diamond_mt_ph_500_mcgg_web"],
    },
    "mcgg",
    "12345",
    "1001",
  );

  assert.equal(result.game, "mcgg");
  assert.equal(result.region, "Indonesia (ID)");
  assert.equal(result.isDoubleDiamond, true);
  assert.equal(
    result.rawFields.double_diamond_summary,
    "3/4 Available (50+50, 150+150, 250+250)",
  );
  assert.equal(result.rawFields.unavailable_double_diamond, "500+500");
  assert.deepEqual(
    (result.eligiblePacks as Array<{ name: string; status: string }>).map(
      (p) => `${p.name}:${p.status}`,
    ),
    [
      "50+50 Diamonds:Available",
      "150+150 Diamonds:Available",
      "250+250 Diamonds:Available",
      "500+500 Diamonds:Unavailable",
    ],
  );
});

test("normalizeCheckerResult marks isDoubleDiamond false when all 4 tiers are unavailable", () => {
  const result = normalizeCheckerResult(
    {
      success: true,
      is_valid: true,
      ign: "MaxedBuyer",
      region: "MM",
      region_name: "Myanmar",
      unavailable_variations: ["mlbb_50", "mlbb_150", "mlbb_250", "mlbb_500"],
    },
    "mlbb",
    "999888",
    "2002",
  );

  assert.equal(result.isDoubleDiamond, false);
  assert.equal(
    result.rawFields.double_diamond_summary,
    "0/4 Available (All Unavailable)",
  );
});

test("normalizeCheckerResult parses Genshin Impact with Adventure Rank cleanly", () => {
  const result = normalizeCheckerResult(
    {
      success: true,
      is_valid: true,
      ign: "CYn1",
      region: "Asia",
      region_name: "Asia",
      message: "✅ CYn1 | AR25 | Asia",
    },
    "genshin",
    "800000001",
    "os_asia",
  );

  assert.equal(result.game, "genshin");
  assert.equal(result.username, "CYn1");
  assert.equal(result.region, "Asia");
  assert.equal(result.isDoubleDiamond, null);
  assert.equal(result.eligiblePacks.length, 0);
  assert.equal(result.rawFields.adventure_rank, "AR25");
  assert.equal(result.rawFields.selected_server, "Asia (os_asia)");
});

test("normalizeCheckerResult parses PUBG and Free Fire results and throws INVALID_PLAYER on misses", () => {
  const pubg = normalizeCheckerResult(
    {
      success: true,
      is_valid: true,
      ign: "AceSniper",
      region: "GLOBAL",
      region_name: "Global",
    },
    "pubg",
    "5123456789",
    "",
  );
  assert.equal(pubg.game, "pubg");
  assert.equal(pubg.username, "AceSniper");
  assert.equal(pubg.region, "Global");

  assert.throws(
    () =>
      normalizeCheckerResult(
        {
          success: false,
          is_valid: false,
          ign: null,
          region: "BD",
          region_name: "Bangladesh",
          message: "Player not found.",
        },
        "freefire",
        "999999999",
        "",
      ),
    (error: unknown) =>
      error instanceof Error &&
      "code" in error &&
      (error as { code: string }).code === "INVALID_PLAYER",
  );
});
