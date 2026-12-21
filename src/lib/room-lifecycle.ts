import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { roomCapacitySlots, rooms } from "@/db/schema";
import { getHyperbeamApiKey } from "@/lib/hyperbeam-accounts";
import { getPusher } from "@/lib/pusher";
import { isRecord } from "@/lib/validation";

const EMPTY_ROOM_GRACE_PERIOD_MS = 60 * 1000;

export async function getOccupiedRoomChannels(): Promise<Set<string>> {
  const response = await getPusher().get({
    path: "/channels",
    params: { filter_by_prefix: "presence-room-", info: "user_count" },
  });
  if (!response.ok) {
    throw new Error(`Pusher channel lookup failed with status ${response.status}.`);
  }

  const payload: unknown = await response.json();
  if (!isRecord(payload) || !isRecord(payload.channels)) {
    throw new Error("Pusher returned an invalid room channel list.");
  }
  const occupied = new Set<string>();
  for (const [channelName, channel] of Object.entries(payload.channels)) {
    if (!isRecord(channel) || typeof channel.user_count !== "number") {
      throw new Error("Pusher returned invalid room channel details.");
    }
    if (channel.user_count > 0) occupied.add(channelName);
  }
  return occupied;
}

export async function removeRoomIfUnoccupied(roomId: string, immediate = false): Promise<boolean> {
  const db = getDb();
  const [room] = await db
    .select({
      id: rooms.id,
      hyperbeamSessionId: rooms.hyperbeamSessionId,
      hyperbeamKeySlot: rooms.hyperbeamKeySlot,
      createdAt: rooms.createdAt,
    })
    .from(rooms)
    .where(and(eq(rooms.id, roomId), eq(rooms.isActive, true)))
    .limit(1);
  if (!room) return false;
  const apiKey = getHyperbeamApiKey(room.hyperbeamKeySlot);
  if (!apiKey) {
    console.error("Could not delete an empty room because its Hyperbeam API key is not configured.", {
      roomId: room.id,
      hyperbeamKeySlot: room.hyperbeamKeySlot,
    });
    return false;
  }
  if (!immediate && Date.now() - room.createdAt.getTime() < EMPTY_ROOM_GRACE_PERIOD_MS) return false;

  const initiallyOccupied = await getOccupiedRoomChannels();
  if (initiallyOccupied.has(`presence-room-${room.id}`)) return false;

  const [deactivated] = await db
    .update(rooms)
    .set({ isActive: false })
    .where(and(eq(rooms.id, room.id), eq(rooms.isActive, true)))
    .returning({ id: rooms.id });
  if (!deactivated) return false;

  let occupiedAfterDeactivation: Set<string>;
  try {
    occupiedAfterDeactivation = await getOccupiedRoomChannels();
  } catch (error) {
    try {
      await db.update(rooms).set({ isActive: true }).where(eq(rooms.id, room.id));
    } catch (restoreError) {
      console.error("Could not restore a room after presence verification failed.", {
        roomId: room.id,
        errorType: restoreError instanceof Error ? restoreError.name : "UnknownError",
      });
    }
    throw error;
  }

  if (occupiedAfterDeactivation.has(`presence-room-${room.id}`)) {
    await db.update(rooms).set({ isActive: true }).where(eq(rooms.id, room.id));
    return false;
  }

  try {
    const response = await fetch(
      `https://engine.hyperbeam.com/v0/vm/${encodeURIComponent(room.hyperbeamSessionId)}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${apiKey}` },
        cache: "no-store",
      },
    );
    if (!response.ok) {
      console.error("Hyperbeam did not delete an empty room session.", {
        roomId: room.id,
        status: response.status,
      });
    }
  } catch (error) {
    console.error("Could not reach Hyperbeam while deleting an empty room.", {
      roomId: room.id,
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
  }

  await db.delete(roomCapacitySlots).where(eq(roomCapacitySlots.roomId, room.id));
  await db.delete(rooms).where(eq(rooms.id, room.id));
  return true;
}

export async function cleanupUnoccupiedRooms() {
  const db = getDb();
  const activeRooms = await db
    .select({
      id: rooms.id,
      hyperbeamSessionId: rooms.hyperbeamSessionId,
      createdAt: rooms.createdAt,
    })
    .from(rooms)
    .where(eq(rooms.isActive, true));

  for (const room of activeRooms) {
    await removeRoomIfUnoccupied(room.id);
  }

  const remainingRooms = await db
    .select({ id: rooms.id })
    .from(rooms)
    .where(eq(rooms.isActive, true));
  const remainingRoomIds = new Set(remainingRooms.map((room) => room.id));
  const slots = await db
    .select({ slot: roomCapacitySlots.slot, roomId: roomCapacitySlots.roomId })
    .from(roomCapacitySlots);

  for (const slot of slots) {
    if (slot.roomId && !remainingRoomIds.has(slot.roomId)) {
      await db.delete(roomCapacitySlots).where(eq(roomCapacitySlots.slot, slot.slot));
    }
  }
}
