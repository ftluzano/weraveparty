import { and, eq, isNull, lte, or } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { getDb } from "@/db";
import { roomCapacitySlots, rooms } from "@/db/schema";
import { cleanupUnoccupiedRooms } from "@/lib/room-lifecycle";

const ROOM_LIMIT = 2;
const RESERVATION_LIFETIME_MS = 10 * 60 * 1000;

export async function reserveRoomCapacity(): Promise<{ slot: number; reservationId: string } | null> {
  await cleanupUnoccupiedRooms();

  const db = getDb();
  const activeRooms = await db
    .select({ id: rooms.id })
    .from(rooms)
    .where(eq(rooms.isActive, true));

  for (const room of activeRooms) {
    const [existingSlot] = await db
      .select({ slot: roomCapacitySlots.slot })
      .from(roomCapacitySlots)
      .where(eq(roomCapacitySlots.roomId, room.id))
      .limit(1);
    if (existingSlot) continue;

    for (let slot = 1; slot <= ROOM_LIMIT; slot += 1) {
      await db.insert(roomCapacitySlots).values({ slot, roomId: room.id }).onConflictDoNothing();
      const [assigned] = await db
        .select({ slot: roomCapacitySlots.slot })
        .from(roomCapacitySlots)
        .where(eq(roomCapacitySlots.roomId, room.id))
        .limit(1);
      if (assigned) break;
    }
  }

  if (activeRooms.length >= ROOM_LIMIT) return null;

  const reservationId = randomUUID();
  const now = new Date();
  const reservationExpiresAt = new Date(now.getTime() + RESERVATION_LIFETIME_MS);

  for (let slot = 1; slot <= ROOM_LIMIT; slot += 1) {
    const [reservation] = await db
      .insert(roomCapacitySlots)
      .values({ slot, reservationId, reservationExpiresAt })
      .onConflictDoUpdate({
        target: roomCapacitySlots.slot,
        set: { reservationId, reservationExpiresAt },
        where: and(
          isNull(roomCapacitySlots.roomId),
          or(
            isNull(roomCapacitySlots.reservationExpiresAt),
            lte(roomCapacitySlots.reservationExpiresAt, now),
          ),
        ),
      })
      .returning({ slot: roomCapacitySlots.slot });
    if (reservation) return { slot, reservationId };
  }

  return null;
}

export async function attachRoomCapacityReservation(
  slot: number,
  reservationId: string,
  roomId: string,
): Promise<boolean> {
  const [attached] = await getDb()
    .update(roomCapacitySlots)
    .set({ roomId, reservationId: null, reservationExpiresAt: null })
    .where(and(
      eq(roomCapacitySlots.slot, slot),
      eq(roomCapacitySlots.reservationId, reservationId),
    ))
    .returning({ slot: roomCapacitySlots.slot });
  return Boolean(attached);
}

export async function releaseRoomCapacityReservation(reservationId: string) {
  await getDb()
    .delete(roomCapacitySlots)
    .where(eq(roomCapacitySlots.reservationId, reservationId));
}
