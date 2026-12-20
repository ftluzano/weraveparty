import { auth } from "@clerk/nextjs/server";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { rooms } from "@/db/schema";
import { getPusher } from "@/lib/pusher";
import { getDisplayName, isValidRoomId } from "@/lib/validation";

const isHyperbeamUserId = (value: string): boolean =>
  /^[A-Za-z0-9_-]{1,200}$/.test(value);

export async function POST(request: Request) {
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "Invalid presence authorization request." }, { status: 400 });
  }

  const socketId = formData.get("socket_id");
  const channelName = formData.get("channel_name");
  const roomId = formData.get("roomId");
  const browserUserId = formData.get("browserUserId");
  const guestId = formData.get("guestId");
  const name = getDisplayName(formData.get("name")) ?? "Guest";

  if (
    typeof socketId !== "string" ||
    !/^\d+\.\d+$/.test(socketId) ||
    typeof roomId !== "string" ||
    !isValidRoomId(roomId) ||
    channelName !== `presence-room-${roomId}` ||
    typeof browserUserId !== "string" ||
    !isHyperbeamUserId(browserUserId)
  ) {
    return NextResponse.json({ error: "Invalid room presence details." }, { status: 400 });
  }

  const { userId } = await auth();
  let memberId: string;
  if (userId) {
    memberId = userId;
  } else if (
    typeof guestId === "string" &&
    /^[A-Za-z0-9_-]{16,64}$/.test(guestId)
  ) {
    memberId = `guest-${guestId}`;
  } else {
    return NextResponse.json({ error: "A guest identity is required." }, { status: 400 });
  }

  const [room] = await getDb()
    .select({ hostId: rooms.hostId, isActive: rooms.isActive })
    .from(rooms)
    .where(eq(rooms.id, roomId))
    .limit(1);

  if (!room || !room.isActive) {
    return NextResponse.json({ error: "Room not found." }, { status: 404 });
  }

  try {
    const authorization = getPusher().authorizeChannel(
      socketId,
      channelName,
      {
        user_id: memberId,
        user_info: {
          name,
          isHost: userId === room.hostId,
          browserUserId,
          canControl: userId === room.hostId,
        },
      },
    );
    return NextResponse.json(authorization);
  } catch (error) {
    console.error("Could not authorize room presence.", {
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json({ error: "Could not join the room participant list." }, { status: 500 });
  }
}
