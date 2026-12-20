import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { roomCapacitySlots, rooms } from "@/db/schema";
import { getPusher } from "@/lib/pusher";
import { isRecord, isValidRoomId } from "@/lib/validation";

async function getPresenceCount(channelName: string): Promise<number> {
  const response = await getPusher().get({
    path: `/channels/${encodeURIComponent(channelName)}`,
    params: { info: "user_count" },
  });
  if (response.status === 404) return 0;
  if (!response.ok) {
    throw new Error(`Pusher presence lookup failed with status ${response.status}.`);
  }

  const payload: unknown = await response.json();
  if (!isRecord(payload) || typeof payload.user_count !== "number") {
    throw new Error("Pusher returned an invalid presence count.");
  }
  return payload.user_count;
}

async function deleteEmptyRoom(roomId: string) {
  const db = getDb();
  const [room] = await db
    .select({
      id: rooms.id,
      hyperbeamSessionId: rooms.hyperbeamSessionId,
    })
    .from(rooms)
    .where(eq(rooms.id, roomId))
    .limit(1);
  if (!room) return;

  await db.update(rooms).set({ isActive: false }).where(eq(rooms.id, roomId));
  let memberCount: number;
  try {
    memberCount = await getPresenceCount(`presence-room-${roomId}`);
  } catch (error) {
    await db.update(rooms).set({ isActive: true }).where(eq(rooms.id, roomId));
    throw error;
  }

  if (memberCount > 0) {
    await db.update(rooms).set({ isActive: true }).where(eq(rooms.id, roomId));
    return;
  }

  const apiKey = process.env.HYPERBEAM_API_KEY;
  if (apiKey) {
    try {
      const response = await fetch(
        `https://engine.hyperbeam.com/v0/vm/${encodeURIComponent(room.hyperbeamSessionId)}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${apiKey}` },
          cache: "no-store",
        },
      );
      if (!response.ok) {
        console.error("Hyperbeam did not delete an empty room session.", {
          roomId,
          status: response.status,
        });
      }
    } catch (error) {
      console.error("Could not reach Hyperbeam while deleting an empty room.", {
        roomId,
        errorType: error instanceof Error ? error.name : "UnknownError",
      });
    }
  } else {
    console.error("Could not delete an empty Hyperbeam session because the API key is missing.", { roomId });
  }

  await db.delete(roomCapacitySlots).where(eq(roomCapacitySlots.roomId, roomId));
  await db.delete(rooms).where(eq(rooms.id, roomId));
}

export async function POST(request: Request) {
  const rawBody = await request.text();
  const headers = Object.fromEntries(request.headers.entries());
  let events: Array<{ name: string; channel: string }>;
  try {
    const webhook = getPusher().webhook({ headers, rawBody });
    if (!webhook.isContentTypeValid() || !webhook.isBodyValid() || !webhook.isValid()) {
      return NextResponse.json({ error: "Invalid Pusher webhook." }, { status: 401 });
    }
    events = webhook.getEvents();
  } catch (error) {
    console.error("Could not validate a Pusher webhook.", {
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json({ error: "Invalid Pusher webhook." }, { status: 401 });
  }

  try {
    for (const event of events) {
      if (event.name !== "channel_vacated") continue;
      const match = /^presence-room-([A-Za-z0-9_-]{6,32})$/.exec(event.channel);
      if (!match || !isValidRoomId(match[1])) continue;
      await deleteEmptyRoom(match[1]);
    }
  } catch (error) {
    console.error("Could not process a Pusher room-vacancy event.", {
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json({ error: "Room cleanup could not be completed." }, { status: 503 });
  }

  return NextResponse.json({ received: true });
}
