import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { roomKicks } from "@/db/schema";
import { isSiteAdmin } from "@/lib/site-admin";

export async function getRoomKickResponse(
  roomId: string,
  memberId: string,
): Promise<NextResponse | null> {
  if (isSiteAdmin(memberId)) return null;

  const [kick] = await getDb()
    .select({ memberId: roomKicks.memberId })
    .from(roomKicks)
    .where(and(eq(roomKicks.roomId, roomId), eq(roomKicks.memberId, memberId)))
    .limit(1);

  return kick
    ? NextResponse.json(
        { error: "You have been removed from this room by the host.", code: "ROOM_KICKED" },
        { status: 403 },
      )
    : null;
}
