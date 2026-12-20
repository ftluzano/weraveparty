import { auth } from "@clerk/nextjs/server";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { rooms } from "@/db/schema";
import { isRecord, isValidRoomId } from "@/lib/validation";

type RoleOperation = "addRoles" | "removeRoles";

async function updateRoles(
  embedUrl: string,
  adminToken: string,
  operation: RoleOperation,
  userIds: string[],
  exclusive = false,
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
    body: JSON.stringify([userIds, ["control"], exclusive]),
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
    typeof body.enabled !== "boolean"
  ) {
    return NextResponse.json({ error: "A Hyperbeam user ID and control state are required." }, { status: 400 });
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

  try {
    if (body.enabled) {
      await updateRoles(
        room.hyperbeamEmbedUrl,
        room.hyperbeamAdminToken,
        "addRoles",
        [body.userId],
      );
      await updateRoles(
        room.hyperbeamEmbedUrl,
        room.hyperbeamAdminToken,
        "addRoles",
        [body.userId],
        true,
      );
    } else {
      await updateRoles(
        room.hyperbeamEmbedUrl,
        room.hyperbeamAdminToken,
        "removeRoles",
        [body.userId],
        true,
      );
      await updateRoles(
        room.hyperbeamEmbedUrl,
        room.hyperbeamAdminToken,
        "addRoles",
        [body.userId],
      );
    }
  } catch (error) {
    console.error("Could not update Hyperbeam room control.", error);
    return NextResponse.json({ error: "Could not update browser control. Please try again." }, { status: 502 });
  }

  return NextResponse.json({ enabled: body.enabled });
}
