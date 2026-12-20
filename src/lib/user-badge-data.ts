import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { verificationRequests } from "@/db/schema";
import type { UserBadgeType } from "@/lib/badge-types";
import { isVerificationBadge } from "@/lib/badge-types";

export async function getPublicBadgeTypes(userIds: string[]): Promise<Map<string, UserBadgeType>> {
  const badgeTypes = new Map<string, UserBadgeType>();
  const uniqueUserIds = [...new Set(userIds)].filter((userId) => !userId.startsWith("guest-"));
  const adminUserId = process.env.ADMIN_CLERK_USER_ID?.trim();

  if (adminUserId && uniqueUserIds.includes(adminUserId)) {
    badgeTypes.set(adminUserId, "moderator");
  }

  const verifiedUsers = uniqueUserIds.filter((userId) => userId !== adminUserId);
  if (verifiedUsers.length === 0) return badgeTypes;

  const approvedRequests = await getDb()
    .select({
      userId: verificationRequests.userId,
      requestedBadge: verificationRequests.requestedBadge,
    })
    .from(verificationRequests)
    .where(and(
      inArray(verificationRequests.userId, verifiedUsers),
      eq(verificationRequests.status, "approved"),
    ));

  for (const request of approvedRequests) {
    if (isVerificationBadge(request.requestedBadge)) {
      badgeTypes.set(request.userId, request.requestedBadge);
    }
  }

  return badgeTypes;
}

export async function getPublicBadgeType(userId: string): Promise<UserBadgeType | null> {
  return (await getPublicBadgeTypes([userId])).get(userId) ?? null;
}
