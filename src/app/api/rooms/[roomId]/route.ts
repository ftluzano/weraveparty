import { auth } from "@clerk/nextjs/server";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { rooms } from "@/db/schema";
import { isValidRoomId } from "@/lib/validation";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ roomId: string }> },
) {
  const { roomId } = await params;
  if (!isValidRoomId(roomId)) {
    return NextResponse.json({ error: "Room not found." }, { status: 404 });
  }

  const [room] = await getDb()
    .select()
    .from(rooms)
    .where(eq(rooms.id, roomId))
    .limit(1);

  if (!room || !room.isActive) {
    return NextResponse.json({ error: "Room not found." }, { status: 404 });
  }

  const { userId } = await auth();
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
