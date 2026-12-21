import { auth } from "@clerk/nextjs/server";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { roomKicks, rooms } from "@/db/schema";
import { getPusher } from "@/lib/pusher";
import { getGuestMemberIdFromRequest } from "@/lib/guest-identity";
import { hasRoomAccess } from "@/lib/room-access";
import { getRoomKickResponse } from "@/lib/room-kicks";
import { isSiteAdmin } from "@/lib/site-admin";
import { isRecord, isValidRoomId } from "@/lib/validation";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ roomId: string }> },
) {
  const { roomId } = await params;
  if (!isValidRoomId(roomId)) {
    return NextResponse.json({ error: "Room not found." }, { status: 404 });
  }

  const { userId } = await auth();

  const [room] = await getDb()
    .select({
      id: rooms.id,
      hostId: rooms.hostId,
      isPublic: rooms.isPublic,
      isActive: rooms.isActive,
    })
    .from(rooms)
    .where(eq(rooms.id, roomId))
    .limit(1);
  if (!room || !room.isActive) {
    return NextResponse.json({ error: "Room not found." }, { status: 404 });
  }
  if (!hasRoomAccess(request, room, userId)) {
    return NextResponse.json(
      { error: "Enter the password to access this private room.", code: "PASSWORD_REQUIRED" },
      { status: 423 },
    );
  }

  const memberId = userId ?? getGuestMemberIdFromRequest(request, roomId);
  if (!memberId) {
    return NextResponse.json({ error: "A valid guest session is required." }, { status: 401 });
  }
  const kickResponse = await getRoomKickResponse(room.id, memberId);
  return kickResponse ?? NextResponse.json({ kicked: false });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ roomId: string }> },
) {
  const { roomId } = await params;
  if (!isValidRoomId(roomId)) {
    return NextResponse.json({ error: "Room not found." }, { status: 404 });
  }

  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Sign in as the room host to remove participants." }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  if (
    !isRecord(body) ||
    typeof body.memberId !== "string" ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(body.memberId)
  ) {
    return NextResponse.json({ error: "A valid participant is required." }, { status: 400 });
  }

  const db = getDb();
  const [room] = await db
    .select({
      id: rooms.id,
      hostId: rooms.hostId,
      isActive: rooms.isActive,
    })
    .from(rooms)
    .where(eq(rooms.id, roomId))
    .limit(1);

  if (!room || !room.isActive) {
    return NextResponse.json({ error: "Room not found." }, { status: 404 });
  }
  if (room.hostId !== userId) {
    return NextResponse.json({ error: "Only the room host can remove participants." }, { status: 403 });
  }
  if (isSiteAdmin(body.memberId)) {
    return NextResponse.json({ error: "The site administrator cannot be removed from a room." }, { status: 403 });
  }
  if (body.memberId === room.hostId) {
    return NextResponse.json({ error: "The host cannot remove themselves." }, { status: 400 });
  }

  try {
    await db
      .insert(roomKicks)
      .values({ roomId, memberId: body.memberId })
      .onConflictDoNothing();
  } catch (error) {
    console.error("Could not save a room participant removal.", {
      roomId,
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json({ error: "Could not remove this participant. Please try again." }, { status: 500 });
  }

  try {
    await getPusher().trigger(`presence-room-${roomId}`, "room-member-kicked", {
      memberId: body.memberId,
    });
  } catch (error) {
    console.error("Participant removal was saved, but live removal notification failed.", {
      roomId,
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json(
      { error: "The participant was blocked from rejoining, but could not be removed live. Refresh the room." },
      { status: 502 },
    );
  }

  return NextResponse.json({ memberId: body.memberId });
}
