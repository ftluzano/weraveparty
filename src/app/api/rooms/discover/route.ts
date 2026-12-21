import { auth } from "@clerk/nextjs/server";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { cleanupUnoccupiedRooms } from "@/lib/room-lifecycle";
import { hasRoomAccess } from "@/lib/room-access";
import { roomCapacitySlots, rooms } from "@/db/schema";
import { getHyperbeamRoomCapacity } from "@/lib/hyperbeam-accounts";
import { isRecord } from "@/lib/validation";

function isSchemaError(error: unknown): boolean {
  let current = error;
  for (let depth = 0; depth < 5 && isRecord(current); depth += 1) {
    if (
      typeof current.message === "string" &&
      /no such (table|column)/i.test(current.message)
    ) {
      return true;
    }
    current = current.cause;
  }
  return false;
}

export async function GET(request: Request) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Sign in to browse rooms." }, { status: 401 });
  }

  try {
    await cleanupUnoccupiedRooms();

    const db = getDb();
    const activeRooms = await db
      .select({
        id: rooms.id,
        name: rooms.name,
        isPublic: rooms.isPublic,
        hostId: rooms.hostId,
        createdAt: rooms.createdAt,
        coverImageMimeType: rooms.coverImageMimeType,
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
    const roomCapacity = getHyperbeamRoomCapacity();

    return NextResponse.json(
      {
        activeRoomCount: activeRooms.length,
        pendingReservationCount: pendingReservations.length,
        roomCapacity,
        roomCapacityReached: roomCapacity > 0 &&
          activeRooms.length + pendingReservations.length >= roomCapacity,
        publicRooms: activeRooms
          .filter((room) => room.isPublic)
          .map((room) => ({
            id: room.id,
            name: room.name,
            createdAt: room.createdAt.toISOString(),
            canViewParticipants: true,
            coverImageUrl: room.coverImageMimeType
              ? `/api/rooms/${encodeURIComponent(room.id)}/cover`
              : null,
          })),
        privateRooms: activeRooms
          .filter((room) => !room.isPublic)
          .map((room) => {
            const canView = hasRoomAccess(request, room, userId);
            return {
              id: room.id,
              name: room.name,
              createdAt: room.createdAt.toISOString(),
              canViewParticipants: canView,
              coverImageUrl: canView && room.coverImageMimeType
                ? `/api/rooms/${encodeURIComponent(room.id)}/cover`
                : null,
            };
          }),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("Could not load rooms from Turso.", {
      errorType: error instanceof Error ? error.name : "UnknownError",
      schemaError: isSchemaError(error),
    });
    return NextResponse.json(
      {
        error: isSchemaError(error)
          ? "The Turso database schema is outdated. Apply the latest schema with npm run db:push."
          : "Could not load rooms. Check the Turso and Pusher configuration, then try again.",
      },
      { status: 503 },
    );
  }
}
