import { auth } from "@clerk/nextjs/server";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { rooms } from "@/db/schema";
import { hasRoomAccess } from "@/lib/room-access";
import { isValidRoomId } from "@/lib/validation";

const allowedRoomCoverMimeTypes = new Set(["image/jpeg", "image/png", "image/webp"]);

export async function GET(
  request: Request,
  { params }: { params: Promise<{ roomId: string }> },
) {
  const { roomId } = await params;
  if (!isValidRoomId(roomId)) {
    return new NextResponse("Cover not found.", { status: 404 });
  }

  const [room] = await getDb()
    .select({
      id: rooms.id,
      hostId: rooms.hostId,
      isPublic: rooms.isPublic,
      isActive: rooms.isActive,
      coverImageData: rooms.coverImageData,
      coverImageMimeType: rooms.coverImageMimeType,
    })
    .from(rooms)
    .where(eq(rooms.id, roomId))
    .limit(1);

  if (
    !room ||
    !room.isActive ||
    !room.coverImageData ||
    !room.coverImageMimeType ||
    !allowedRoomCoverMimeTypes.has(room.coverImageMimeType)
  ) {
    return new NextResponse("Cover not found.", { status: 404 });
  }

  const { userId } = await auth();
  if (!hasRoomAccess(request, room, userId)) {
    return new NextResponse("Room password required.", { status: 403 });
  }

  const image = Buffer.from(room.coverImageData, "base64");
  return new NextResponse(new Uint8Array(image), {
    headers: {
      "Cache-Control": "private, max-age=300",
      "Content-Length": String(image.byteLength),
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Type": room.coverImageMimeType,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
