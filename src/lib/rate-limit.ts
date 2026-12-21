import { createHash } from "node:crypto";
import { eq, lt, lte, or, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { apiRateLimits } from "@/db/schema";

type RateLimitRule = {
  action: string;
  identity: string;
  limit: number;
  windowMs: number;
};

let lastCleanupAt = 0;

export function getClientIp(request: Request): string {
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;

  const forwardedIp = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwardedIp || "unknown";
}

export async function enforceApiRateLimits(
  request: Request,
  rules: RateLimitRule[],
): Promise<NextResponse | null> {
  try {
    const db = getDb();
    const now = new Date();

    if (now.getTime() - lastCleanupAt >= 60 * 60 * 1000) {
      lastCleanupAt = now.getTime();
      await db
        .delete(apiRateLimits)
        .where(lte(apiRateLimits.windowStartedAt, new Date(now.getTime() - 24 * 60 * 60 * 1000)));
    }

    for (const rule of rules) {
      const key = createHash("sha256")
        .update(JSON.stringify([rule.action, rule.identity]))
        .digest("hex");
      const cutoff = new Date(now.getTime() - rule.windowMs);
      const [bucket] = await db
        .insert(apiRateLimits)
        .values({ key, windowStartedAt: now, requestCount: 1 })
        .onConflictDoUpdate({
          target: apiRateLimits.key,
          set: {
            windowStartedAt: sql`CASE WHEN ${apiRateLimits.windowStartedAt} <= ${cutoff} THEN ${now} ELSE ${apiRateLimits.windowStartedAt} END`,
            requestCount: sql`CASE WHEN ${apiRateLimits.windowStartedAt} <= ${cutoff} THEN 1 ELSE ${apiRateLimits.requestCount} + 1 END`,
          },
          where: or(
            lte(apiRateLimits.windowStartedAt, cutoff),
            lt(apiRateLimits.requestCount, rule.limit),
          ),
        })
        .returning({
          key: apiRateLimits.key,
        });

      if (bucket) continue;

      const [current] = await db
        .select({
          windowStartedAt: apiRateLimits.windowStartedAt,
        })
        .from(apiRateLimits)
        .where(eq(apiRateLimits.key, key))
        .limit(1);
      const retryAfterSeconds = current
        ? Math.max(
            1,
            Math.ceil((current.windowStartedAt.getTime() + rule.windowMs - now.getTime()) / 1000),
          )
        : Math.ceil(rule.windowMs / 1000);
      return NextResponse.json(
        { error: "Too many requests. Please wait before trying again." },
        { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } },
      );
    }

    return null;
  } catch (error) {
    console.error("Could not enforce API rate limits.", {
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json(
      { error: "Request protection is temporarily unavailable. Please try again." },
      { status: 503 },
    );
  }
}
