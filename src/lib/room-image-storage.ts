import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { messages, rooms } from "@/db/schema";

export const MAX_ROOM_IMAGE_BYTES = 50 * 1024 * 1024;

const existingMessageImageBytes = sql<number>`(
  SELECT COALESCE(SUM(
    length(${messages.imageData}) * 3 / 4
    - CASE
      WHEN substr(${messages.imageData}, -2) = '==' THEN 2
      WHEN substr(${messages.imageData}, -1) = '=' THEN 1
      ELSE 0
    END
  ), 0)
  FROM ${messages}
  WHERE ${messages.roomId} = ${rooms.id}
)`;

const existingCoverImageBytes = sql<number>`
  CASE
    WHEN ${rooms.coverImageData} IS NULL THEN 0
    ELSE length(${rooms.coverImageData}) * 3 / 4
      - CASE
        WHEN substr(${rooms.coverImageData}, -2) = '==' THEN 2
        WHEN substr(${rooms.coverImageData}, -1) = '=' THEN 1
        ELSE 0
      END
  END
`;

const currentRoomImageBytes = sql<number>`
  COALESCE(
    ${rooms.imageBytesUsed},
    ${existingMessageImageBytes} + ${existingCoverImageBytes}
  )
`;

export async function reserveRoomImageBytes(roomId: string, bytes: number): Promise<boolean> {
  if (!Number.isSafeInteger(bytes) || bytes <= 0) {
    throw new RangeError("Room image reservations must be a positive byte count.");
  }
  const nextTotal = sql`${currentRoomImageBytes} + ${bytes}`;
  const [room] = await getDb()
    .update(rooms)
    .set({ imageBytesUsed: nextTotal })
    .where(and(eq(rooms.id, roomId), sql`${nextTotal} <= ${MAX_ROOM_IMAGE_BYTES}`))
    .returning({ id: rooms.id });
  return Boolean(room);
}

export async function releaseRoomImageBytes(roomId: string, bytes: number): Promise<void> {
  await getDb()
    .update(rooms)
    .set({ imageBytesUsed: sql`${rooms.imageBytesUsed} - ${bytes}` })
    .where(and(eq(rooms.id, roomId), sql`${rooms.imageBytesUsed} IS NOT NULL`));
}
