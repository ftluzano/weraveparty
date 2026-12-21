import { createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { isSiteAdmin } from "@/lib/site-admin";

const ACCESS_COOKIE_PREFIX = "wrp_room_access_";
export const ROOM_ACCESS_MAX_AGE_SECONDS = 8 * 60 * 60;

type RoomAccessData = {
  id: string;
  isPublic: boolean;
  hostId: string;
};

function getSigningSecret(): string {
  const secret = process.env.ROOM_ACCESS_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("ROOM_ACCESS_SECRET must contain at least 32 characters.");
  }
  return secret;
}

function derivePasswordHash(password: string, salt: string, length: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, length, (error, derivedKey) => {
      if (error) {
        reject(error);
      } else {
        resolve(derivedKey);
      }
    });
  });
}

export async function hashRoomPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("base64url");
  const hash = await derivePasswordHash(password, salt, 64);
  return `${salt}.${hash.toString("base64url")}`;
}

export async function verifyRoomPassword(
  password: string,
  storedHash: string,
): Promise<boolean> {
  const [salt, encodedHash, extra] = storedHash.split(".");
  if (!salt || !encodedHash || extra !== undefined) return false;

  let expected: Buffer;
  try {
    expected = Buffer.from(encodedHash, "base64url");
  } catch {
    return false;
  }
  if (expected.length !== 64) return false;

  const actual = await derivePasswordHash(password, salt, expected.length);
  return timingSafeEqual(actual, expected);
}

export function getRoomAccessCookieName(roomId: string): string {
  return `${ACCESS_COOKIE_PREFIX}${roomId}`;
}

export function createRoomAccessCookieValue(roomId: string): string {
  const expiresAt = Math.floor(Date.now() / 1000) + ROOM_ACCESS_MAX_AGE_SECONDS;
  const signature = createHmac("sha256", getSigningSecret())
    .update(`${roomId}.${expiresAt}`)
    .digest("base64url");
  return `${expiresAt}.${signature}`;
}

export function hasRoomAccess(
  request: Request,
  room: RoomAccessData,
  userId: string | null,
): boolean {
  if (room.isPublic || userId === room.hostId || isSiteAdmin(userId)) return true;

  const cookieName = getRoomAccessCookieName(room.id);
  const cookieHeader = request.headers.get("cookie") ?? "";
  const cookieValue = cookieHeader
    .split(";")
    .map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith(`${cookieName}=`))
    ?.slice(cookieName.length + 1);
  if (!cookieValue) return false;

  const [expiresAtValue, signatureValue, extra] = cookieValue.split(".");
  if (!expiresAtValue || !signatureValue || extra !== undefined) return false;
  const expiresAt = Number(expiresAtValue);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= Math.floor(Date.now() / 1000)) {
    return false;
  }

  try {
    const expected = createHmac("sha256", getSigningSecret())
      .update(`${room.id}.${expiresAt}`)
      .digest();
    const actual = Buffer.from(signatureValue, "base64url");
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}
