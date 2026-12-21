import { auth } from "@clerk/nextjs/server";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { rooms } from "@/db/schema";
import { getPusher } from "@/lib/pusher";
import { isRecord, isValidRoomId } from "@/lib/validation";

const MAX_NOW_WATCHING_LENGTH = 160;

function isMissingNowWatchingColumn(error: unknown): boolean {
  let current = error;
  for (let depth = 0; depth < 5 && isRecord(current); depth += 1) {
    if (
      typeof current.message === "string" &&
      /no such column:.*now_watching/i.test(current.message)
    ) {
      return true;
    }
    current = current.cause;
  }
  return false;
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ roomId: string }> },
) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Sign in as the room host to update its title." }, { status: 401 });
  }

  const { roomId } = await params;
  if (!isValidRoomId(roomId)) {
    return NextResponse.json({ error: "Room not found." }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  if (!isRecord(body) || (body.title !== null && typeof body.title !== "string")) {
    return NextResponse.json({ error: "A valid browser tab title is required." }, { status: 400 });
  }
  if (typeof body.title === "string" && body.title.length > MAX_NOW_WATCHING_LENGTH) {
    return NextResponse.json({ error: "Browser tab titles must be 160 characters or fewer." }, { status: 400 });
  }

  const nowWatching = typeof body.title === "string"
    ? body.title.trim().replace(/\s+/g, " ") || null
    : null;

  try {
    const db = getDb();
    const [room] = await db
      .select({
        hostId: rooms.hostId,
        isActive: rooms.isActive,
        nowWatching: rooms.nowWatching,
      })
      .from(rooms)
      .where(eq(rooms.id, roomId))
      .limit(1);

    if (!room || !room.isActive) {
      return NextResponse.json({ error: "Room not found." }, { status: 404 });
    }
    if (room.hostId !== userId) {
      return NextResponse.json({ error: "Only the room host can update what is playing." }, { status: 403 });
    }
    if (room.nowWatching === nowWatching) {
      return NextResponse.json({ nowWatching });
    }

    const updatedRooms = await db
      .update(rooms)
      .set({ nowWatching })
      .where(and(eq(rooms.id, roomId), eq(rooms.isActive, true), eq(rooms.hostId, userId)))
      .returning({ id: rooms.id });
    if (!updatedRooms.length) {
      return NextResponse.json({ error: "Room not found." }, { status: 404 });
    }

    try {
      await getPusher().trigger(`private-room-${roomId}`, "now-watching-updated", { title: nowWatching });
    } catch (error) {
      console.error("Could not broadcast the room's now-watching title.", {
        errorType: error instanceof Error ? error.name : "UnknownError",
      });
    }

    return NextResponse.json({ nowWatching });
  } catch (error) {
    console.error("Could not update the room's now-watching title.", {
      errorType: error instanceof Error ? error.name : "UnknownError",
      schemaError: isMissingNowWatchingColumn(error),
    });
    return NextResponse.json(
      {
        error: isMissingNowWatchingColumn(error)
          ? "Room titles are temporarily unavailable. Apply the latest schema with npm run db:push."
          : "Could not update what is playing in this room.",
      },
      { status: 503 },
    );
  }
}
