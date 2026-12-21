import { auth } from "@clerk/nextjs/server";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { messages, rooms } from "@/db/schema";
import { getGuestMemberIdFromRequest } from "@/lib/guest-identity";
import { hasRoomAccess } from "@/lib/room-access";
import { enforceApiRateLimits, getClientIp } from "@/lib/rate-limit";
import { getRoomKickResponse } from "@/lib/room-kicks";

const allowedImageMimeTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
export async function GET(
  request: Request,
  { params }: { params: Promise<{ messageId: string }> },
) {
  const { messageId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(messageId)) {
    return new NextResponse("Image not found.", { status: 404 });
  }

  const ipRateLimitResponse = await enforceApiRateLimits(request, [
    { action: "chat-image-ip", identity: getClientIp(request), limit: 240, windowMs: 60 * 1000 },
  ]);
  if (ipRateLimitResponse) return ipRateLimitResponse;

  const db = getDb();
  const [message] = await db
    .select({
      roomId: messages.roomId,
      imageData: messages.imageData,
      imageMimeType: messages.imageMimeType,
    })
    .from(messages)
    .where(eq(messages.id, messageId))
    .limit(1);

  if (
    !message ||
    !message.imageData ||
    !message.imageMimeType ||
    !allowedImageMimeTypes.has(message.imageMimeType)
  ) {
    return new NextResponse("Image not found.", { status: 404 });
  }

  const [room] = await db
    .select({
      id: rooms.id,
      hostId: rooms.hostId,
      isPublic: rooms.isPublic,
      isActive: rooms.isActive,
    })
    .from(rooms)
    .where(eq(rooms.id, message.roomId))
    .limit(1);
  if (!room || !room.isActive) {
    return new NextResponse("Image not found.", { status: 404 });
  }

  const { userId } = await auth();
  if (!hasRoomAccess(request, room, userId)) {
    return new NextResponse("Room password required.", { status: 403 });
  }
  const memberId = userId ?? getGuestMemberIdFromRequest(request, room.id);
  if (!memberId) {
    return new NextResponse("A valid guest session is required.", { status: 401 });
  }
  const rateLimitResponse = await enforceApiRateLimits(request, [
    { action: "chat-image-member", identity: memberId, limit: 120, windowMs: 60 * 1000 },
  ]);
  if (rateLimitResponse) return rateLimitResponse;
  const kickResponse = await getRoomKickResponse(room.id, memberId);
  if (kickResponse) {
    return new NextResponse("You have been removed from this room by the host.", { status: 403 });
  }

  const image = Buffer.from(message.imageData, "base64");
  return new NextResponse(new Uint8Array(image), {
    headers: {
      "Cache-Control": "private, max-age=300",
      "Content-Length": String(image.byteLength),
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Type": message.imageMimeType,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
