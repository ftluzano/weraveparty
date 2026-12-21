import { auth } from "@clerk/nextjs/server";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { rooms } from "@/db/schema";
import { getPusher } from "@/lib/pusher";
import { isRecord, isValidRoomId } from "@/lib/validation";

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
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.userId) ||
    (body.memberId !== undefined &&
      (typeof body.memberId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(body.memberId))) ||
    typeof body.enabled !== "boolean"
  ) {
    return NextResponse.json({ error: "A participant and control state are required." }, { status: 400 });
  }

  const [room] = await getDb()
    .select({
      id: rooms.id,
      hostId: rooms.hostId,
      isActive: rooms.isActive,
      embedUrl: rooms.hyperbeamEmbedUrl,
      adminToken: rooms.hyperbeamAdminToken,
    })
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
    const sessionUrl = new URL(room.embedUrl);
    if (
      sessionUrl.protocol !== "https:" ||
      !sessionUrl.hostname.endsWith(".hyperbeam.com")
    ) {
      throw new Error("Stored Hyperbeam embed URL has an invalid origin.");
    }
    sessionUrl.search = "";
    sessionUrl.hash = "";
    const baseUrl = sessionUrl.toString().replace(/\/$/, "");
    const authorization = `Bearer ${room.adminToken}`;

    async function callHyperbeam(operation: string, args: unknown[]) {
      const response = await fetch(`${baseUrl}/${operation}`, {
        method: "POST",
        headers: {
          Authorization: authorization,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(args),
        cache: "no-store",
      });
      if (!response.ok) {
        const responseBody = await response.text();
        const details = responseBody
          .replace(/\s+/g, " ")
          .replace(/[A-Za-z0-9_-]{32,}/g, "[redacted]")
          .slice(0, 200);
        throw new Error(
          `Hyperbeam ${operation} failed with status ${response.status}.${details ? ` ${details}` : ""}`,
        );
      }
    }

    if (body.enabled) {
      await callHyperbeam("addRoles", [[body.userId], ["control"], false]);
      await callHyperbeam("setPermissions", [body.userId, { control_disabled: false }]);
    } else {
      await callHyperbeam("setPermissions", [body.userId, { control_disabled: true }]);
      await callHyperbeam("removeRoles", [[body.userId], ["control"], false]);
    }

    if (body.memberId) {
      await getPusher().trigger(`presence-room-${roomId}`, "room-control-updated", {
        memberId: body.memberId === "self" ? userId : body.memberId,
        enabled: body.enabled,
      });
    }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : "Unknown error";
    console.error("Could not update Hyperbeam browser control.", {
      errorType: error instanceof Error ? error.name : "UnknownError",
      message: errorMessage,
    });
    return NextResponse.json(
      {
        error: errorMessage.startsWith("Hyperbeam ") ||
            errorMessage.startsWith("Stored Hyperbeam ")
          ? errorMessage
          : "Could not update browser control. Please try again.",
      },
      { status: 502 },
    );
  }

  return NextResponse.json({ enabled: body.enabled });
}
