import { auth } from "@clerk/nextjs/server";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { rooms } from "@/db/schema";
import { hasRoomAccess } from "@/lib/room-access";
import { getRoomKickResponse } from "@/lib/room-kicks";
import { isRecord, isValidRoomId } from "@/lib/validation";

const isValidGuestId = (value: string | null): value is string =>
  value !== null && /^[A-Za-z0-9_-]{16,64}$/.test(value);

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

export async function GET(
  request: Request,
  { params }: { params: Promise<{ roomId: string }> },
) {
  const { roomId } = await params;
  if (!isValidRoomId(roomId)) {
    return NextResponse.json({ error: "Room not found." }, { status: 404 });
  }

  const { userId } = await auth();
  const guestId = new URL(request.url).searchParams.get("guestId");
  if (!userId && !isValidGuestId(guestId)) {
    return NextResponse.json({ error: "A guest identity is required to join this room." }, { status: 400 });
  }
  const db = getDb();
  let room: {
    id: string;
    name: string;
    hostId: string;
    hyperbeamEmbedUrl: string;
    hyperbeamAdminToken: string;
    isPublic: boolean;
    isActive: boolean;
    nowWatching: string | null;
  } | undefined;
  try {
    [room] = await db
      .select({
        id: rooms.id,
        name: rooms.name,
        hostId: rooms.hostId,
        hyperbeamEmbedUrl: rooms.hyperbeamEmbedUrl,
        hyperbeamAdminToken: rooms.hyperbeamAdminToken,
        isPublic: rooms.isPublic,
        isActive: rooms.isActive,
        nowWatching: rooms.nowWatching,
      })
      .from(rooms)
      .where(eq(rooms.id, roomId))
      .limit(1);
  } catch (error) {
    if (!isMissingNowWatchingColumn(error)) throw error;
    const [legacyRoom] = await db
      .select({
        id: rooms.id,
        name: rooms.name,
        hostId: rooms.hostId,
        hyperbeamEmbedUrl: rooms.hyperbeamEmbedUrl,
        hyperbeamAdminToken: rooms.hyperbeamAdminToken,
        isPublic: rooms.isPublic,
        isActive: rooms.isActive,
      })
      .from(rooms)
      .where(eq(rooms.id, roomId))
      .limit(1);
    room = legacyRoom ? { ...legacyRoom, nowWatching: null } : undefined;
  }

  if (!room || !room.isActive) {
    return NextResponse.json({ error: "Room not found." }, { status: 404 });
  }
  if (!hasRoomAccess(request, room, userId)) {
    return NextResponse.json(
      { error: "Enter the password to join this private room.", code: "PASSWORD_REQUIRED" },
      { status: 423 },
    );
  }
  const memberId = userId ?? (isValidGuestId(guestId) ? `guest-${guestId}` : null);
  if (memberId) {
    const kickResponse = await getRoomKickResponse(room.id, memberId);
    if (kickResponse) return kickResponse;
  }
  const result: {
    id: string;
    name: string;
    embedUrl: string;
    adminToken?: string;
    nowWatching: string | null;
  } = {
    id: room.id,
    name: room.name,
    embedUrl: room.hyperbeamEmbedUrl,
    nowWatching: room.nowWatching,
  };

  if (userId && userId === room.hostId) {
    result.adminToken = room.hyperbeamAdminToken;
  }

  return NextResponse.json(result, {
    headers: { "Cache-Control": "no-store" },
  });
}
