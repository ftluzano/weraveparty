import { auth, currentUser } from "@clerk/nextjs/server";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { messages, profiles } from "@/db/schema";
import { publishProfileUpdate } from "@/lib/profile-events";

export async function POST() {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: "Sign in to update your profile picture." }, { status: 401 });

  const user = await currentUser();
  if (!user || user.id !== userId) {
    return NextResponse.json({ error: "Could not load your account profile." }, { status: 401 });
  }

  const db = getDb();
  const [profile] = await db.select().from(profiles).where(eq(profiles.userId, userId)).limit(1);
  if (!profile) {
    return NextResponse.json({ error: "Load your profile before changing its picture." }, { status: 409 });
  }

  try {
    await db
      .update(profiles)
      .set({ avatarUrl: user.imageUrl, updatedAt: new Date() })
      .where(eq(profiles.userId, userId));
    await db.update(messages).set({ avatarUrl: user.imageUrl }).where(eq(messages.userId, userId));
  } catch (error) {
    console.error("Could not save the updated profile picture.", {
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json({ error: "Could not save your profile picture. Please try again." }, { status: 500 });
  }

  try {
    await publishProfileUpdate(userId, profile.displayName, user.imageUrl);
  } catch (error) {
    console.error("Profile picture was saved, but live profile updates could not be delivered.", {
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json(
      { error: "Your picture was saved, but live updates failed. Reload the room to see it." },
      { status: 502 },
    );
  }

  return NextResponse.json({ avatarUrl: user.imageUrl });
}
