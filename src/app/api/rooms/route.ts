import { auth } from "@clerk/nextjs/server";
import { eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { rooms } from "@/db/schema";
import { enforceApiRateLimits, getClientIp } from "@/lib/rate-limit";
import { hashRoomPassword } from "@/lib/room-access";
import {
  attachRoomCapacityReservation,
  releaseRoomCapacityReservation,
  reserveRoomCapacity,
} from "@/lib/room-capacity";
import {
  getConfiguredHyperbeamKeySlots,
  getHyperbeamApiKey,
  getHyperbeamRoomCapacity,
  getHyperbeamKeySlotForCapacitySlot,
} from "@/lib/hyperbeam-accounts";
import { isRecord } from "@/lib/validation";

type HyperbeamSession = {
  session_id: string;
  embed_url: string;
  admin_token: string;
};

function isHyperbeamSession(value: unknown): value is HyperbeamSession {
  if (
    !isRecord(value) ||
    typeof value.session_id !== "string" ||
    !value.session_id ||
    typeof value.embed_url !== "string" ||
    typeof value.admin_token !== "string" ||
    !value.admin_token
  ) {
    return false;
  }

  try {
    const embedUrl = new URL(value.embed_url);
    return embedUrl.protocol === "https:" && embedUrl.hostname.endsWith(".hyperbeam.com");
  } catch {
    return false;
  }
}

function getDatabaseErrorInfo(error: unknown) {
  let current = error;
  let code: string | undefined;
  let missingRoomsTable = false;
  let schemaError = false;
  const messages: string[] = [];

  for (let depth = 0; depth < 5 && isRecord(current); depth += 1) {
    if (!code && typeof current.code === "string") code = current.code;
    if (
      typeof current.message === "string" &&
      /no such table:\s*rooms/i.test(current.message)
    ) {
      missingRoomsTable = true;
    }
    if (typeof current.message === "string") {
      messages.push(current.message.slice(0, 300));
      if (/no such (table|column)/i.test(current.message)) {
        schemaError = true;
      }
    }
    current = current.cause;
  }

  return { code: code ?? "UNKNOWN", missingRoomsTable, schemaError, messages };
}

async function releaseReservation(reservationId: string) {
  try {
    await releaseRoomCapacityReservation(reservationId);
  } catch (error) {
    console.error("Could not release a room-capacity reservation.", {
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
  }
}

async function deleteHyperbeamSession(apiKey: string, sessionId: string) {
  try {
    const cleanup = await fetch(
      `https://engine.hyperbeam.com/v0/vm/${encodeURIComponent(sessionId)}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${apiKey}` },
        cache: "no-store",
      },
    );
    if (!cleanup.ok) {
      console.error("Could not clean up an unpersisted Hyperbeam session.", {
        status: cleanup.status,
        sessionId,
      });
    }
  } catch (error) {
    console.error("Could not clean up an unpersisted Hyperbeam session.", {
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
  }
}

export async function POST(request: Request) {
  const { userId } = await auth();

  if (!userId) {
    return NextResponse.json({ error: "Sign in to create a room." }, { status: 401 });
  }

  const rateLimitResponse = await enforceApiRateLimits(request, [
    { action: "room-create-user", identity: userId, limit: 3, windowMs: 60 * 60 * 1000 },
    { action: "room-create-ip", identity: getClientIp(request), limit: 10, windowMs: 60 * 60 * 1000 },
  ]);
  if (rateLimitResponse) return rateLimitResponse;

  const configuredKeySlots = getConfiguredHyperbeamKeySlots();
  if (!configuredKeySlots.length) {
    return NextResponse.json({ error: "No Hyperbeam API keys are configured on this server." }, { status: 503 });
  }

  let isPublic = true;
  let passwordHash: string | null = null;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  if (!isRecord(body) || typeof body.name !== "string") {
    return NextResponse.json({ error: "A room name is required." }, { status: 400 });
  }

  const roomName = body.name.trim().replace(/\s+/g, " ");
  if (!roomName) {
    return NextResponse.json({ error: "A room name is required." }, { status: 400 });
  }
  if (roomName.length > 48) {
    return NextResponse.json({ error: "Room names must be 48 characters or fewer." }, { status: 400 });
  }
  const region = body.region === "NA" || body.region === "EU" || body.region === "AS"
    ? body.region
    : undefined;

  if (body.visibility !== undefined) {
    if (body.visibility !== "public" && body.visibility !== "private") {
      return NextResponse.json({ error: "Choose whether the room is public or private." }, { status: 400 });
    }
    isPublic = body.visibility === "public";
  }

  if (!isPublic) {
    if (
      typeof body.password !== "string" ||
      body.password.length < 8 ||
      body.password.length > 128
    ) {
      return NextResponse.json(
        { error: "Private room passwords must be between 8 and 128 characters." },
        { status: 400 },
      );
    }
    try {
      passwordHash = await hashRoomPassword(body.password);
    } catch (error) {
      console.error("Could not hash the private room password.", {
        errorType: error instanceof Error ? error.name : "UnknownError",
      });
      return NextResponse.json({ error: "Could not secure the room password. Please try again." }, { status: 500 });
    }
  }

  let reservation: Awaited<ReturnType<typeof reserveRoomCapacity>>;
  try {
    reservation = await reserveRoomCapacity();
  } catch (error) {
    const databaseError = getDatabaseErrorInfo(error);
    console.error("Could not reserve room capacity.", {
      errorType: error instanceof Error ? error.name : "UnknownError",
      code: databaseError.code,
      schemaError: databaseError.schemaError,
    });
    if (databaseError.schemaError) {
      return NextResponse.json(
        { error: "The Turso database schema is outdated. Apply the latest schema with npm run db:push." },
        { status: 503 },
      );
    }
    return NextResponse.json({ error: "Could not check room capacity. Please try again." }, { status: 503 });
  }
  if (!reservation) {
    const roomCapacity = getHyperbeamRoomCapacity();
    return NextResponse.json(
      {
        error: `All ${roomCapacity} Hyperbeam room slots are in use. Try again when a room closes.`,
        code: "ROOM_CAPACITY_REACHED",
        roomCapacity,
      },
      { status: 409 },
    );
  }

  const hyperbeamKeySlot = getHyperbeamKeySlotForCapacitySlot(reservation.slot);
  const apiKey = getHyperbeamApiKey(hyperbeamKeySlot);
  if (!apiKey) {
    await releaseReservation(reservation.reservationId);
    console.error("A reserved room slot has no configured Hyperbeam API key.", {
      slot: reservation.slot,
      hyperbeamKeySlot,
    });
    return NextResponse.json({ error: "Hyperbeam is not configured for this room slot." }, { status: 503 });
  }

  let hyperbeamResponse: Response;
  try {
    hyperbeamResponse = await fetch("https://engine.hyperbeam.com/v0/vm", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        start_url: "https://www.google.com",
        ...(region ? { region } : {}),
        ublock: true,
        offline_timeout: 300,
        default_roles: ["chrome_apis", "resize"],
      }),
      cache: "no-store",
    });
  } catch (error) {
    await releaseReservation(reservation.reservationId);
    console.error("Could not reach Hyperbeam while creating a room.", error);
    return NextResponse.json({ error: "Could not start the virtual browser. Please try again." }, { status: 502 });
  }

  if (!hyperbeamResponse.ok) {
    await releaseReservation(reservation.reservationId);
    console.error("Hyperbeam rejected room creation.", { status: hyperbeamResponse.status });
    return NextResponse.json({ error: "Could not start the virtual browser. Please try again." }, { status: 502 });
  }

  let session: HyperbeamSession;
  try {
    const payload: unknown = await hyperbeamResponse.json();
    if (!isHyperbeamSession(payload)) {
      await releaseReservation(reservation.reservationId);
      console.error("Hyperbeam returned an invalid session response.");
      return NextResponse.json({ error: "The virtual browser returned an invalid response." }, { status: 502 });
    }
    session = payload;
  } catch (error) {
    await releaseReservation(reservation.reservationId);
    console.error("Could not read the Hyperbeam session response.", error);
    return NextResponse.json({ error: "The virtual browser returned an invalid response." }, { status: 502 });
  }

  const roomId = randomBytes(8).toString("base64url");
  try {
    await getDb().insert(rooms).values({
      id: roomId,
      name: roomName,
      hostId: userId,
      hyperbeamSessionId: session.session_id,
      hyperbeamEmbedUrl: session.embed_url,
      hyperbeamAdminToken: session.admin_token,
      hyperbeamKeySlot,
      isActive: true,
      isPublic,
      passwordHash,
    });
  } catch (error) {
    await releaseReservation(reservation.reservationId);
    const databaseError = getDatabaseErrorInfo(error);
    console.error("Could not save the new room to Turso.", {
      code: databaseError.code,
      missingRoomsTable: databaseError.missingRoomsTable,
      messages: databaseError.messages,
    });
    await deleteHyperbeamSession(apiKey, session.session_id);
    if (databaseError.missingRoomsTable) {
      return NextResponse.json(
        {
          error: "The production database is missing its rooms table. Apply the Turso schema with npm run db:push, then try again.",
        },
        { status: 503 },
      );
    }
    if (databaseError.schemaError) {
      return NextResponse.json(
        { error: "The Turso database schema is outdated. Apply the latest schema with npm run db:push, then try again." },
        { status: 503 },
      );
    }
    return NextResponse.json(
      {
        error: `Could not save the room (database error: ${databaseError.code}).`,
      },
      { status: 500 },
    );
  }

  let reservationAttached = false;
  try {
    reservationAttached = await attachRoomCapacityReservation(
      reservation.slot,
      reservation.reservationId,
      roomId,
    );
  } catch (error) {
    console.error("Could not attach the room to its reserved capacity slot.", {
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
  }
  if (!reservationAttached) {
    try {
      await getDb().delete(rooms).where(eq(rooms.id, roomId));
    } catch (error) {
      console.error("Could not remove a room whose capacity reservation expired.", {
        errorType: error instanceof Error ? error.name : "UnknownError",
      });
    }
    await releaseReservation(reservation.reservationId);
    await deleteHyperbeamSession(apiKey, session.session_id);
    return NextResponse.json(
      { error: "Room creation took too long to reserve a Hyperbeam slot. Please try again." },
      { status: 503 },
    );
  }

  return NextResponse.json({ roomId }, { status: 201 });
}
