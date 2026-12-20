import { NextResponse } from "next/server";
import { getPusher } from "@/lib/pusher";
import { removeRoomIfUnoccupied } from "@/lib/room-lifecycle";
import { isValidRoomId } from "@/lib/validation";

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
      await removeRoomIfUnoccupied(match[1], true);
    }
  } catch (error) {
    console.error("Could not process a Pusher room-vacancy event.", {
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json({ error: "Room cleanup could not be completed." }, { status: 503 });
  }

  return NextResponse.json({ received: true });
}
