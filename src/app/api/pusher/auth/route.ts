import { auth } from "@clerk/nextjs/server";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { profiles, roomNicknames, rooms } from "@/db/schema";
import { getPusher } from "@/lib/pusher";
import { hasRoomAccess } from "@/lib/room-access";
import { getGuestMemberIdFromRequest } from "@/lib/guest-identity";
import { getRoomKickResponse } from "@/lib/room-kicks";
import { enforceApiRateLimits, getClientIp } from "@/lib/rate-limit";
import { getPublicBadgeType } from "@/lib/user-badge-data";
import { isSiteAdmin } from "@/lib/site-admin";
import { getSafeProfileName, isValidRoomId } from "@/lib/validation";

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
  const requestedRoomId = formData.get("roomId");
  const browserUserId = formData.get("browserUserId");
  const guestId = formData.get("guestId");
  const isObserver = formData.get("observer") === "true";
  const requestedName = getSafeProfileName(formData.get("name")) ?? "Guest";
  const channelRoomId = typeof channelName === "string"
    ? /^presence-room-([A-Za-z0-9_-]+)$/.exec(channelName)?.[1]
    : undefined;
  const roomId = typeof requestedRoomId === "string"
    ? requestedRoomId
    : isObserver
      ? channelRoomId
      : undefined;

  if (
    typeof socketId !== "string" ||
    !/^\d+\.\d+$/.test(socketId) ||
    typeof roomId !== "string" ||
    !isValidRoomId(roomId) ||
    typeof channelName !== "string"
  ) {
    return NextResponse.json({ error: "Invalid room presence details." }, { status: 400 });
  }
  const rateLimitResponse = await enforceApiRateLimits(request, [
    { action: "pusher-auth-ip", identity: getClientIp(request), limit: 60, windowMs: 60 * 1000 },
  ]);
  if (rateLimitResponse) return rateLimitResponse;

  const presenceChannel = channelName === `presence-room-${roomId}`;
  const chatChannel = channelName === `private-room-${roomId}`;
  if (!presenceChannel && !chatChannel) {
    return NextResponse.json({ error: "Invalid room channel." }, { status: 400 });
  }
  if (
    presenceChannel &&
    !isObserver &&
    (typeof browserUserId !== "string" || !isHyperbeamUserId(browserUserId))
  ) {
    return NextResponse.json({ error: "A valid browser identity is required." }, { status: 400 });
  }
  if (isObserver && !presenceChannel) {
    return NextResponse.json({ error: "Observers can only join room presence channels." }, { status: 400 });
  }

  const { userId } = await auth();
  let memberId: string;
  if (
    isObserver &&
    typeof guestId === "string" &&
    /^[A-Za-z0-9_-]{16,64}$/.test(guestId)
  ) {
    memberId = `observer-${roomId}-${guestId}`;
  } else if (isObserver) {
    return NextResponse.json({ error: "A valid lobby observer identity is required." }, { status: 400 });
  } else if (userId) {
    memberId = userId;
  } else {
    const guestMemberId = getGuestMemberIdFromRequest(request, roomId);
    if (!guestMemberId) {
      return NextResponse.json({ error: "A valid guest session is required." }, { status: 401 });
    }
    memberId = guestMemberId;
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
  if (!isObserver) {
    const kickResponse = await getRoomKickResponse(room.id, memberId);
    if (kickResponse) return kickResponse;
  }

  try {
    let name = requestedName;
    let avatarUrl: string | null = null;
    if (presenceChannel && !isObserver) {
      const [nickname] = await db
        .select({ name: roomNicknames.name })
        .from(roomNicknames)
        .where(and(eq(roomNicknames.roomId, room.id), eq(roomNicknames.userId, memberId)))
        .limit(1);
      const [profile] = userId
        ? await db.select({ displayName: profiles.displayName, avatarUrl: profiles.avatarUrl })
            .from(profiles)
            .where(eq(profiles.userId, userId))
            .limit(1)
        : [];
      name = nickname?.name ?? profile?.displayName ?? requestedName;
      avatarUrl = profile?.avatarUrl ?? null;
    }

    const pusher = getPusher();
    const badgeType = userId ? await getPublicBadgeType(userId) : null;
    const authorization = presenceChannel
      ? getPresenceAuthorization(
          pusher,
          socketId,
          channelName,
          memberId,
          name,
          avatarUrl,
          userId === room.hostId,
          isSiteAdmin(userId),
          typeof browserUserId === "string" ? browserUserId : null,
          badgeType,
          isObserver,
        )
      : pusher.authorizeChannel(socketId, channelName);
    return NextResponse.json(authorization);
  } catch (error) {
    console.error("Could not authorize a room channel.", {
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json({ error: "Could not join this room channel." }, { status: 500 });
  }
}

function getPresenceAuthorization(
  pusher: ReturnType<typeof getPusher>,
  socketId: string,
  channelName: string,
  memberId: string,
  name: string,
  avatarUrl: string | null,
  isHost: boolean,
  isAdmin: boolean,
  browserUserId: string | null,
  badgeType: Awaited<ReturnType<typeof getPublicBadgeType>>,
  isObserver: boolean,
) {
  if (!browserUserId && !isObserver) {
    throw new Error("A browser identity is required for room presence.");
  }
  return pusher.authorizeChannel(socketId, channelName, {
    user_id: memberId,
    user_info: isObserver
      ? { observer: true }
      : {
          name,
          avatarUrl,
          isHost,
          isAdmin,
          browserUserId,
          canControl: isHost,
          badgeType,
        },
  });
}
