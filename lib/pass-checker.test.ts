import test from "node:test";
import assert from "node:assert/strict";
import { extractPassBundlesFromMobaPay } from "./pass-checker";

test("extractPassBundlesFromMobaPay parses MLBB passes and bundles cleanly", () => {
  const result = extractPassBundlesFromMobaPay(
    {
      code: 0,
      message: "OK",
      data: {
        user_info: { code: 0, user_name: "TestMLBB" },
        shop_info: {
          good_list: [
            {
              id: 129103,
              title: "Twilight Pass",
              sku: "growthplan_5_mt_ru_new_805",
              goods_limit: {
                reached_limit: true,
                game_limit: true,
                app_limit_is_over: false,
              },
            },
            {
              id: 131208,
              title: "Monthly Epic Bundle",
              sku: "com.moonton.skin_70_mt_ru",
              goods_limit: {
                reached_limit: false,
                game_limit: true,
                app_limit_is_over: false,
              },
            },
            {
              id: 129102,
              title: "Weekly Diamond Pass",
              sku: "com.moonton.diamond_mt_ru_one_time_weekly_diamond_new",
              goods_limit: {
                reached_limit: false,
                game_limit: false,
                app_limit_is_over: false,
              },
            },
            {
              id: 131207,
              title: "Weekly Elite Bundle",
              sku: "com.moonton.skin_69_mt_ru",
              goods_limit: {
                reached_limit: false,
                game_limit: true,
                app_limit_is_over: false,
              },
            },
            {
              id: 129092,
              title: "50+5",
              sku: "com.moonton.diamond_mt_ru_new_80",
              goods_limit: {
                reached_limit: false,
                game_limit: false,
                app_limit_is_over: false,
              },
            },
          ],
        },
      },
    },
    "mlbb",
  );

  assert.ok(result);
  assert.equal(result.summary, "Available (3/4)");
  assert.deepEqual(
    result.packs.map((p) => `${p.name}:${p.status}:${p.limitChecked}`),
    [
      "Weekly Diamond Pass:Available:false",
      "Weekly Elite Bundle:Available:true",
      "Monthly Epic Bundle:Available:true",
      "Twilight Pass:Unavailable:true",
    ],
  );
});

test("extractPassBundlesFromMobaPay parses MCGG Weekly Card and Battle Bounty and excludes promo draws", () => {
  const result = extractPassBundlesFromMobaPay(
    {
      code: 0,
      data: {
        user_info: { code: 0, user_name: "TestMCGG" },
        shop_info: {
          good_list: [
            {
              id: 129753,
              title: "Battle for Discounts",
              sku: "redenvelops_diamond_mt_ph_3rdpayment_mcgg_skindraw_1",
              goods_limit: { reached_limit: false, game_limit: true },
            },
            {
              id: 126912,
              title: "Lukas‘s Battle Bounty",
              sku: "growthplan_mc_diamond_mt_andweb_1",
              goods_limit: { reached_limit: true, game_limit: true },
            },
            {
              id: 126136,
              title: "Weekly Card",
              sku: "one_time_weekly_diamond_mt_id_mc2",
              goods_limit: { reached_limit: false, game_limit: false },
            },
            {
              id: 125096,
              title: "11+1",
              sku: "com.moonton.diamond_mt_id_mc2_11",
              goods_limit: { reached_limit: false, game_limit: false },
            },
          ],
        },
      },
    },
    "mcgg",
  );

  assert.ok(result);
  assert.equal(result.summary, "Available (1/2)");
  assert.deepEqual(
    result.packs.map((p) => `${p.name}:${p.status}`),
    ["Weekly Card:Available", "Lukas's Battle Bounty:Unavailable"],
  );
});

test("extractPassBundlesFromMobaPay returns null on invalid account or unsupported games", () => {
  assert.equal(
    extractPassBundlesFromMobaPay(
      {
        code: 0,
        data: {
          user_info: { code: -1, user_name: "" },
          shop_info: { good_list: [] },
        },
      },
      "mlbb",
    ),
    null,
  );
  assert.equal(extractPassBundlesFromMobaPay({ code: 0 }, "pubg"), null);
});

test("extractPassBundlesFromMobaPay extracts username and Double Diamond shelves for fallback", () => {
  const result = extractPassBundlesFromMobaPay(
    {
      code: 0,
      data: {
        user_info: { code: 0, user_name: "FallbackHero" },
        shop_info: {
          good_list: [],
          shelf_location: [
            {
              title: "Double Diamonds on First Recharge",
              goods: [
                {
                  id: 1,
                  title: "50+50",
                  sku: "com.moonton.diamond_mt_ru_50",
                  goods_limit: { reached_limit: false, app_limit_is_over: false },
                },
                {
                  id: 2,
                  title: "150+150",
                  sku: "com.moonton.diamond_mt_ru_150",
                  goods_limit: { reached_limit: true, app_limit_is_over: false },
                },
                {
                  id: 3,
                  title: "250+250",
                  sku: "com.moonton.diamond_mt_ru_250",
                  goods_limit: { reached_limit: false, app_limit_is_over: false },
                },
                {
                  id: 4,
                  title: "500+500",
                  sku: "com.moonton.diamond_mt_ru_500",
                  goods_limit: { reached_limit: true, app_limit_is_over: false },
                },
              ],
            },
          ],
        },
      },
    },
    "mlbb",
  );

  assert.ok(result);
  assert.equal(result.username, "FallbackHero");
  assert.equal(result.isDoubleDiamond, true);
  assert.equal(result.doubleDiamondSummary, "2/4 Available (50+50, 250+250)");
  assert.deepEqual(
    result.doubleDiamondTiers.map((t) => `${t.name}:${t.status}`),
    [
      "50+50 Diamonds:Available",
      "150+150 Diamonds:Unavailable",
      "250+250 Diamonds:Available",
      "500+500 Diamonds:Unavailable",
    ],
  );
});
