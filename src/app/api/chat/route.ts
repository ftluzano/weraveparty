import { auth } from "@clerk/nextjs/server";
import { desc, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { messages, rooms } from "@/db/schema";
import { getPusher } from "@/lib/pusher";
import { getDisplayName, isRecord, isValidRoomId } from "@/lib/validation";

export async function GET(request: Request) {
  const roomId = new URL(request.url).searchParams.get("roomId");
  if (!roomId || !isValidRoomId(roomId)) {
    return NextResponse.json({ error: "A valid room ID is required." }, { status: 400 });
  }

  const db = getDb();
  const [room] = await db
    .select({ id: rooms.id })
    .from(rooms)
    .where(eq(rooms.id, roomId))
    .limit(1);

  if (!room) {
    return NextResponse.json({ error: "Room not found." }, { status: 404 });
  }

  const history = await db
    .select({
      id: messages.id,
      username: messages.username,
      content: messages.content,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .where(eq(messages.roomId, roomId))
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(100);

  return NextResponse.json({
    messages: history.reverse().map((message) => ({
      ...message,
      createdAt: message.createdAt.toISOString(),
    })),
  });
}

export async function POST(request: Request) {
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
    typeof body.content !== "string"
  ) {
    return NextResponse.json({ error: "A room ID and message are required." }, { status: 400 });
  }

  const content = body.content.trim();
  if (!content || content.length > 500) {
    return NextResponse.json({ error: "Messages must be between 1 and 500 characters." }, { status: 400 });
  }

  const { userId } = await auth();
  const displayName = getDisplayName(body.username);
  if (!userId && !displayName) {
    return NextResponse.json({ error: "Guests must provide a display name." }, { status: 400 });
  }

  const db = getDb();
  const [room] = await db
    .select({ id: rooms.id })
    .from(rooms)
    .where(eq(rooms.id, body.roomId))
    .limit(1);

  if (!room) {
    return NextResponse.json({ error: "Room not found." }, { status: 404 });
  }

  const createdAt = new Date();
  const message = {
    id: randomUUID(),
    roomId: room.id,
    userId: userId ?? `guest-${randomUUID()}`,
    username: displayName ?? "Member",
    content,
    createdAt,
  };

  try {
    await db.insert(messages).values(message);
  } catch (error) {
    console.error("Could not save a chat message to Turso.", error);
    return NextResponse.json({ error: "Could not send your message. Please try again." }, { status: 500 });
  }

  try {
    await getPusher().trigger(`room-${room.id}`, "new-message", {
      id: message.id,
      username: message.username,
      content: message.content,
      createdAt: createdAt.toISOString(),
    });
  } catch (error) {
    console.error("Message was saved, but Pusher could not deliver it.", error);
    return NextResponse.json(
      { error: "Your message was saved, but live delivery failed. Reload the chat to see it." },
      { status: 502 },
    );
  }

  return NextResponse.json(
    {
      message: {
        id: message.id,
        username: message.username,
        content: message.content,
        createdAt: message.createdAt.toISOString(),
      },
    },
    { status: 201 },
  );
}
