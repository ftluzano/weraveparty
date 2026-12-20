import { auth } from "@clerk/nextjs/server";
import { asc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { profiles, verificationRequests } from "@/db/schema";
import { isVerificationBadge } from "@/lib/badge-types";
import { isRecord } from "@/lib/validation";

export async function GET() {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Sign in to manage verification requests." }, { status: 401 });
  }

  const db = getDb();
  const [request] = await db
    .select()
    .from(verificationRequests)
    .where(eq(verificationRequests.userId, userId))
    .limit(1);
  const isAdmin = userId === process.env.ADMIN_CLERK_USER_ID?.trim();
  const pendingRequests = isAdmin
    ? await db
        .select({
          userId: verificationRequests.userId,
          badgeType: verificationRequests.requestedBadge,
          requestedAt: verificationRequests.requestedAt,
          displayName: profiles.displayName,
        })
        .from(verificationRequests)
        .leftJoin(profiles, eq(profiles.userId, verificationRequests.userId))
        .where(eq(verificationRequests.status, "pending"))
        .orderBy(asc(verificationRequests.requestedAt))
    : [];

  return NextResponse.json({
    isAdmin,
    request: request
      ? {
          badgeType: request.requestedBadge,
          status: request.status,
          requestedAt: request.requestedAt.toISOString(),
          reapplyAt: request.reapplyAt?.toISOString() ?? null,
        }
      : null,
    pendingRequests: pendingRequests.map((item) => ({
      userId: item.userId,
      badgeType: item.badgeType,
      displayName: item.displayName ?? `Member ${item.userId.slice(-6)}`,
      requestedAt: item.requestedAt.toISOString(),
    })),
  });
}

export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Sign in to request a verification badge." }, { status: 401 });
  }
  if (!process.env.ADMIN_CLERK_USER_ID?.trim()) {
    return NextResponse.json({ error: "Verification requests are not configured yet." }, { status: 503 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  if (!isRecord(body) || !isVerificationBadge(body.badgeType)) {
    return NextResponse.json({ error: "Choose the Man or Woman verification badge." }, { status: 400 });
  }

  const db = getDb();
  const [existing] = await db
    .select()
    .from(verificationRequests)
    .where(eq(verificationRequests.userId, userId))
    .limit(1);
  const now = new Date();

  if (existing?.status === "pending") {
    return NextResponse.json({ error: "Your verification request is already pending." }, { status: 409 });
  }
  if (existing?.status === "approved") {
    return NextResponse.json({ error: "Your verification badge is already approved." }, { status: 409 });
  }
  if (existing?.reapplyAt && existing.reapplyAt.getTime() > now.getTime()) {
    return NextResponse.json(
      { error: "You can submit another request after the 24-hour review cooldown.", reapplyAt: existing.reapplyAt.toISOString() },
      { status: 429 },
    );
  }

  try {
    if (existing) {
      await db
        .update(verificationRequests)
        .set({
          requestedBadge: body.badgeType,
          status: "pending",
          requestedAt: now,
          reviewedAt: null,
          reviewedBy: null,
          reapplyAt: null,
        })
        .where(eq(verificationRequests.userId, userId));
    } else {
      await db.insert(verificationRequests).values({
        userId,
        requestedBadge: body.badgeType,
        status: "pending",
        requestedAt: now,
      });
    }
  } catch (error) {
    console.error("Could not save a verification request.", {
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json({ error: "Could not submit your verification request. Please try again." }, { status: 500 });
  }

  return NextResponse.json({
    request: {
      badgeType: body.badgeType,
      status: "pending",
      requestedAt: now.toISOString(),
      reapplyAt: null,
    },
  }, { status: 201 });
}
