"use client";

import { useAuth } from "@clerk/nextjs";
import { ArrowRight, Clock3, Globe2, LoaderCircle, LockKeyhole, RefreshCw, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { FormEvent, useCallback, useEffect, useState } from "react";

type ListedRoom = {
  id: string;
  name: string;
  createdAt: string;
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
    return [{ id: room.id, name: room.name, createdAt: room.createdAt }];
  });
}

export function RoomDirectory({ onCapacityChange }: { onCapacityChange?: (full: boolean) => void }) {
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
      if (typeof payload.roomCapacityReached === "boolean") {
        onCapacityChange?.(payload.roomCapacityReached);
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
        <div className="flex items-center justify-center gap-2 py-5 text-xs text-zinc-500">
          <LoaderCircle size={14} className="animate-spin" />
          Finding rooms…
        </div>
      );
    }
    if (rooms.length === 0) {
      return (
        <p className="rounded-lg border border-dashed border-white/[.08] px-3 py-4 text-center text-xs text-zinc-500">
          No {isPrivate ? "private" : "public"} rooms yet. Create one to get started.
        </p>
      );
    }

    return (
      <ul className="max-h-44 space-y-2 overflow-y-auto pr-1">
        {rooms.map((room) => (
          <li key={room.id} className="flex items-center gap-3 rounded-xl border border-white/[.07] bg-black/15 px-3 py-2.5 transition hover:border-amber-100/20 hover:bg-white/[.025]">
            <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${
              isPrivate ? "bg-amber-100/[.07] text-amber-100" : "bg-emerald-100/[.07] text-emerald-200"
            }`}>
              {isPrivate ? <LockKeyhole size={15} /> : <Globe2 size={15} />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-zinc-200">{room.name}</p>
              <p className="mt-0.5 flex items-center gap-1 text-[10px] text-zinc-500">
                <Clock3 size={10} />
                {new Date(room.createdAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}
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
              className="holiday-button-quiet inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-2 text-[11px] font-semibold"
            >
              {isPrivate ? "Unlock" : "Join"}
              <ArrowRight size={12} />
            </button>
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

          {loadError && <p role="alert" className="text-xs text-rose-300">{loadError}</p>}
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
