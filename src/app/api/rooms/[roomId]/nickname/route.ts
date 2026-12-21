import { auth, currentUser } from "@clerk/nextjs/server";
import { and, eq, lt, lte, ne, or, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import {
  messages,
  nicknameChangeLimits,
  profiles,
  roomNicknames,
  rooms,
} from "@/db/schema";
import { getPusher } from "@/lib/pusher";
import { hasRoomAccess } from "@/lib/room-access";
import { getRoomKickResponse } from "@/lib/room-kicks";
import { getSafeProfileName, isRecord, isValidRoomId, normalizeDisplayName } from "@/lib/validation";

const NICKNAME_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const isValidGuestId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(value);

function isUniqueConstraintError(error: unknown): boolean {
  let current = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
    if (/unique constraint|already exists/i.test(current.message)) return true;
    current = (current as Error & { cause?: unknown }).cause;
  }
  return false;
}

async function getRoomAndIdentity(
  request: Request,
  roomId: string,
  guestId: unknown,
) {
  const { userId } = await auth();
  if (!userId && !isValidGuestId(guestId)) {
    return { response: NextResponse.json({ error: "A guest identity is required." }, { status: 400 }) };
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
    return { response: NextResponse.json({ error: "Room not found." }, { status: 404 }) };
  }
  if (!hasRoomAccess(request, room, userId)) {
    return {
      response: NextResponse.json(
        { error: "Enter the password to access this private room.", code: "PASSWORD_REQUIRED" },
        { status: 423 },
      ),
    };
  }

  const memberId = userId ?? `guest-${guestId}`;
  const kickResponse = await getRoomKickResponse(room.id, memberId);
  if (kickResponse) return { response: kickResponse };

  let profile: typeof profiles.$inferSelect | null = null;
  if (userId) {
    [profile] = await db.select().from(profiles).where(eq(profiles.userId, userId)).limit(1);
    if (!profile || !profile.avatarUrl) {
      const clerkUser = await currentUser();
      const accountName = [clerkUser?.firstName, clerkUser?.lastName]
        .filter((part): part is string => typeof part === "string" && Boolean(part.trim()))
        .join(" ");
      const emailName = clerkUser?.primaryEmailAddress?.emailAddress.split("@")[0];
      const suggestedName =
        getSafeProfileName(clerkUser?.fullName) ??
        getSafeProfileName(accountName) ??
        getSafeProfileName(clerkUser?.username) ??
        getSafeProfileName(emailName) ??
        `Member ${userId.slice(-6)}`;
      if (profile) {
        if (clerkUser?.imageUrl) {
          await db
            .update(profiles)
            .set({ avatarUrl: clerkUser.imageUrl, updatedAt: new Date() })
            .where(eq(profiles.userId, userId));
          profile = { ...profile, avatarUrl: clerkUser.imageUrl };
        }
      } else {
        try {
          await db.insert(profiles).values({
            userId,
            displayName: suggestedName,
            normalizedName: normalizeDisplayName(suggestedName),
            avatarUrl: clerkUser?.imageUrl ?? null,
          });
        } catch (error) {
          if (isUniqueConstraintError(error)) {
            [profile] = await db.select().from(profiles).where(eq(profiles.userId, userId)).limit(1);
            if (!profile) {
              const uniqueName = `${suggestedName} ${userId.slice(-4)}`;
              try {
                await db.insert(profiles).values({
                  userId,
                  displayName: uniqueName,
                  normalizedName: normalizeDisplayName(uniqueName),
                  avatarUrl: clerkUser?.imageUrl ?? null,
                });
              } catch (fallbackError) {
                console.error("Could not assign a unique profile name to a room member.", {
                  errorType: fallbackError instanceof Error ? fallbackError.name : "UnknownError",
                });
                return { response: NextResponse.json({ error: "Could not load your profile." }, { status: 500 }) };
              }
            }
          } else {
            console.error("Could not initialize a room member profile.", {
              errorType: error instanceof Error ? error.name : "UnknownError",
            });
            return { response: NextResponse.json({ error: "Could not load your profile." }, { status: 500 }) };
          }
        }
        [profile] = await db.select().from(profiles).where(eq(profiles.userId, userId)).limit(1);
      }
    }
  }

  return { db, room, userId, memberId, profile: profile ?? null };
}

async function getOrCreateNickname(
  db: ReturnType<typeof getDb>,
  roomId: string,
  memberId: string,
  suggestedName: string,
) {
  const [current] = await db
    .select()
    .from(roomNicknames)
    .where(and(eq(roomNicknames.roomId, roomId), eq(roomNicknames.userId, memberId)))
    .limit(1);
  if (current) return current;

  let name = suggestedName;
  const [conflict] = await db
    .select({ userId: roomNicknames.userId })
    .from(roomNicknames)
    .where(and(
      eq(roomNicknames.roomId, roomId),
      eq(roomNicknames.normalizedName, normalizeDisplayName(name)),
    ))
    .limit(1);
  if (conflict) name = `${suggestedName} ${memberId.slice(-4)}`;

  await db
    .insert(roomNicknames)
    .values({
      roomId,
      userId: memberId,
      name,
      normalizedName: normalizeDisplayName(name),
      isCustom: false,
    })
    .onConflictDoNothing();
  const [created] = await db
    .select()
    .from(roomNicknames)
    .where(and(eq(roomNicknames.roomId, roomId), eq(roomNicknames.userId, memberId)))
    .limit(1);
  if (!created) throw new Error("Could not create a room nickname.");
  return created;
}

function getNicknameQuota(changeCount: number, windowStartedAt: Date | null) {
  if (!windowStartedAt || windowStartedAt.getTime() <= Date.now() - NICKNAME_WINDOW_MS) {
    return { changesLeft: 2, nextChangeAt: null };
  }
  return {
    changesLeft: Math.max(0, 2 - changeCount),
    nextChangeAt: changeCount >= 2
      ? new Date(windowStartedAt.getTime() + NICKNAME_WINDOW_MS).toISOString()
      : null,
  };
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ roomId: string }> },
) {
  const { roomId } = await params;
  if (!isValidRoomId(roomId)) return NextResponse.json({ error: "Room not found." }, { status: 404 });

  const result = await getRoomAndIdentity(
    request,
    roomId,
    new URL(request.url).searchParams.get("guestId"),
  );
  if ("response" in result) return result.response;

  try {
    const suggestedName =
      result.profile?.displayName ??
      getSafeProfileName(new URL(request.url).searchParams.get("name")) ??
      `Guest ${result.memberId.slice(-4)}`;
    const nickname = await getOrCreateNickname(result.db, roomId, result.memberId, suggestedName);
    const [quota] = await result.db
      .select()
      .from(nicknameChangeLimits)
      .where(eq(nicknameChangeLimits.userId, result.memberId))
      .limit(1);

    return NextResponse.json({
      name: nickname.name,
      avatarUrl: result.profile?.avatarUrl ?? null,
      ...getNicknameQuota(quota?.changesCount ?? 0, quota?.windowStartedAt ?? null),
    });
  } catch (error) {
    console.error("Could not load a room nickname.", {
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json({ error: "Could not load your room nickname." }, { status: 500 });
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ roomId: string }> },
) {
  const { roomId } = await params;
  if (!isValidRoomId(roomId)) return NextResponse.json({ error: "Room not found." }, { status: 404 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  if (!isRecord(body)) {
    return NextResponse.json({ error: "A valid nickname is required." }, { status: 400 });
  }

  const result = await getRoomAndIdentity(request, roomId, body.guestId);
  if ("response" in result) return result.response;

  const name = getSafeProfileName(body.name);
  if (!name) {
    return NextResponse.json(
      { error: "Nicknames can contain letters, numbers, and spaces only (up to 40 characters)." },
      { status: 400 },
    );
  }

  try {
    const oldNickname = await getOrCreateNickname(
      result.db,
      roomId,
      result.memberId,
      result.profile?.displayName ?? `Guest ${result.memberId.slice(-4)}`,
    );
    const normalizedName = normalizeDisplayName(name);
    if (oldNickname.normalizedName === normalizedName) {
      const [quota] = await result.db
        .select()
        .from(nicknameChangeLimits)
        .where(eq(nicknameChangeLimits.userId, result.memberId))
        .limit(1);
      return NextResponse.json({
        name: oldNickname.name,
        changesLeft: getNicknameQuota(quota?.changesCount ?? 0, quota?.windowStartedAt ?? null).changesLeft,
        nextChangeAt: getNicknameQuota(quota?.changesCount ?? 0, quota?.windowStartedAt ?? null).nextChangeAt,
        avatarUrl: result.profile?.avatarUrl ?? null,
      });
    }

    const [nameConflict] = await result.db
      .select({ userId: roomNicknames.userId })
      .from(roomNicknames)
      .where(and(
        eq(roomNicknames.roomId, roomId),
        eq(roomNicknames.normalizedName, normalizedName),
        ne(roomNicknames.userId, result.memberId),
      ))
      .limit(1);
    if (nameConflict) {
      return NextResponse.json({ error: "That nickname is already in use in this room." }, { status: 409 });
    }

    const now = new Date();
    const cutoff = new Date(now.getTime() - NICKNAME_WINDOW_MS);
    const [quota] = await result.db
      .insert(nicknameChangeLimits)
      .values({ userId: result.memberId, windowStartedAt: now, changesCount: 1 })
      .onConflictDoUpdate({
        target: nicknameChangeLimits.userId,
        set: {
          windowStartedAt: sql`CASE WHEN ${nicknameChangeLimits.windowStartedAt} <= ${cutoff} THEN ${now} ELSE ${nicknameChangeLimits.windowStartedAt} END`,
          changesCount: sql`CASE WHEN ${nicknameChangeLimits.windowStartedAt} <= ${cutoff} THEN 1 ELSE ${nicknameChangeLimits.changesCount} + 1 END`,
        },
        where: or(
          lte(nicknameChangeLimits.windowStartedAt, cutoff),
          lt(nicknameChangeLimits.changesCount, 2),
        ),
      })
      .returning({
        changesCount: nicknameChangeLimits.changesCount,
        windowStartedAt: nicknameChangeLimits.windowStartedAt,
      });

    if (!quota) {
      const [currentQuota] = await result.db
        .select()
        .from(nicknameChangeLimits)
        .where(eq(nicknameChangeLimits.userId, result.memberId))
        .limit(1);
      const availableAt = currentQuota
        ? new Date(currentQuota.windowStartedAt.getTime() + NICKNAME_WINDOW_MS).toISOString()
        : null;
      return NextResponse.json(
        {
          error: "You can change your room nickname twice every 7 days.",
          changesLeft: 0,
          nextChangeAt: availableAt,
        },
        { status: 429 },
      );
    }

    await result.db
      .update(roomNicknames)
      .set({ name, normalizedName, isCustom: true, updatedAt: now })
      .where(and(
        eq(roomNicknames.roomId, roomId),
        eq(roomNicknames.userId, result.memberId),
      ));
    await result.db
      .update(messages)
      .set({ username: name })
      .where(and(eq(messages.roomId, roomId), eq(messages.userId, result.memberId)));

    const quotaInfo = getNicknameQuota(quota.changesCount, quota.windowStartedAt);
    await getPusher().trigger(
      [`private-room-${roomId}`, `presence-room-${roomId}`],
      "nickname-updated",
      {
        userId: result.memberId,
        name,
        avatarUrl: result.profile?.avatarUrl ?? null,
      },
    );
    return NextResponse.json({
      name,
      avatarUrl: result.profile?.avatarUrl ?? null,
      ...quotaInfo,
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return NextResponse.json({ error: "That nickname is already in use in this room." }, { status: 409 });
    }
    console.error("Could not save a room nickname.", {
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json({ error: "Could not save your nickname. Please try again." }, { status: 500 });
  }
}
