import { createHash, randomBytes } from "node:crypto";

const GUEST_COOKIE_PREFIX = "wrp_guest_";
const GUEST_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

export function getGuestCookieName(roomId: string): string {
  return `${GUEST_COOKIE_PREFIX}${roomId}`;
}

export function createGuestSecret(): string {
  return randomBytes(32).toString("base64url");
}

export function getGuestMemberId(roomId: string, secret: string): string {
  const digest = createHash("sha256")
    .update(`${roomId}.${secret}`)
    .digest("base64url");
  return `guest-${digest}`;
}

export function getGuestMemberIdFromRequest(request: Request, roomId: string): string | null {
  const cookieName = getGuestCookieName(roomId);
  const cookieValue = (request.headers.get("cookie") ?? "")
    .split(";")
    .map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith(`${cookieName}=`))
    ?.slice(cookieName.length + 1);
  if (!cookieValue || !/^[A-Za-z0-9_-]{43}$/.test(cookieValue)) return null;
  return getGuestMemberId(roomId, cookieValue);
}

export const GUEST_COOKIE_MAX_AGE = GUEST_COOKIE_MAX_AGE_SECONDS;
