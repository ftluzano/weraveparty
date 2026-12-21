import { auth } from "@clerk/nextjs/server";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { rooms } from "@/db/schema";
import { enforceApiRateLimits, getClientIp } from "@/lib/rate-limit";
import {
  createRoomAccessCookieValue,
  getRoomAccessCookieName,
  ROOM_ACCESS_MAX_AGE_SECONDS,
  verifyRoomPassword,
} from "@/lib/room-access";
import { isSiteAdmin } from "@/lib/site-admin";
import { isRecord, isValidRoomId } from "@/lib/validation";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ roomId: string }> },
) {
  const { roomId } = await params;
  if (!isValidRoomId(roomId)) {
    return NextResponse.json({ error: "Room not found." }, { status: 404 });
  }

  const rateLimitResponse = await enforceApiRateLimits(request, [
    {
      action: "room-unlock-ip-room",
      identity: `${getClientIp(request)}:${roomId}`,
      limit: 10,
      windowMs: 15 * 60 * 1000,
    },
  ]);
  if (rateLimitResponse) return rateLimitResponse;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  if (
    !isRecord(body) ||
    typeof body.password !== "string" ||
    body.password.length < 1 ||
    body.password.length > 128
  ) {
    return NextResponse.json(
      { error: "Room passwords must be between 1 and 128 characters." },
      { status: 400 },
    );
  }

  const [room] = await getDb()
    .select({
      id: rooms.id,
      hostId: rooms.hostId,
      isPublic: rooms.isPublic,
      passwordHash: rooms.passwordHash,
      isActive: rooms.isActive,
    })
    .from(rooms)
    .where(eq(rooms.id, roomId))
    .limit(1);

  if (!room || !room.isActive) {
    return NextResponse.json({ error: "Room not found." }, { status: 404 });
  }
  if (room.isPublic) {
    return NextResponse.json({ unlocked: true });
  }

  const { userId } = await auth();
  if (userId === room.hostId || isSiteAdmin(userId)) {
    return NextResponse.json({ unlocked: true });
  }
  if (!room.passwordHash) {
    console.error("Private room is missing its password hash.", { roomId });
    return NextResponse.json({ error: "This private room is not configured correctly." }, { status: 500 });
  }

  let validPassword: boolean;
  try {
    validPassword = await verifyRoomPassword(body.password, room.passwordHash);
  } catch (error) {
    console.error("Could not verify a private room password.", {
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json({ error: "Could not verify the room password. Please try again." }, { status: 500 });
  }
  if (!validPassword) {
    return NextResponse.json({ error: "That room password is incorrect." }, { status: 401 });
  }

  let cookieValue: string;
  try {
    cookieValue = createRoomAccessCookieValue(room.id);
  } catch (error) {
    console.error("Could not sign private room access.", {
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json({ error: "Private room access is not configured." }, { status: 503 });
  }

  const response = NextResponse.json({ unlocked: true });
  response.cookies.set({
    name: getRoomAccessCookieName(room.id),
    value: cookieValue,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api",
    maxAge: ROOM_ACCESS_MAX_AGE_SECONDS,
  });
  return response;
}
