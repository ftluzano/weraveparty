import { auth } from "@clerk/nextjs/server";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { rooms } from "@/db/schema";
import { hasRoomAccess } from "@/lib/room-access";
import { isValidRoomId } from "@/lib/validation";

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

  if (!room || !room.isActive) {
    return NextResponse.json({ error: "Room not found." }, { status: 404 });
  }
  if (!hasRoomAccess(request, room, userId)) {
    return NextResponse.json(
      { error: "Enter the password to join this private room.", code: "PASSWORD_REQUIRED" },
      { status: 423 },
    );
  }
  const result: {
    id: string;
    name: string;
    embedUrl: string;
    adminToken?: string;
  } = {
    id: room.id,
    name: room.name,
    embedUrl: room.hyperbeamEmbedUrl,
  };

  if (userId && userId === room.hostId) {
    result.adminToken = room.hyperbeamAdminToken;
  }

  return NextResponse.json(result, {
    headers: { "Cache-Control": "no-store" },
  });
}
