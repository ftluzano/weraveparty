import { auth, currentUser } from "@clerk/nextjs/server";
import { and, eq, isNull, lte, ne, or } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { messages, profiles, roomNicknames } from "@/db/schema";
import { publishProfileUpdate } from "@/lib/profile-events";
import { getSafeProfileName, isRecord, normalizeDisplayName } from "@/lib/validation";

const NAME_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

function isUniqueConstraintError(error: unknown): boolean {
  let current = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
    if (/unique constraint|already exists/i.test(current.message)) return true;
    current = (current as Error & { cause?: unknown }).cause;
  }
  return false;
}

function nextNameChangeAt(nameChangedAt: Date | null): string | null {
  if (!nameChangedAt) return null;
  return new Date(nameChangedAt.getTime() + NAME_COOLDOWN_MS).toISOString();
}

export async function GET() {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: "Sign in to manage your profile." }, { status: 401 });

  const user = await currentUser();
  if (!user || user.id !== userId) {
    return NextResponse.json({ error: "Could not load your account profile." }, { status: 401 });
  }

  const db = getDb();
  let [profile] = await db.select().from(profiles).where(eq(profiles.userId, userId)).limit(1);
  let nameUnavailable = false;
  if (!profile) {
    const suggestedName =
      getSafeProfileName(user.fullName) ?? `Member ${userId.slice(-6)}`;
    const normalizedName = normalizeDisplayName(suggestedName);
    try {
      await db.insert(profiles).values({
        userId,
        displayName: suggestedName,
        normalizedName,
        avatarUrl: user.imageUrl,
      });
      [profile] = await db.select().from(profiles).where(eq(profiles.userId, userId)).limit(1);
    } catch (error) {
      if (!isUniqueConstraintError(error)) {
        console.error("Could not initialize a user profile.", {
          errorType: error instanceof Error ? error.name : "UnknownError",
        });
        return NextResponse.json({ error: "Could not load your account profile." }, { status: 500 });
      }
      [profile] = await db.select().from(profiles).where(eq(profiles.userId, userId)).limit(1);
      if (!profile) {
        nameUnavailable = true;
        profile = {
          userId,
          displayName: suggestedName,
          normalizedName,
          avatarUrl: user.imageUrl,
          nameChangedAt: null,
          updatedAt: new Date(),
        };
      }
    }
  }

  if (!profile) {
    return NextResponse.json({ error: "Could not load your account profile." }, { status: 500 });
  }

  return NextResponse.json({
    name: profile.displayName,
    avatarUrl: profile.avatarUrl,
    nameUnavailable,
    nameChangeAvailableAt: nextNameChangeAt(profile.nameChangedAt),
  });
}

export async function PATCH(request: Request) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: "Sign in to update your profile." }, { status: 401 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  if (!isRecord(body)) {
    return NextResponse.json({ error: "A valid display name is required." }, { status: 400 });
  }
  const displayName = getSafeProfileName(body.name);
  if (!displayName) {
    return NextResponse.json(
      { error: "Names can contain letters, numbers, and spaces only (up to 40 characters)." },
      { status: 400 },
    );
  }

  const db = getDb();
  const [existing] = await db.select().from(profiles).where(eq(profiles.userId, userId)).limit(1);
  const normalizedName = normalizeDisplayName(displayName);
  if (existing?.normalizedName === normalizedName) {
    return NextResponse.json({
      name: existing.displayName,
      avatarUrl: existing.avatarUrl,
      nameChangeAvailableAt: nextNameChangeAt(existing.nameChangedAt),
    });
  }

  const availableAt = nextNameChangeAt(existing?.nameChangedAt ?? null);
  if (availableAt && Date.now() < new Date(availableAt).getTime()) {
    return NextResponse.json(
      {
        error: "You can change your account name once every 7 days.",
        nameChangeAvailableAt: availableAt,
      },
      { status: 429 },
    );
  }

  const [conflict] = await db
    .select({ userId: profiles.userId })
    .from(profiles)
    .where(and(eq(profiles.normalizedName, normalizedName), ne(profiles.userId, userId)))
    .limit(1);
  if (conflict) {
    return NextResponse.json({ error: "That name is already in use. Choose another one." }, { status: 409 });
  }

  const now = new Date();
  const cooldownCutoff = new Date(now.getTime() - NAME_COOLDOWN_MS);
  let writtenProfile: typeof profiles.$inferSelect | undefined;
  try {
    writtenProfile = await db.transaction(async (transaction) => {
      if (existing) {
        const [updated] = await transaction
          .update(profiles)
          .set({ displayName, normalizedName, nameChangedAt: now, updatedAt: now })
          .where(and(
            eq(profiles.userId, userId),
            or(isNull(profiles.nameChangedAt), lte(profiles.nameChangedAt, cooldownCutoff)),
          ))
          .returning();
        if (!updated) return undefined;

        const defaultNicknames = await transaction
          .select({ roomId: roomNicknames.roomId })
          .from(roomNicknames)
          .where(and(eq(roomNicknames.userId, userId), eq(roomNicknames.isCustom, false)));
        for (const { roomId } of defaultNicknames) {
          const [nameConflict] = await transaction
            .select({ userId: roomNicknames.userId })
            .from(roomNicknames)
            .where(and(
              eq(roomNicknames.roomId, roomId),
              eq(roomNicknames.normalizedName, normalizedName),
              ne(roomNicknames.userId, userId),
            ))
            .limit(1);
          if (!nameConflict) {
            await transaction
              .update(roomNicknames)
              .set({ name: displayName, normalizedName, updatedAt: now })
              .where(and(
                eq(roomNicknames.roomId, roomId),
                eq(roomNicknames.userId, userId),
                eq(roomNicknames.isCustom, false),
              ));
            await transaction
              .update(messages)
              .set({ username: displayName })
              .where(and(
                eq(messages.roomId, roomId),
                eq(messages.userId, userId),
                eq(messages.username, existing.displayName),
              ));
          }
        }
        return updated;
      }

      const user = await currentUser();
      const [created] = await transaction
        .insert(profiles)
        .values({
          userId,
          displayName,
          normalizedName,
          avatarUrl: user?.imageUrl ?? null,
          nameChangedAt: now,
          updatedAt: now,
        })
        .returning();
      return created;
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return NextResponse.json({ error: "That name is already in use. Choose another one." }, { status: 409 });
    }
    console.error("Could not update a user profile.", {
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json({ error: "Could not update your profile. Please try again." }, { status: 500 });
  }

  if (!writtenProfile) {
    const [latest] = await db.select().from(profiles).where(eq(profiles.userId, userId)).limit(1);
    const latestAvailableAt = nextNameChangeAt(latest?.nameChangedAt ?? null);
    return NextResponse.json(
      {
        error: "You can change your account name once every 7 days.",
        nameChangeAvailableAt: latestAvailableAt,
      },
      { status: 429 },
    );
  }

  try {
    await publishProfileUpdate(userId, writtenProfile.displayName, writtenProfile.avatarUrl);
  } catch (error) {
    console.error("Profile was saved, but live profile updates could not be delivered.", {
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json(
      { error: "Your profile was saved, but live updates failed. Reload the room to see the change." },
      { status: 502 },
    );
  }

  return NextResponse.json({
    name: writtenProfile.displayName,
    avatarUrl: writtenProfile.avatarUrl,
    nameChangeAvailableAt: nextNameChangeAt(writtenProfile.nameChangedAt),
  });
}
