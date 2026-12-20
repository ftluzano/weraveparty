import { auth } from "@clerk/nextjs/server";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { rooms } from "@/db/schema";
import { getPusher } from "@/lib/pusher";
import { isRecord, isValidRoomId } from "@/lib/validation";

type RoleOperation = "addRoles" | "removeRoles";

async function updateRoles(
  embedUrl: string,
  adminToken: string,
  operation: RoleOperation,
  userIds: string[],
) {
  const sessionUrl = new URL(embedUrl);
  if (sessionUrl.protocol !== "https:" || !sessionUrl.hostname.endsWith(".hyperbeam.com")) {
    throw new Error("Stored Hyperbeam embed URL has an invalid origin.");
  }
  sessionUrl.search = "";
  sessionUrl.hash = "";

  const endpoint = `${sessionUrl.toString().replace(/\/$/, "")}/${operation}`;
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${adminToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify([userIds, ["control"], false]),
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(`Hyperbeam role update failed with status ${response.status}.`);
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ roomId: string }> },
) {
  const { roomId } = await params;
  if (!isValidRoomId(roomId)) {
    return NextResponse.json({ error: "Room not found." }, { status: 404 });
  }

  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Sign in as the room host to change control." }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }

  if (
    !isRecord(body) ||
    typeof body.userId !== "string" ||
    !/^[A-Za-z0-9_-]{1,200}$/.test(body.userId) ||
    (body.memberId !== undefined &&
      (typeof body.memberId !== "string" ||
        !/^[A-Za-z0-9_-]{1,128}$/.test(body.memberId))) ||
    typeof body.enabled !== "boolean"
  ) {
    return NextResponse.json({ error: "A participant and control state are required." }, { status: 400 });
  }

  const [room] = await getDb()
    .select()
    .from(rooms)
    .where(eq(rooms.id, roomId))
    .limit(1);

  if (!room || !room.isActive) {
    return NextResponse.json({ error: "Room not found." }, { status: 404 });
  }
  if (room.hostId !== userId) {
    return NextResponse.json({ error: "Only the room host can change browser control." }, { status: 403 });
  }
  const memberId = typeof body.memberId === "string" ? body.memberId : userId;
  if (memberId === userId && !body.enabled) {
    return NextResponse.json({ error: "The host's browser control cannot be revoked." }, { status: 400 });
  }

  try {
    if (body.enabled) {
      await updateRoles(
        room.hyperbeamEmbedUrl,
        room.hyperbeamAdminToken,
        "addRoles",
        [body.userId],
      );
    } else {
      await updateRoles(
        room.hyperbeamEmbedUrl,
        room.hyperbeamAdminToken,
        "removeRoles",
        [body.userId],
      );
    }
  } catch (error) {
    console.error("Could not update Hyperbeam room control.", {
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json({ error: "Could not update browser control. Please try again." }, { status: 502 });
  }

  try {
    await getPusher().trigger(`presence-room-${roomId}`, "room-control-updated", {
      memberId,
      enabled: body.enabled,
    });
  } catch (error) {
    console.error("Could not broadcast a room control update.", {
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
  }

  return NextResponse.json({ enabled: body.enabled, memberId });
}
