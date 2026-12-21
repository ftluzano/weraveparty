"use client";

import { useAuth } from "@clerk/nextjs";
import { ArrowRight, Clock3, Film, Globe2, LoaderCircle, LockKeyhole, RefreshCw, X } from "lucide-react";
import Pusher, { type PresenceChannel } from "pusher-js";
import { useRouter } from "next/navigation";
import { FormEvent, useCallback, useEffect, useState } from "react";

type ListedRoom = {
  id: string;
  name: string;
  createdAt: string;
  canViewParticipants: boolean;
  nowWatching: string | null;
};

type RoomParticipant = {
  id: string;
  name: string;
  avatarUrl: string | null;
  isHost: boolean;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readJsonResponse(response: Response): Promise<unknown> {
  const body = await response.text();
  if (!body) return null;
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return null;
  }
}

function readRooms(value: unknown): ListedRoom[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((room) => {
    if (
      !isRecord(room) ||
      typeof room.id !== "string" ||
      typeof room.name !== "string" ||
      typeof room.createdAt !== "string"
    ) {
      return [];
    }
    return [{
      id: room.id,
      name: room.name,
      createdAt: room.createdAt,
      canViewParticipants: room.canViewParticipants === true,
      nowWatching: typeof room.nowWatching === "string" ? room.nowWatching : null,
    }];
  });
}

function RoomParticipantBubbles({
  roomId,
  pusher,
}: {
  roomId: string;
  pusher: Pusher | null;
}) {
  const [participants, setParticipants] = useState<RoomParticipant[] | null>(null);
  const [presenceStatus, setPresenceStatus] = useState<"connecting" | "live" | "unavailable">("connecting");

  useEffect(() => {
    if (!pusher) {
      setPresenceStatus("unavailable");
      return;
    }

    setParticipants(null);
    setPresenceStatus("connecting");
    const channelName = `presence-room-${roomId}`;
    const channel = pusher.subscribe(channelName) as PresenceChannel;
    const unavailableTimer = window.setTimeout(() => setPresenceStatus("unavailable"), 10_000);
    const handleConnectionStateChange = (states: { current: string }) => {
      if (states.current === "failed" || states.current === "unavailable") {
        setPresenceStatus("unavailable");
      } else if (states.current === "connecting" || states.current === "connected") {
        setPresenceStatus("connecting");
      }
    };

    function syncParticipants() {
      const current: RoomParticipant[] = [];
      channel.members.each((candidate: unknown) => {
        if (
          typeof candidate !== "object" ||
          candidate === null ||
          !("id" in candidate) ||
          typeof candidate.id !== "string" ||
          !("info" in candidate) ||
          typeof candidate.info !== "object" ||
          candidate.info === null ||
          !("observer" in candidate.info) &&
            (!("name" in candidate.info) || typeof candidate.info.name !== "string")
        ) {
          return;
        }

        const info = candidate.info;
        if ("observer" in info && info.observer === true) return;
        current.push({
          id: candidate.id,
          name: "name" in info && typeof info.name === "string" ? info.name : "Guest",
          avatarUrl: "avatarUrl" in info && typeof info.avatarUrl === "string" ? info.avatarUrl : null,
          isHost: "isHost" in info && info.isHost === true,
        });
      });
      setParticipants(current);
      setPresenceStatus("live");
    }

    channel.bind("pusher:subscription_succeeded", () => {
      window.clearTimeout(unavailableTimer);
      syncParticipants();
    });
    channel.bind("pusher:member_added", syncParticipants);
    channel.bind("pusher:member_removed", syncParticipants);
    channel.bind("pusher:subscription_error", () => {
      window.clearTimeout(unavailableTimer);
      setPresenceStatus("unavailable");
    });
    pusher.connection.bind("state_change", handleConnectionStateChange);

    return () => {
      window.clearTimeout(unavailableTimer);
      channel.unbind_all();
      pusher.unsubscribe(channelName);
      pusher.connection.unbind("state_change", handleConnectionStateChange);
    };
  }, [pusher, roomId]);

  const visibleParticipants = participants?.slice(0, 3) ?? [];
  const remainingCount = Math.max(0, (participants?.length ?? 0) - visibleParticipants.length);

  return (
    <div className="mt-3 flex items-center justify-between gap-2">
      <div className="flex items-center">
        {presenceStatus === "live" && visibleParticipants.length > 0 && (
          <div className="flex items-center pl-0.5">
            {visibleParticipants.map((participant, index) => (
              <span
                key={participant.id}
                role="img"
                aria-label={`${participant.name}${participant.isHost ? ", host" : ""}`}
                title={`${participant.name}${participant.isHost ? " · Host" : ""}`}
                className={`grid h-6 w-6 place-items-center overflow-hidden rounded-full border-2 border-[#111713] bg-[#2b342e] text-[9px] font-semibold text-zinc-100 ${
                  index > 0 ? "-ml-2" : ""
                }`}
                style={participant.avatarUrl ? {
                  backgroundImage: `url("${participant.avatarUrl}")`,
                  backgroundPosition: "center",
                  backgroundSize: "cover",
                } : undefined}
              >
                {!participant.avatarUrl && participant.name.slice(0, 1).toUpperCase()}
              </span>
            ))}
            {remainingCount > 0 && (
              <span className="-ml-2 grid h-6 min-w-6 place-items-center rounded-full border-2 border-[#111713] bg-white/10 px-1 text-[9px] font-medium text-zinc-200">
                +{remainingCount}
              </span>
            )}
          </div>
        )}
        {presenceStatus === "connecting" ? (
          <span className="text-[11px] text-zinc-500">Checking live status…</span>
        ) : presenceStatus === "unavailable" ? (
          <span className="text-[11px] text-zinc-500">Live count unavailable</span>
        ) : (
          <span className="text-[11px] text-zinc-300">
            {participants?.length === 0 ? "Be the first inside" : `${participants?.length ?? 0} inside`}
          </span>
        )}
      </div>
      {presenceStatus === "live" && (
        <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-200/80">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-300" />
          Live
        </span>
      )}
    </div>
  );
}

export function RoomDirectory({
  onCapacityChange,
}: {
  onCapacityChange?: (full: boolean, roomCapacity: number) => void;
}) {
  const router = useRouter();
  const { userId } = useAuth();
  const [publicRooms, setPublicRooms] = useState<ListedRoom[]>([]);
  const [privateRooms, setPrivateRooms] = useState<ListedRoom[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [selectedRoom, setSelectedRoom] = useState<ListedRoom | null>(null);
  const [password, setPassword] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [observerId, setObserverId] = useState("");
  const [presenceClient, setPresenceClient] = useState<Pusher | null>(null);

  useEffect(() => {
    setObserverId(crypto.randomUUID());
  }, []);

  useEffect(() => {
    const key = process.env.NEXT_PUBLIC_PUSHER_KEY;
    const cluster = process.env.NEXT_PUBLIC_PUSHER_CLUSTER;
    if (!key || !cluster || !observerId) return;

    const pusher = new Pusher(key, {
      cluster,
      channelAuthorization: {
        endpoint: "/api/pusher/auth",
        transport: "ajax",
        paramsProvider: () => ({ guestId: observerId, observer: "true" }),
      },
    });
    setPresenceClient(pusher);
    return () => {
      pusher.disconnect();
    };
  }, [observerId]);

  const loadRooms = useCallback(async (refresh = false) => {
    if (refresh) setIsRefreshing(true);
    setLoadError("");
    try {
      const response = await fetch("/api/rooms/discover", { cache: "no-store" });
      const payload = await readJsonResponse(response);
      if (!response.ok || !isRecord(payload)) {
        const message = isRecord(payload) && typeof payload.error === "string"
          ? payload.error
          : "Could not load rooms.";
        throw new Error(message);
      }
      setPublicRooms(readRooms(payload.publicRooms));
      setPrivateRooms(readRooms(payload.privateRooms));
      if (
        typeof payload.roomCapacityReached === "boolean" &&
        typeof payload.roomCapacity === "number"
      ) {
        onCapacityChange?.(payload.roomCapacityReached, payload.roomCapacity);
      }
    } catch (reason) {
      setLoadError(reason instanceof Error ? reason.message : "Could not load rooms.");
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, [onCapacityChange]);

  useEffect(() => {
    if (userId) void loadRooms();
  }, [loadRooms, userId]);

  useEffect(() => {
    if (!userId) return;
    const timerId = window.setInterval(() => void loadRooms(true), 15_000);
    return () => window.clearInterval(timerId);
  }, [loadRooms, userId]);

  function joinPublicRoom(room: ListedRoom) {
    router.push(`/room/${encodeURIComponent(room.id)}`);
  }

  async function unlockPrivateRoom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedRoom || isUnlocking) return;

    setPasswordError("");
    setIsUnlocking(true);
    try {
      const response = await fetch(`/api/rooms/${encodeURIComponent(selectedRoom.id)}/unlock`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const payload = await readJsonResponse(response);
      if (!response.ok) {
        const message = isRecord(payload) && typeof payload.error === "string"
          ? payload.error
          : "Could not unlock this room.";
        throw new Error(message);
      }
      router.push(`/room/${encodeURIComponent(selectedRoom.id)}`);
    } catch (reason) {
      setPasswordError(reason instanceof Error ? reason.message : "Could not unlock this room.");
    } finally {
      setIsUnlocking(false);
    }
  }

  function closePasswordDialog() {
    setSelectedRoom(null);
    setPassword("");
    setPasswordError("");
  }

  function renderRoomList(rooms: ListedRoom[], isPrivate: boolean) {
    if (isLoading) {
      return (
        <div className="grid gap-3 sm:grid-cols-2" aria-label="Loading rooms">
          {[0, 1].map((item) => (
            <div key={item} className="overflow-hidden rounded-2xl border border-white/[.07] bg-white/[.02]">
              <div className="aspect-[1.8] animate-pulse bg-white/[.04]" />
              <div className="space-y-2 p-3">
                <div className="h-3 w-2/3 animate-pulse rounded bg-white/[.06]" />
                <div className="h-2.5 w-1/2 animate-pulse rounded bg-white/[.04]" />
              </div>
            </div>
          ))}
        </div>
      );
    }
    if (rooms.length === 0) {
      if (loadError) return null;
      return (
        <div className="rounded-2xl border border-dashed border-white/[.09] bg-white/[.015] px-4 py-7 text-center">
          <span className="mx-auto grid h-10 w-10 place-items-center rounded-xl border border-white/[.08] bg-white/[.03] text-zinc-400">
            {isPrivate ? <LockKeyhole size={17} /> : <Globe2 size={17} />}
          </span>
          <p className="mt-3 text-sm font-medium text-zinc-300">It’s quiet in here</p>
          <p className="mt-1 text-xs text-zinc-500">
            No {isPrivate ? "private" : "public"} rooms yet. Start a room and invite your friends.
          </p>
        </div>
      );
    }

    return (
      <ul className="grid gap-3 sm:grid-cols-2">
        {rooms.map((room) => (
          <li key={room.id} className="group overflow-hidden rounded-2xl border border-white/[.08] bg-black/20 transition duration-200 hover:-translate-y-0.5 hover:border-emerald-100/20 hover:bg-white/[.025]">
            <div className="relative aspect-[1.8] overflow-hidden bg-[#17201a]">
              <div className="absolute inset-0 overflow-hidden bg-[radial-gradient(ellipse_at_75%_5%,rgba(202,167,105,.24),transparent_38%),linear-gradient(135deg,#243129,#101612_65%)]">
                <div className="absolute -right-8 -top-14 h-44 w-44 rounded-full border border-white/[.06]" />
                <div className="absolute -right-1 -top-7 h-32 w-32 rounded-full border border-white/[.06]" />
                <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-black/20" />
                <div className="absolute inset-x-4 bottom-4">
                  <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[.18em] text-emerald-100/70">
                    <Film size={13} />
                    Now watching
                  </p>
                  <p className={`mt-1.5 max-h-[2.8rem] overflow-hidden text-base font-semibold leading-snug ${
                    room.nowWatching ? "text-white" : "text-zinc-400"
                  }`}>
                    {room.nowWatching ?? (isPrivate && !room.canViewParticipants
                      ? "Unlock to see what’s playing"
                      : "Nothing playing yet")}
                  </p>
                </div>
              </div>
              <span className={`absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-medium backdrop-blur-md ${
                isPrivate
                  ? "border-amber-100/20 bg-black/45 text-amber-100"
                  : "border-emerald-100/20 bg-black/45 text-emerald-100"
              }`}>
                {isPrivate ? <LockKeyhole size={11} /> : <Globe2 size={11} />}
                {isPrivate ? "Private" : "Public"}
              </span>
            </div>
            <div className="p-3.5">
              <div className="flex min-w-0 items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-zinc-100">{room.name}</p>
                  <p className="mt-1 flex items-center gap-1 text-[10px] text-zinc-500">
                    <Clock3 size={10} />
                    Created {new Date(room.createdAt).toLocaleDateString([], { month: "short", day: "numeric" })}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (isPrivate) {
                      setSelectedRoom(room);
                      setPassword("");
                      setPasswordError("");
                    } else {
                      joinPublicRoom(room);
                    }
                  }}
                  className="holiday-button-quiet inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-2 text-[11px] font-semibold"
                >
                  {isPrivate ? "Unlock" : "Join"}
                  <ArrowRight size={12} />
                </button>
              </div>
              {room.canViewParticipants ? (
                <RoomParticipantBubbles roomId={room.id} pusher={presenceClient} />
              ) : (
                <p className="mt-3 flex items-center gap-1.5 text-[11px] text-zinc-500">
                  <LockKeyhole size={11} />
                  Unlock to see who’s inside
                </p>
              )}
            </div>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <>
      <section aria-label="Browse rooms" className="room-directory animate-enter mx-auto flex min-h-[25rem] w-full max-w-lg flex-col overflow-hidden rounded-[1.75rem] border border-emerald-100/15 shadow-[0_24px_70px_rgba(0,0,0,.32)]">
        <header className="flex min-h-12 items-center justify-between border-b border-white/[.08] px-4">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-[#d66b66]" />
            <span className="h-2 w-2 rounded-full bg-[#d7b867]" />
            <span className="h-2 w-2 rounded-full bg-[#62a685]" />
          </div>
          <p className="text-[10px] font-medium uppercase tracking-[.2em] text-zinc-400">Room lobby</p>
          <button
            type="button"
            onClick={() => void loadRooms(true)}
            disabled={isRefreshing}
            aria-label="Refresh rooms"
            className="grid h-8 w-8 place-items-center rounded-lg text-zinc-400 transition hover:bg-white/[.06] hover:text-white disabled:opacity-50"
          >
            <RefreshCw size={14} className={isRefreshing ? "animate-spin" : ""} />
          </button>
        </header>

        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4 sm:p-5">
          <section aria-labelledby="public-rooms-title">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h2 id="public-rooms-title" className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                  <Globe2 size={15} className="text-emerald-200" />
                  Public Rooms
                </h2>
                <p className="mt-1 text-[11px] text-zinc-500">Open rooms anyone can join.</p>
              </div>
              <span className="rounded-full border border-emerald-200/10 bg-emerald-200/[.05] px-2 py-1 text-[10px] text-emerald-100/80">{publicRooms.length}</span>
            </div>
            {renderRoomList(publicRooms, false)}
          </section>

          <section aria-labelledby="private-rooms-title" className="border-t border-white/[.07] pt-4">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h2 id="private-rooms-title" className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                  <LockKeyhole size={15} className="text-amber-100" />
                  Private Rooms
                </h2>
                <p className="mt-1 text-[11px] text-zinc-500">Password required to enter.</p>
              </div>
              <span className="rounded-full border border-amber-100/10 bg-amber-100/[.05] px-2 py-1 text-[10px] text-amber-100/80">{privateRooms.length}</span>
            </div>
            {renderRoomList(privateRooms, true)}
          </section>

          {loadError && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200/10 bg-rose-200/[.025] px-3 py-2.5">
              <span className="text-xs text-rose-200/90">{loadError}</span>
              <button
                type="button"
                onClick={() => void loadRooms(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 transition hover:bg-white/[.06]"
              >
                <RefreshCw size={11} />
                Retry
              </button>
            </div>
          )}
        </div>
        <footer className="border-t border-white/[.08] px-4 py-3 text-center text-[10px] text-zinc-500">
          Private rooms stay locked until you enter their password.
        </footer>
      </section>

      {selectedRoom && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/75 p-4 backdrop-blur-sm" onClick={closePasswordDialog}>
          <form
            onSubmit={unlockPrivateRoom}
            onClick={(event) => event.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#101512] p-5 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="grid h-10 w-10 place-items-center rounded-xl border border-amber-100/15 bg-amber-100/[.07] text-amber-100">
                  <LockKeyhole size={17} />
                </span>
                <h2 className="mt-4 text-lg font-semibold text-white">{selectedRoom.name}</h2>
                <p className="mt-1 text-xs text-zinc-400">Enter this private room’s password to join.</p>
              </div>
              <button type="button" onClick={closePasswordDialog} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-lg text-zinc-400 hover:bg-white/[.06] hover:text-white">
                <X size={15} />
              </button>
            </div>
            <label htmlFor="private-room-directory-password" className="mb-2 mt-5 block text-xs font-medium text-zinc-300">Password</label>
            <input
              id="private-room-directory-password"
              type="password"
              required
              autoFocus
              autoComplete="current-password"
              maxLength={128}
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                setPasswordError("");
              }}
              className="holiday-input w-full rounded-lg px-3 py-2.5 text-sm text-white outline-none"
            />
            {passwordError && <p role="alert" className="mt-2 text-xs text-rose-300">{passwordError}</p>}
            <button type="submit" disabled={isUnlocking} className="holiday-button-primary mt-4 inline-flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold disabled:cursor-wait disabled:opacity-70">
              {isUnlocking && <LoaderCircle size={14} className="animate-spin" />}
              Unlock & join
            </button>
          </form>
        </div>
      )}
    </>
  );
}
