import { auth } from "@clerk/nextjs/server";
import { and, desc, eq, inArray } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { messageReactions, messages, profiles, roomNicknames, rooms } from "@/db/schema";
import { getPublicBadgeType, getPublicBadgeTypes } from "@/lib/user-badge-data";
import { getPusher } from "@/lib/pusher";
import { hasRoomAccess } from "@/lib/room-access";
import { getRoomKickResponse } from "@/lib/room-kicks";
import { getDisplayName, isRecord, isValidRoomId } from "@/lib/validation";

const isValidGuestId = (value: string | null): value is string =>
  value !== null && /^[A-Za-z0-9_-]{16,64}$/.test(value);

const MAX_CHAT_IMAGE_BYTES = 5 * 1024 * 1024;
const allowedImageMimeTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

function getImageMimeType(bytes: Uint8Array): string | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 6 &&
    String.fromCharCode(...bytes.slice(0, 6)).match(/^GIF8[79]a$/)
  ) {
    return "image/gif";
  }
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

export async function GET(request: Request) {
  const searchParams = new URL(request.url).searchParams;
  const roomId = searchParams.get("roomId");
  if (!roomId || !isValidRoomId(roomId)) {
    return NextResponse.json({ error: "A valid room ID is required." }, { status: 400 });
  }

  const { userId } = await auth();
  const guestId = searchParams.get("guestId");
  const currentUserId = userId ?? (isValidGuestId(guestId) ? `guest-${guestId}` : null);
  if (!currentUserId) {
    return NextResponse.json({ error: "A guest identity is required to load chat." }, { status: 400 });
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
  if (currentUserId) {
    const kickResponse = await getRoomKickResponse(room.id, currentUserId);
    if (kickResponse) return kickResponse;
  }

  const recentHistory = await db
    .select({
      id: messages.id,
      userId: messages.userId,
      username: messages.username,
      avatarUrl: messages.avatarUrl,
      content: messages.content,
      imageMimeType: messages.imageMimeType,
      replyToMessageId: messages.replyToMessageId,
      isPinned: messages.isPinned,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .where(eq(messages.roomId, roomId))
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(100);
  const pinnedHistory = await db
    .select({
      id: messages.id,
      userId: messages.userId,
      username: messages.username,
      avatarUrl: messages.avatarUrl,
      content: messages.content,
      imageMimeType: messages.imageMimeType,
      replyToMessageId: messages.replyToMessageId,
      isPinned: messages.isPinned,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .where(and(eq(messages.roomId, roomId), eq(messages.isPinned, true)));
  const historyById = new Map(
    [...recentHistory, ...pinnedHistory].map((message) => [message.id, message]),
  );
  const history = [...historyById.values()].sort(
    (first, second) => second.createdAt.getTime() - first.createdAt.getTime(),
  );
  const replyIds = [...new Set(history.flatMap((message) =>
    message.replyToMessageId ? [message.replyToMessageId] : [],
  ))];
  const replyMessages = replyIds.length
    ? await db
        .select({
          id: messages.id,
          username: messages.username,
          content: messages.content,
          imageMimeType: messages.imageMimeType,
        })
        .from(messages)
        .where(and(eq(messages.roomId, roomId), inArray(messages.id, replyIds)))
    : [];
  const repliesById = new Map(replyMessages.map((message) => [message.id, message]));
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
      imageUrl: message.imageMimeType ? `/api/chat/${encodeURIComponent(message.id)}/image` : null,
      replyTo: message.replyToMessageId
        ? (() => {
            const reply = repliesById.get(message.replyToMessageId);
            return reply
              ? {
                  id: reply.id,
                  username: reply.username,
                  content: reply.content,
                  hasImage: Boolean(reply.imageMimeType),
                }
              : null;
          })()
        : null,
      isPinned: message.isPinned,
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
  let imageFile: File | null = null;
  try {
    if (request.headers.get("content-type")?.includes("multipart/form-data")) {
      const formData = await request.formData();
      const uploadedImage = formData.get("image");
      if (typeof File !== "undefined" && uploadedImage instanceof File && uploadedImage.size > 0) {
        imageFile = uploadedImage;
      } else if (uploadedImage !== null && typeof uploadedImage !== "string") {
        return NextResponse.json({ error: "The attached image is invalid." }, { status: 400 });
      }
      body = {
        roomId: formData.get("roomId"),
        username: formData.get("username"),
        guestId: formData.get("guestId"),
        content: formData.get("content"),
        replyToMessageId: formData.get("replyToMessageId"),
      };
    } else {
      body = await request.json();
    }
  } catch {
    return NextResponse.json({ error: "Request body must contain valid message data." }, { status: 400 });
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
  if (content.length > 500 || (!content && !imageFile)) {
    return NextResponse.json(
      { error: "Messages need text or an image, and text must be 500 characters or fewer." },
      { status: 400 },
    );
  }

  let replyToMessageId: string | null = null;
  if (
    body.replyToMessageId !== undefined &&
    body.replyToMessageId !== null &&
    body.replyToMessageId !== ""
  ) {
    if (
      typeof body.replyToMessageId !== "string" ||
      !/^[0-9a-f-]{36}$/i.test(body.replyToMessageId)
    ) {
      return NextResponse.json({ error: "The reply target is invalid." }, { status: 400 });
    }
    replyToMessageId = body.replyToMessageId;
  }

  let imageData: string | null = null;
  let imageMimeType: string | null = null;
  if (imageFile) {
    if (imageFile.size > MAX_CHAT_IMAGE_BYTES) {
      return NextResponse.json({ error: "Images must be 5 MB or smaller." }, { status: 413 });
    }
    const bytes = new Uint8Array(await imageFile.arrayBuffer());
    const detectedMimeType = getImageMimeType(bytes);
    if (
      !detectedMimeType ||
      !allowedImageMimeTypes.has(detectedMimeType) ||
      (imageFile.type && imageFile.type !== detectedMimeType)
    ) {
      return NextResponse.json(
        { error: "Choose a valid JPEG, PNG, WebP, or GIF image." },
        { status: 415 },
      );
    }
    imageData = Buffer.from(bytes).toString("base64");
    imageMimeType = detectedMimeType;
  }

  const { userId } = await auth();
  const requestedName = getDisplayName(body.username);
  const guestId = typeof body.guestId === "string" && isValidGuestId(body.guestId)
    ? body.guestId
    : null;
  if (!userId && (!requestedName || !guestId)) {
    return NextResponse.json({ error: "Guests must provide a display name and guest identity." }, { status: 400 });
  }
  const memberId = userId ?? `guest-${guestId}`;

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

  let replyTo: {
    id: string;
    username: string;
    content: string;
    hasImage: boolean;
  } | null = null;
  if (replyToMessageId) {
    const [replyMessage] = await db
      .select({
        id: messages.id,
        username: messages.username,
        content: messages.content,
        imageMimeType: messages.imageMimeType,
      })
      .from(messages)
      .where(and(
        eq(messages.id, replyToMessageId),
        eq(messages.roomId, room.id),
      ))
      .limit(1);
    if (!replyMessage) {
      return NextResponse.json({ error: "The message you are replying to was not found." }, { status: 404 });
    }
    replyTo = {
      id: replyMessage.id,
      username: replyMessage.username,
      content: replyMessage.content,
      hasImage: Boolean(replyMessage.imageMimeType),
    };
  }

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
    imageData,
    imageMimeType,
    replyToMessageId,
    isPinned: false,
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
      imageUrl: imageMimeType ? `/api/chat/${encodeURIComponent(message.id)}/image` : null,
      replyTo,
      isPinned: message.isPinned,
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
        imageUrl: imageMimeType ? `/api/chat/${encodeURIComponent(message.id)}/image` : null,
        replyTo,
        isPinned: message.isPinned,
        createdAt: message.createdAt.toISOString(),
        isMine: true,
        reactions: [],
        myReaction: null,
      },
    },
    { status: 201 },
  );
}
