import { auth } from "@clerk/nextjs/server";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { messages, rooms } from "@/db/schema";
import { getPusher } from "@/lib/pusher";
import { isRecord, isValidRoomId } from "@/lib/validation";

export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Sign in as the room host to pin messages." }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  if (
    !isRecord(body) ||
    typeof body.roomId !== "string" ||
    !isValidRoomId(body.roomId) ||
    typeof body.messageId !== "string" ||
    !/^[0-9a-f-]{36}$/i.test(body.messageId) ||
    typeof body.pinned !== "boolean"
  ) {
    return NextResponse.json({ error: "A valid message and pin state are required." }, { status: 400 });
  }

  const db = getDb();
  const [room] = await db
    .select({
      id: rooms.id,
      hostId: rooms.hostId,
      isActive: rooms.isActive,
    })
    .from(rooms)
    .where(eq(rooms.id, body.roomId))
    .limit(1);
  if (!room || !room.isActive) {
    return NextResponse.json({ error: "Room not found." }, { status: 404 });
  }
  if (room.hostId !== userId) {
    return NextResponse.json({ error: "Only the room host can pin messages." }, { status: 403 });
  }

  let updatedMessage: { id: string } | undefined;
  try {
    [updatedMessage] = await db
      .update(messages)
      .set({ isPinned: body.pinned })
      .where(and(eq(messages.id, body.messageId), eq(messages.roomId, room.id)))
      .returning({ id: messages.id });
  } catch (error) {
    console.error("Could not update a pinned chat message.", {
      roomId: room.id,
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json({ error: "Could not update the pinned message." }, { status: 500 });
  }
  if (!updatedMessage) {
    return NextResponse.json({ error: "Message not found in this room." }, { status: 404 });
  }

  try {
    await getPusher().trigger(`private-room-${room.id}`, "message-pin-updated", {
      messageId: updatedMessage.id,
      pinned: body.pinned,
    });
  } catch (error) {
    console.error("Pinned message was saved, but live delivery failed.", {
      roomId: room.id,
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json(
      { error: "The pin was saved, but chat did not update live. Reload the room to see it." },
      { status: 502 },
    );
  }

  return NextResponse.json({ messageId: updatedMessage.id, pinned: body.pinned });
}
