import { auth } from "@clerk/nextjs/server";
import { eq } from "drizzle-orm";
import { Resend } from "resend";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { rooms } from "@/db/schema";
import { enforceApiRateLimits } from "@/lib/rate-limit";
import { isRecord, isValidRoomId } from "@/lib/validation";

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character];
  });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ roomId: string }> },
) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "Sign in as the room host to email an invitation." }, { status: 401 });
  }

  const rateLimitResponse = await enforceApiRateLimits(request, [
    { action: "room-invite-user", identity: userId, limit: 5, windowMs: 60 * 60 * 1000 },
  ]);
  if (rateLimitResponse) return rateLimitResponse;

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
  const roomTitle = safeRoomName || "a watch party";
  const passwordNote = room.isPublic
    ? ""
    : "This room is password-protected. Ask the host for the room password.";
  const inviteUrlText = inviteUrl.toString();
  const escapedRoomTitle = escapeHtml(roomTitle);
  const escapedInviteUrl = escapeHtml(inviteUrlText);
  const text = [
    `You've been invited to join ${roomTitle} on WeRaveParty.`,
    "",
    room.isPublic
      ? "Open this link to join the room directly as a guest:"
      : "Open this link and enter the room password to join as a guest:",
    inviteUrlText,
    "",
    ...(!room.isPublic ? [passwordNote] : []),
    "No account is required to join.",
  ].join("\n");
  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;background:#f4f6f4;color:#17211b;font-family:Arial,Helvetica,sans-serif">
    <div style="max-width:560px;margin:32px auto;padding:32px 24px;background:#ffffff;border:1px solid #e3e9e4;border-radius:16px">
      <p style="margin:0 0 20px;color:#28734a;font-size:13px;font-weight:700;letter-spacing:1px">WERAVEPARTY</p>
      <h1 style="margin:0 0 12px;font-size:24px;line-height:1.3">You're invited to ${escapedRoomTitle}</h1>
      <p style="margin:0 0 24px;color:#47534b;line-height:1.6">Join the host for a watch party in a shared browser.</p>
      <p style="margin:0 0 24px">
        <a href="${escapedInviteUrl}" style="display:inline-block;padding:13px 20px;background:#198754;color:#ffffff;text-decoration:none;font-weight:700;border-radius:8px">Join the room</a>
      </p>
      ${passwordNote ? `<p style="margin:0 0 16px;color:#47534b;line-height:1.6">${escapeHtml(passwordNote)}</p>` : ""}
      <p style="margin:0 0 8px;color:#69736c;font-size:13px">No account is required to join.</p>
      <p style="margin:0;color:#69736c;font-size:12px;line-height:1.5">If the button doesn't work, copy and paste this link into your browser:<br><a href="${escapedInviteUrl}" style="color:#176b3e;word-break:break-all">${escapedInviteUrl}</a></p>
    </div>
  </body>
</html>`;
  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to: [email],
    subject: `Join ${roomTitle} on WeRaveParty`,
    text,
    html,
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
