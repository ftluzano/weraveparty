import { auth } from "@clerk/nextjs/server";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { messageReactions, messages, rooms } from "@/db/schema";
import { getPusher } from "@/lib/pusher";
import { getGuestMemberIdFromRequest } from "@/lib/guest-identity";
import { hasRoomAccess } from "@/lib/room-access";
import { enforceApiRateLimits, getClientIp } from "@/lib/rate-limit";
import { getRoomKickResponse } from "@/lib/room-kicks";
import { isRecord, isValidRoomId } from "@/lib/validation";

const reactionOptions = ["👍", "❤️", "😂", "😮", "😢", "🎉"] as const;
type ReactionEmoji = (typeof reactionOptions)[number];

function isReactionEmoji(value: unknown): value is ReactionEmoji {
  return typeof value === "string" && reactionOptions.some((emoji) => emoji === value);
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
    typeof body.messageId !== "string" ||
    !/^[0-9a-f-]{36}$/i.test(body.messageId) ||
    !isReactionEmoji(body.emoji)
  ) {
    return NextResponse.json({ error: "A valid message and reaction are required." }, { status: 400 });
  }

  const { userId } = await auth();
  const memberId = userId ?? getGuestMemberIdFromRequest(request, body.roomId);
  if (!memberId) {
    return NextResponse.json({ error: "A valid guest session is required to react." }, { status: 401 });
  }
  const rateLimitResponse = await enforceApiRateLimits(request, [
    { action: "chat-reaction-member", identity: memberId, limit: 30, windowMs: 60 * 1000 },
    { action: "chat-reaction-ip", identity: getClientIp(request), limit: 60, windowMs: 60 * 1000 },
  ]);
  if (rateLimitResponse) return rateLimitResponse;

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
  const kickResponse = await getRoomKickResponse(room.id, memberId);
  if (kickResponse) return kickResponse;

  const [message] = await db
    .select({ id: messages.id })
    .from(messages)
    .where(and(eq(messages.id, body.messageId), eq(messages.roomId, room.id)))
    .limit(1);
  if (!message) {
    return NextResponse.json({ error: "Message not found in this room." }, { status: 404 });
  }

  let myReaction: ReactionEmoji | null = null;
  try {
    const [existing] = await db
      .select({ emoji: messageReactions.emoji })
      .from(messageReactions)
      .where(and(
        eq(messageReactions.messageId, message.id),
        eq(messageReactions.userId, memberId),
      ))
      .limit(1);

    if (existing?.emoji === body.emoji) {
      await db
        .delete(messageReactions)
        .where(and(
          eq(messageReactions.messageId, message.id),
          eq(messageReactions.userId, memberId),
        ));
    } else {
      await db
        .insert(messageReactions)
        .values({
          messageId: message.id,
          userId: memberId,
          emoji: body.emoji,
        })
        .onConflictDoUpdate({
          target: [messageReactions.messageId, messageReactions.userId],
          set: { emoji: body.emoji },
        });
      myReaction = body.emoji;
    }

    const reactionRows = await db
      .select({ emoji: messageReactions.emoji })
      .from(messageReactions)
      .where(eq(messageReactions.messageId, message.id));
    const counts = new Map<string, number>();
    for (const row of reactionRows) {
      counts.set(row.emoji, (counts.get(row.emoji) ?? 0) + 1);
    }
    const reactions = [...counts.entries()].map(([emoji, count]) => ({ emoji, count }));

    try {
      await getPusher().trigger(`private-room-${room.id}`, "new-reaction", {
        messageId: message.id,
        reactions,
      });
    } catch (error) {
      console.error("Reaction was saved, but Pusher could not deliver it.", {
        errorType: error instanceof Error ? error.name : "UnknownError",
      });
      return NextResponse.json(
        { error: "Your reaction was saved, but live delivery failed. Reload the chat to see it." },
        { status: 502 },
      );
    }

    return NextResponse.json({ messageId: message.id, reactions, myReaction });
  } catch (error) {
    console.error("Could not save a message reaction.", {
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json({ error: "Could not save your reaction. Please try again." }, { status: 500 });
  }
}
