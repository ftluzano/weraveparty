import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import {
  createGuestSecret,
  getGuestCookieName,
  getGuestMemberId,
  getGuestMemberIdFromRequest,
  GUEST_COOKIE_MAX_AGE,
} from "@/lib/guest-identity";
import { isValidRoomId } from "@/lib/validation";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ roomId: string }> },
) {
  const { roomId } = await params;
  if (!isValidRoomId(roomId)) {
    return NextResponse.json({ error: "Room not found." }, { status: 404 });
  }

  const { userId } = await auth();
  if (userId) {
    return NextResponse.json(
      { memberId: userId },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const existingMemberId = getGuestMemberIdFromRequest(request, roomId);
  if (existingMemberId) {
    return NextResponse.json({ memberId: existingMemberId }, {
      headers: { "Cache-Control": "no-store" },
    });
  }

  const secret = createGuestSecret();
  const response = NextResponse.json(
    { memberId: getGuestMemberId(roomId, secret) },
    { headers: { "Cache-Control": "no-store" } },
  );
  response.cookies.set({
    name: getGuestCookieName(roomId),
    value: secret,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api",
    maxAge: GUEST_COOKIE_MAX_AGE,
  });
  return response;
}
