import { auth } from "@clerk/nextjs/server";
import { and, desc, eq, inArray } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { messageReactions, messages, profiles, roomNicknames, rooms } from "@/db/schema";
import { getPublicBadgeType, getPublicBadgeTypes } from "@/lib/user-badge-data";
import { getPusher } from "@/lib/pusher";
import { hasRoomAccess } from "@/lib/room-access";
import { getDisplayName, isRecord, isValidRoomId } from "@/lib/validation";

const isValidGuestId = (value: string | null): value is string =>
  value !== null && /^[A-Za-z0-9_-]{16,64}$/.test(value);

export async function GET(request: Request) {
  const searchParams = new URL(request.url).searchParams;
  const roomId = searchParams.get("roomId");
  if (!roomId || !isValidRoomId(roomId)) {
    return NextResponse.json({ error: "A valid room ID is required." }, { status: 400 });
  }

  const { userId } = await auth();
  const guestId = searchParams.get("guestId");
  const currentUserId = userId ?? (isValidGuestId(guestId) ? `guest-${guestId}` : null);
  const db = getDb();
  const [room] = await db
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

  const history = await db
    .select({
      id: messages.id,
      userId: messages.userId,
      username: messages.username,
      avatarUrl: messages.avatarUrl,
      content: messages.content,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .where(eq(messages.roomId, roomId))
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(100);
  const badgeTypes = await getPublicBadgeTypes(history.map((message) => message.userId));

  const reactionRows = history.length
    ? await db
        .select({
          messageId: messageReactions.messageId,
          userId: messageReactions.userId,
          emoji: messageReactions.emoji,
        })
        .from(messageReactions)
        .where(inArray(messageReactions.messageId, history.map((message) => message.id)))
    : [];
  const countsByMessage = new Map<string, Map<string, number>>();
  const myReactionByMessage = new Map<string, string>();
  for (const reaction of reactionRows) {
    const counts = countsByMessage.get(reaction.messageId) ?? new Map<string, number>();
    counts.set(reaction.emoji, (counts.get(reaction.emoji) ?? 0) + 1);
    countsByMessage.set(reaction.messageId, counts);
    if (reaction.userId === currentUserId) {
      myReactionByMessage.set(reaction.messageId, reaction.emoji);
    }
  }

  return NextResponse.json({
    messages: history.reverse().map((message) => ({
      id: message.id,
      userId: message.userId,
      username: message.username,
      avatarUrl: message.avatarUrl,
      badgeType: badgeTypes.get(message.userId) ?? null,
      content: message.content,
      createdAt: message.createdAt.toISOString(),
      isMine: currentUserId !== null && message.userId === currentUserId,
      reactions: [...(countsByMessage.get(message.id) ?? new Map()).entries()].map(
        ([emoji, count]) => ({ emoji, count }),
      ),
      myReaction: myReactionByMessage.get(message.id) ?? null,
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
  const requestedName = getDisplayName(body.username);
  const guestId = typeof body.guestId === "string" && isValidGuestId(body.guestId)
    ? body.guestId
    : null;
  if (!userId && (!requestedName || !guestId)) {
    return NextResponse.json({ error: "Guests must provide a display name and guest identity." }, { status: 400 });
  }

  const db = getDb();
  const [room] = await db
    .select({
      id: rooms.id,
      hostId: rooms.hostId,
      isPublic: rooms.isPublic,
      isActive: rooms.isActive,
    })
    .from(rooms)
    .where(eq(rooms.id, body.roomId))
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

  const memberId = userId ?? `guest-${guestId}`;
  let displayName = requestedName ?? "Member";
  let avatarUrl: string | null = null;
  const [nickname] = await db
    .select({ name: roomNicknames.name })
    .from(roomNicknames)
    .where(and(eq(roomNicknames.roomId, room.id), eq(roomNicknames.userId, memberId)))
    .limit(1);
  if (nickname) displayName = nickname.name;
  if (userId) {
    const [profile] = await db
      .select({ displayName: profiles.displayName, avatarUrl: profiles.avatarUrl })
      .from(profiles)
      .where(eq(profiles.userId, userId))
      .limit(1);
    if (profile) {
      if (!nickname) displayName = profile.displayName;
      avatarUrl = profile.avatarUrl;
    }
  }

  const badgeType = userId ? await getPublicBadgeType(memberId) : null;
  const createdAt = new Date();
  const message = {
    id: randomUUID(),
    roomId: room.id,
    userId: memberId,
    username: displayName,
    avatarUrl,
    content,
    createdAt,
  };

  try {
    await db.insert(messages).values(message);
  } catch (error) {
    console.error("Could not save a chat message to Turso.", {
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json({ error: "Could not send your message. Please try again." }, { status: 500 });
  }

  try {
    await getPusher().trigger(`private-room-${room.id}`, "new-message", {
      id: message.id,
      userId: message.userId,
      username: message.username,
      avatarUrl: message.avatarUrl,
      badgeType,
      content: message.content,
      createdAt: createdAt.toISOString(),
      reactions: [],
      myReaction: null,
    });
  } catch (error) {
    console.error("Message was saved, but Pusher could not deliver it.", {
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json(
      { error: "Your message was saved, but live delivery failed. Reload the chat to see it." },
      { status: 502 },
    );
  }

  return NextResponse.json(
    {
      message: {
        id: message.id,
        userId: message.userId,
        username: message.username,
        avatarUrl: message.avatarUrl,
        badgeType,
        content: message.content,
        createdAt: message.createdAt.toISOString(),
        isMine: true,
        reactions: [],
        myReaction: null,
      },
    },
    { status: 201 },
  );
}
