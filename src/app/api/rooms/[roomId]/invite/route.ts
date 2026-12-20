import { auth } from "@clerk/nextjs/server";
import { eq } from "drizzle-orm";
import { Resend } from "resend";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { rooms } from "@/db/schema";
import { isRecord, isValidRoomId } from "@/lib/validation";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ roomId: string }> },
) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Sign in as the room host to email an invitation." }, { status: 401 });
  }

  const { roomId } = await params;
  if (!isValidRoomId(roomId)) {
    return NextResponse.json({ error: "Room not found." }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }

  if (!isRecord(body) || typeof body.email !== "string") {
    return NextResponse.json({ error: "Enter the email address you want to invite." }, { status: 400 });
  }

  const email = body.email.trim();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  }

  const [room] = await getDb()
    .select({
      name: rooms.name,
      hostId: rooms.hostId,
      isActive: rooms.isActive,
      isPublic: rooms.isPublic,
    })
    .from(rooms)
    .where(eq(rooms.id, roomId))
    .limit(1);

  if (!room || !room.isActive) {
    return NextResponse.json({ error: "Room not found." }, { status: 404 });
  }
  if (room.hostId !== userId) {
    return NextResponse.json({ error: "Only the room host can email invitations." }, { status: 403 });
  }

  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL;
  const appUrl = process.env.APP_URL;
  if (!apiKey || !from || !appUrl) {
    return NextResponse.json({ error: "Room invitation email is not configured on this server." }, { status: 503 });
  }

  let inviteUrl: URL;
  try {
    const baseUrl = new URL(appUrl);
    if (baseUrl.protocol !== "https:" && baseUrl.hostname !== "localhost") {
      throw new Error("APP_URL must use HTTPS.");
    }
    inviteUrl = new URL(`/room/${encodeURIComponent(roomId)}`, baseUrl);
  } catch (error) {
    console.error("APP_URL is not a valid invitation URL.", error);
    return NextResponse.json({ error: "Room invitation email is not configured correctly." }, { status: 503 });
  }

  const safeRoomName = room.name.replace(/[\r\n]+/g, " ").trim();
  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to: [email],
    subject: `You're invited to ${safeRoomName || "a watch party"}`,
    text: [
      `You've been invited to join ${safeRoomName || "a watch party"} on WeRaveParty.`,
      "",
      room.isPublic
        ? "Open this link to join the room directly as a guest:"
        : "Open this link and enter the room password to join as a guest:",
      inviteUrl.toString(),
      "",
      ...(!room.isPublic ? ["This room is password-protected. Ask the host for the room password."] : []),
      "No account is required to join.",
    ].join("\n"),
  });

  if (error) {
    console.error("Could not send the room invitation email through Resend.", {
      name: error.name,
      statusCode: error.statusCode,
    });
    return NextResponse.json({ error: "Could not send the invitation email. Please try again." }, { status: 502 });
  }

  return NextResponse.json({ sent: true });
}
