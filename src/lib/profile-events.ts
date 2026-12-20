import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { roomNicknames, rooms } from "@/db/schema";
import { getPusher } from "@/lib/pusher";
import type { VerificationBadge } from "@/lib/badge-types";

export async function publishProfileUpdate(
  userId: string,
  displayName: string,
  avatarUrl: string | null,
) {
  const db = getDb();
  const activeRooms = await db
    .select({ id: rooms.id })
    .from(rooms)
    .where(eq(rooms.isActive, true));

  await Promise.all(
    activeRooms.map(async ({ id }) => {
      const [nickname] = await db
        .select({ name: roomNicknames.name })
        .from(roomNicknames)
        .where(and(eq(roomNicknames.roomId, id), eq(roomNicknames.userId, userId)))
        .limit(1);

      await getPusher().trigger(
        [`private-room-${id}`, `presence-room-${id}`],
        "profile-updated",
        { userId, name: nickname?.name ?? displayName, avatarUrl },
      );
    }),
  );
}

export async function publishUserBadgeUpdate(
  userId: string,
  badgeType: VerificationBadge | null,
) {
  const activeRooms = await getDb()
    .select({ id: rooms.id })
    .from(rooms)
    .where(eq(rooms.isActive, true));

  await Promise.all(
    activeRooms.map(({ id }) =>
      getPusher().trigger(
        [`private-room-${id}`, `presence-room-${id}`],
        "user-badge-updated",
        { userId, badgeType },
      ),
    ),
  );
}
