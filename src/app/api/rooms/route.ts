import { auth } from "@clerk/nextjs/server";
import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { rooms } from "@/db/schema";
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

  for (let depth = 0; depth < 5 && isRecord(current); depth += 1) {
    if (!code && typeof current.code === "string") code = current.code;
    if (
      typeof current.message === "string" &&
      /no such table:\s*rooms/i.test(current.message)
    ) {
      missingRoomsTable = true;
    }
    current = current.cause;
  }

  return { code: code ?? "UNKNOWN", missingRoomsTable };
}

export async function POST(request: Request) {
  const { userId } = await auth();

  if (!userId) {
    return NextResponse.json({ error: "Sign in to create a room." }, { status: 401 });
  }

  const apiKey = process.env.HYPERBEAM_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: "Hyperbeam is not configured on this server." }, { status: 503 });
  }

  let roomName: string;
  try {
    const body: unknown = await request.json();
    if (!isRecord(body) || typeof body.name !== "string") {
      return NextResponse.json({ error: "A room name is required." }, { status: 400 });
    }

    roomName = body.name.trim().replace(/\s+/g, " ");
    if (!roomName) {
      return NextResponse.json({ error: "A room name is required." }, { status: 400 });
    }
    if (roomName.length > 48) {
      return NextResponse.json({ error: "Room names must be 48 characters or fewer." }, { status: 400 });
    }
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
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
        ublock: true,
        offline_timeout: 300,
        control_disable_default: true,
      }),
      cache: "no-store",
    });
  } catch (error) {
    console.error("Could not reach Hyperbeam while creating a room.", error);
    return NextResponse.json({ error: "Could not start the virtual browser. Please try again." }, { status: 502 });
  }

  if (!hyperbeamResponse.ok) {
    console.error("Hyperbeam rejected room creation.", { status: hyperbeamResponse.status });
    return NextResponse.json({ error: "Could not start the virtual browser. Please try again." }, { status: 502 });
  }

  let session: HyperbeamSession;
  try {
    const payload: unknown = await hyperbeamResponse.json();
    if (!isHyperbeamSession(payload)) {
      console.error("Hyperbeam returned an invalid session response.");
      return NextResponse.json({ error: "The virtual browser returned an invalid response." }, { status: 502 });
    }
    session = payload;
  } catch (error) {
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
      isActive: true,
    });
  } catch (error) {
    const databaseError = getDatabaseErrorInfo(error);
    console.error("Could not save the new room to Turso.", {
      code: databaseError.code,
      missingRoomsTable: databaseError.missingRoomsTable,
    });
    try {
      const cleanup = await fetch(
        `https://engine.hyperbeam.com/v0/vm/${encodeURIComponent(session.session_id)}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${apiKey}` },
          cache: "no-store",
        },
      );
      if (!cleanup.ok) {
        console.error("Could not clean up the unpersisted Hyperbeam session.", {
          status: cleanup.status,
          sessionId: session.session_id,
        });
      }
    } catch (cleanupError) {
      console.error("Could not clean up the unpersisted Hyperbeam session.", {
        errorType: cleanupError instanceof Error ? cleanupError.name : "UnknownError",
      });
    }
    if (databaseError.missingRoomsTable) {
      return NextResponse.json(
        {
          error: "The production database is missing its rooms table. Apply the Turso schema with npm run db:push, then try again.",
        },
        { status: 503 },
      );
    }
    return NextResponse.json({ error: "Could not save the room. Please try again." }, { status: 500 });
  }

  return NextResponse.json({ roomId }, { status: 201 });
}
