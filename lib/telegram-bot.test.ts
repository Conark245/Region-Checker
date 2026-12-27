import test from "node:test";
import assert from "node:assert/strict";
import {
  buildWebhookUrl,
  DEFAULT_TEMPLATE_OPTIONS,
  escapeTelegramHtml,
  extractPublicHttpsOrigin,
  formatResultReplyHtml,
  isValidWebhookSecret,
  normalizeBotToken,
  parseBotCommand,
  resolvePublicBaseUrl,
} from "./telegram-bot";

test("parseBotCommand routes .ml, .mcgg, .pubg, .ff, and .gi commands correctly", () => {
  assert.deepEqual(parseBotCommand(".ml 123456789 2345"), {
    type: "check",
    game: "mlbb",
    userId: "123456789",
    zoneId: "2345",
  });

  assert.deepEqual(parseBotCommand(".ml 123456789(2345)"), {
    type: "check",
    game: "mlbb",
    userId: "123456789",
    zoneId: "2345",
  });

  assert.deepEqual(parseBotCommand(".mcgg 987654321 (1024)"), {
    type: "check",
    game: "mcgg",
    userId: "987654321",
    zoneId: "1024",
  });

  assert.deepEqual(parseBotCommand("/mcgg@MyRegionBot 555666 777"), {
    type: "check",
    game: "mcgg",
    userId: "555666",
    zoneId: "777",
  });

  assert.deepEqual(parseBotCommand("/check 111222 333"), {
    type: "check",
    game: "mlbb",
    userId: "111222",
    zoneId: "333",
  });

  assert.deepEqual(parseBotCommand(".pubg 5123456789"), {
    type: "check",
    game: "pubg",
    userId: "5123456789",
    zoneId: "",
  });

  assert.deepEqual(parseBotCommand(".ff 1234567890"), {
    type: "check",
    game: "freefire",
    userId: "1234567890",
    zoneId: "",
  });

  assert.deepEqual(parseBotCommand("/freefire 1234567890"), {
    type: "check",
    game: "freefire",
    userId: "1234567890",
    zoneId: "",
  });

  assert.deepEqual(parseBotCommand(".gi 800000001"), {
    type: "check",
    game: "genshin",
    userId: "800000001",
    zoneId: "",
  });

  assert.deepEqual(parseBotCommand(".genshin 800000001 asia"), {
    type: "check",
    game: "genshin",
    userId: "800000001",
    zoneId: "os_asia",
  });

  assert.deepEqual(parseBotCommand(".gi 800000001 (asia)"), {
    type: "check",
    game: "genshin",
    userId: "800000001",
    zoneId: "os_asia",
  });
});

test("parseBotCommand handles /start, /help, usage errors, and unrelated chatter", () => {
  assert.deepEqual(parseBotCommand("/start"), { type: "start" });
  assert.deepEqual(parseBotCommand(".help"), { type: "help" });

  const mlError = parseBotCommand(".ml abc");
  assert.equal(mlError.type, "usage_error");
  if (mlError.type === "usage_error") {
    assert.equal(mlError.game, "mlbb");
  }

  const mcggError = parseBotCommand(".mcgg");
  assert.equal(mcggError.type, "usage_error");
  if (mcggError.type === "usage_error") {
    assert.equal(mcggError.game, "mcgg");
  }

  const pubgError = parseBotCommand(".pubg");
  assert.equal(pubgError.type, "usage_error");
  if (pubgError.type === "usage_error") {
    assert.equal(pubgError.game, "pubg");
  }

  const giError = parseBotCommand(".gi 800000001 unknown_srv");
  assert.equal(giError.type, "usage_error");
  if (giError.type === "usage_error") {
    assert.equal(giError.game, "genshin");
  }

  assert.deepEqual(parseBotCommand("hello everyone"), { type: "ignore" });
  assert.deepEqual(parseBotCommand(".unknown 1 2"), { type: "ignore" });
});

test("escapeTelegramHtml prevents HTML injection from player usernames", () => {
  assert.equal(
    escapeTelegramHtml('<script>alert("x")</script> & <b>'),
    "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &lt;b&gt;",
  );
});

test("formatResultReplyHtml renders MLBB Double Diamond tiers cleanly with Available/Unavailable only", () => {
  const html = formatResultReplyHtml(
    {
      game: "mlbb",
      userId: "1234567",
      zoneId: "2002",
      username: "Pro<Player>",
      region: "Philippines (PH)",
      isDoubleDiamond: true,
      eligiblePacks: [
        { name: "50+50 Diamonds", eligible: true, status: "Available" },
        { name: "150+150 Diamonds", eligible: true, status: "Available" },
        { name: "250+250 Diamonds", eligible: false, status: "Unavailable" },
        { name: "500+500 Diamonds", eligible: false, status: "Unavailable" },
      ],
      rawFields: {
        double_diamond_summary: "2/4 Available (50+50, 150+150)",
        unavailable_double_diamond: "250+250, 500+500",
      },
      source: "region-checker",
    },
    {
      ...DEFAULT_TEMPLATE_OPTIONS,
      showSource: true,
    },
  );

  assert.ok(html.includes("Pro&lt;Player&gt;"));
  assert.ok(html.includes("<code>1234567</code> (<code>2002</code>)"));
  assert.ok(html.includes("Double Diamond: <b>🟢 (2/4)</b>"));
  assert.ok(html.includes("<b>Double Diamond Tiers</b>"));
  assert.ok(html.includes("🟢 50+50 Diamonds"));
  assert.ok(html.includes("🔴 500+500 Diamonds"));
  assert.ok(!html.includes("Available"));
  assert.ok(!html.includes("Unavailable"));
  assert.ok(!html.includes("Additional Details"));
  assert.ok(!html.includes("Weekly Pass"));
  assert.ok(html.includes("Source: region-checker"));
});

test("formatResultReplyHtml marks Double Diamond Unavailable (0/4) when all MCGG tiers are used", () => {
  const html = formatResultReplyHtml(
    {
      game: "mcgg",
      userId: "12345",
      zoneId: "1001",
      username: "Xaviera.Clever&62",
      region: "Indonesia (ID)",
      isDoubleDiamond: false,
      eligiblePacks: [
        { name: "50+50 Diamonds", eligible: false, status: "Unavailable" },
        { name: "150+150 Diamonds", eligible: false, status: "Unavailable" },
        { name: "250+250 Diamonds", eligible: false, status: "Unavailable" },
        { name: "500+500 Diamonds", eligible: false, status: "Unavailable" },
      ],
      rawFields: {
        double_diamond_summary: "0/4 Available (All Unavailable)",
      },
      source: "region-checker",
    },
    DEFAULT_TEMPLATE_OPTIONS,
  );

  assert.ok(html.includes("MCGG Account Info"));
  assert.ok(html.includes("Double Diamond: <b>🔴 (0/4)</b>"));
  assert.ok(html.includes("🔴 50+50 Diamonds"));
  assert.ok(html.includes("🔴 500+500 Diamonds"));
  assert.ok(!html.includes("Unavailable"));
  assert.ok(html.includes("Xaviera.Clever&amp;62"));
});

test("resolvePublicBaseUrl and buildWebhookUrl detect VPS, Render, and Railway URLs", () => {
  assert.equal(
    resolvePublicBaseUrl({
      APP_URL: "MY_APP_URL",
      RENDER_EXTERNAL_URL: "https://my-bot.onrender.com",
    }),
    "https://my-bot.onrender.com",
  );
  assert.equal(
    resolvePublicBaseUrl({
      RAILWAY_PUBLIC_DOMAIN: "my-bot.up.railway.app",
    }),
    "https://my-bot.up.railway.app",
  );
  assert.equal(
    buildWebhookUrl("MY_APP_URL", "https://bot.example.com"),
    "https://bot.example.com/api/telegram/webhook",
  );
  assert.equal(
    buildWebhookUrl("https://live.example.com/path", "http://evil.local"),
    "https://live.example.com/api/telegram/webhook",
  );
  assert.equal(buildWebhookUrl("http://insecure.example.com"), null);
});

test("formatResultReplyHtml omits empty zone parentheses for PUBG and renders Genshin UID cleanly", () => {
  const pubgHtml = formatResultReplyHtml(
    {
      game: "pubg",
      userId: "5123456789",
      zoneId: "",
      username: "AceSniper",
      region: "Global",
      isDoubleDiamond: null,
      eligiblePacks: [],
      rawFields: {},
      source: "region-checker",
    },
    DEFAULT_TEMPLATE_OPTIONS,
  );

  assert.ok(pubgHtml.includes("PUBG Mobile Account Info"));
  assert.ok(pubgHtml.includes("User ID: <code>5123456789</code>"));
  assert.ok(!pubgHtml.includes("()"));
  assert.ok(!pubgHtml.includes("Double Diamond"));

  const genshinHtml = formatResultReplyHtml(
    {
      game: "genshin",
      userId: "800000001",
      zoneId: "os_asia",
      username: "CYn1",
      region: "Asia",
      isDoubleDiamond: null,
      eligiblePacks: [],
      rawFields: { adventure_rank: "AR25" },
      source: "region-checker",
    },
    DEFAULT_TEMPLATE_OPTIONS,
  );

  assert.ok(genshinHtml.includes("Genshin Impact Account Info"));
  assert.ok(genshinHtml.includes("UID: <code>800000001</code> (<code>os_asia</code>)"));
  assert.ok(genshinHtml.includes("Adventure Rank: <b>AR25</b>"));
});

test("normalizeBotToken, isValidWebhookSecret, and extractPublicHttpsOrigin handle edge cases cleanly", () => {
  assert.equal(normalizeBotToken('  "bot123456:ABC_def"  '), "123456:ABC_def");
  assert.equal(normalizeBotToken("'999:XYZ'"), "999:XYZ");
  assert.equal(normalizeBotToken("   "), undefined);

  assert.equal(isValidWebhookSecret("secret_token-123"), true);
  assert.equal(isValidWebhookSecret("bad=secret!"), false);

  assert.equal(
    extractPublicHttpsOrigin("region-checker.onrender.com", "https"),
    "https://region-checker.onrender.com",
  );
  assert.equal(extractPublicHttpsOrigin("localhost:3000", "https"), undefined);
  assert.equal(extractPublicHttpsOrigin("10.0.0.5:3000", "https"), undefined);
  assert.equal(
    extractPublicHttpsOrigin("region-checker.onrender.com", "http"),
    undefined,
  );

  assert.equal(
    resolvePublicBaseUrl({ APP_URL: "region-checker.onrender.com/" }),
    "https://region-checker.onrender.com",
  );
  assert.equal(
    resolvePublicBaseUrl({ RENDER_EXTERNAL_HOSTNAME: "my-svc.onrender.com" }),
    "https://my-svc.onrender.com",
  );

  assert.deepEqual(parseBotCommand(".ml\u200B 83571886\u00A02812"), {
    type: "check",
    game: "mlbb",
    userId: "83571886",
    zoneId: "2812",
  });
});

test("formatResultReplyHtml renders MLBB and MCGG Passes & Bundles section cleanly", () => {
  const result = {
    game: "mlbb" as const,
    userId: "83571886",
    zoneId: "2812",
    username: "Sagi",
    region: "Myanmar (MM)",
    isDoubleDiamond: false,
    eligiblePacks: [
      { name: "50+50 Diamonds", eligible: false, status: "Unavailable" },
      { name: "150+150 Diamonds", eligible: false, status: "Unavailable" },
      { name: "250+250 Diamonds", eligible: false, status: "Unavailable" },
      { name: "500+500 Diamonds", eligible: false, status: "Unavailable" },
    ],
    passes: [
      {
        name: "Weekly Diamond Pass",
        category: "pass_bundle" as const,
        eligible: true,
        status: "Available" as const,
        limitChecked: false,
      },
      {
        name: "Twilight Pass",
        category: "pass_bundle" as const,
        eligible: false,
        status: "Unavailable" as const,
        limitChecked: true,
      },
    ],
    rawFields: {
      double_diamond_summary: "0/4 Available (All Unavailable)",
      passes_summary: "Available (1/2)",
    },
    source: "region-checker+mobapay",
  };

  const fullHtml = formatResultReplyHtml(result, DEFAULT_TEMPLATE_OPTIONS);
  assert.ok(fullHtml.includes("<b>Passes &amp; Bundles</b>"));
  assert.ok(fullHtml.includes("🟢 Weekly Diamond Pass"));
  assert.ok(fullHtml.includes("🔴 Twilight Pass"));
  assert.ok(!fullHtml.includes("Available"));
  assert.ok(!fullHtml.includes("Unavailable"));
  assert.ok(!fullHtml.includes("stack limit not exposed"));
  assert.ok(!fullHtml.includes("Additional Details"));

  const compactHtml = formatResultReplyHtml(result, {
    ...DEFAULT_TEMPLATE_OPTIONS,
    compactMode: true,
  });
  assert.ok(
    compactHtml.includes(
      "Passes: <b>🟢 Weekly Diamond Pass | 🔴 Twilight Pass</b>",
    ),
  );
});
