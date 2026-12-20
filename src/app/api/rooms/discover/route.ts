import { auth } from "@clerk/nextjs/server";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { roomCapacitySlots, rooms } from "@/db/schema";

export async function GET() {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Sign in to browse rooms." }, { status: 401 });
  }

  const db = getDb();
  const activeRooms = await db
    .select({
      id: rooms.id,
      name: rooms.name,
      isPublic: rooms.isPublic,
      createdAt: rooms.createdAt,
    })
    .from(rooms)
    .where(eq(rooms.isActive, true))
    .orderBy(desc(rooms.createdAt))
    .limit(100);
  const pendingReservations = await db
    .select({ slot: roomCapacitySlots.slot })
    .from(roomCapacitySlots)
    .where(and(
      isNull(roomCapacitySlots.roomId),
      gt(roomCapacitySlots.reservationExpiresAt, new Date()),
    ));

  return NextResponse.json(
    {
      activeRoomCount: activeRooms.length,
      pendingReservationCount: pendingReservations.length,
      roomCapacityReached: activeRooms.length + pendingReservations.length >= 2,
      publicRooms: activeRooms
        .filter((room) => room.isPublic)
        .map((room) => ({
          id: room.id,
          name: room.name,
          createdAt: room.createdAt.toISOString(),
        })),
      privateRooms: activeRooms
        .filter((room) => !room.isPublic)
        .map((room) => ({
          id: room.id,
          name: room.name,
          createdAt: room.createdAt.toISOString(),
        })),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
