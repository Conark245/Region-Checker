import { NextRequest, NextResponse } from "next/server";
import { checkGameAccount } from "@/lib/game-checker";
import {
  CheckerApiError,
  MAX_BODY_BYTES,
  asObject,
  gameShortLabel,
  isGameKind,
  transportToError,
} from "@/lib/checker-shared";

export const runtime = "nodejs";

function json(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store, max-age=0",
    },
  });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const startedAt = performance.now();
  let gameLabel = "Game";

  try {
    const contentLength = Number(req.headers.get("content-length") ?? "0");

    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
      throw new CheckerApiError(
        413,
        "BAD_REQUEST",
        "Request body is too large.",
      );
    }

    const body = asObject(await req.json().catch(() => null));
    if (!body) {
      throw new CheckerApiError(
        400,
        "BAD_REQUEST",
        "Bad Request: JSON body is required.",
      );
    }

    if (!isGameKind(body.game)) {
      throw new CheckerApiError(
        400,
        "BAD_REQUEST",
        "Bad Request: game must be one of mlbb, mcgg, pubg, freefire, or genshin.",
      );
    }

    gameLabel = gameShortLabel(body.game);
    const result = await checkGameAccount(body.game, body.userId, body.zoneId);
    const latencyMs = Math.round(performance.now() - startedAt);

    return json(
      {
        success: true,
        latencyMs,
        data: result,
      },
      200,
    );
  } catch (error) {
    const apiError = transportToError(error, gameLabel);

    console.error("[Unified Game Checker API]", {
      game: gameLabel,
      code: apiError.code,
      status: apiError.status,
      message: apiError.message,
    });

    return json(
      {
        success: false,
        code: apiError.code,
        message: apiError.message,
      },
      apiError.status,
    );
  }
}
