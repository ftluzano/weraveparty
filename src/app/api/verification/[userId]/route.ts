import { auth } from "@clerk/nextjs/server";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { verificationRequests } from "@/db/schema";
import { isVerificationBadge } from "@/lib/badge-types";
import { publishUserBadgeUpdate } from "@/lib/profile-events";
import { isRecord } from "@/lib/validation";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ userId: string }> },
) {
  const { userId: adminUserId } = await auth();
  if (!adminUserId) {
    return NextResponse.json({ error: "Sign in as the site administrator to review requests." }, { status: 401 });
  }
  const configuredAdminId = process.env.ADMIN_CLERK_USER_ID?.trim();
  if (!configuredAdminId) {
    return NextResponse.json({ error: "Verification review is not configured on this server." }, { status: 503 });
  }
  if (adminUserId !== configuredAdminId) {
    return NextResponse.json({ error: "Only the site administrator can review verification requests." }, { status: 403 });
  }

  const { userId: requesterId } = await params;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(requesterId)) {
    return NextResponse.json({ error: "Verification request not found." }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  if (!isRecord(body) || (body.decision !== "approve" && body.decision !== "reject")) {
    return NextResponse.json({ error: "Choose whether to approve or reject this request." }, { status: 400 });
  }

  const now = new Date();
  const approved = body.decision === "approve";
  const [reviewedRequest] = await getDb()
    .update(verificationRequests)
    .set({
      status: approved ? "approved" : "rejected",
      reviewedAt: now,
      reviewedBy: adminUserId,
      reapplyAt: approved ? null : new Date(now.getTime() + 24 * 60 * 60 * 1000),
    })
    .where(and(
      eq(verificationRequests.userId, requesterId),
      eq(verificationRequests.status, "pending"),
    ))
    .returning({
      userId: verificationRequests.userId,
      requestedBadge: verificationRequests.requestedBadge,
    });

  if (!reviewedRequest) {
    return NextResponse.json({ error: "This request is no longer pending." }, { status: 409 });
  }

  try {
    const badgeType = approved && isVerificationBadge(reviewedRequest.requestedBadge)
      ? reviewedRequest.requestedBadge
      : null;
    await publishUserBadgeUpdate(requesterId, badgeType);
  } catch (error) {
    console.error("Verification decision was saved, but badge updates could not be delivered.", {
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json(
      { error: "Decision saved, but active rooms may need to refresh to show the badge." },
      { status: 502 },
    );
  }

  return NextResponse.json({
    userId: requesterId,
    status: approved ? "approved" : "rejected",
    badgeType: approved ? reviewedRequest.requestedBadge : null,
    reapplyAt: approved ? null : new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString(),
  });
}
