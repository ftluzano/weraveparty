"use client";

import { useUser } from "@clerk/nextjs";
import {
  ArrowLeft,
  Check,
  Clock3,
  LoaderCircle,
  MessageCircle,
  Radio,
  Settings,
  Shield,
  Users,
  X,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { FormEvent, useEffect, useMemo, useState } from "react";
import { ChatPanel } from "@/components/chat-panel";
import { RoomPresence, type RoomMember } from "@/components/room-presence";
import { VirtualBrowser } from "@/components/virtual-browser";

type RoomDetails = {
  id: string;
  name: string;
  embedUrl: string;
  adminToken?: string;
};

async function readJsonResponse(response: Response): Promise<unknown> {
  const body = await response.text();
  if (!body) return null;
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return null;
  }
}

function formatElapsedTime(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((value) => String(value).padStart(2, "0")).join(":");
}

export function RoomClient({ roomId }: { roomId: string }) {
  const { isLoaded, user } = useUser();
  const [room, setRoom] = useState<RoomDetails | null>(null);
  const [displayName, setDisplayName] = useState("Guest");
  const [nicknameDraft, setNicknameDraft] = useState("");
  const [guestId, setGuestId] = useState("");
  const [browserUserId, setBrowserUserId] = useState("");
  const [members, setMembers] = useState<RoomMember[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isPeopleOpen, setIsPeopleOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [updatingMemberId, setUpdatingMemberId] = useState("");
  const [presenceError, setPresenceError] = useState("");
  const [controlError, setControlError] = useState("");
  const [error, setError] = useState("");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  useEffect(() => {
    if (!isLoaded) return;
    const suggestedName = user?.fullName || user?.username || `Guest-${roomId.slice(0, 4)}`;
    setDisplayName(suggestedName.slice(0, 40));
  }, [isLoaded, roomId, user?.fullName, user?.username]);

  useEffect(() => {
    setGuestId(crypto.randomUUID());
  }, [roomId]);

  useEffect(() => {
    let cancelled = false;

    async function loadRoom() {
      try {
        const response = await fetch(`/api/rooms/${encodeURIComponent(roomId)}`, { cache: "no-store" });
        const payload: unknown = await readJsonResponse(response);
        if (
          !response.ok ||
          !payload ||
          typeof payload !== "object" ||
          !("id" in payload) ||
          typeof payload.id !== "string" ||
          !("name" in payload) ||
          typeof payload.name !== "string" ||
          !("embedUrl" in payload) ||
          typeof payload.embedUrl !== "string"
        ) {
          const message =
            payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string"
              ? payload.error
              : "This room could not be found.";
          throw new Error(message);
        }

        const roomDetails: RoomDetails = {
          id: payload.id,
          name: payload.name,
          embedUrl: payload.embedUrl,
          ...( "adminToken" in payload && typeof payload.adminToken === "string"
            ? { adminToken: payload.adminToken }
            : {}),
        };
        if (!cancelled) setRoom(roomDetails);
      } catch (reason) {
        if (!cancelled) setError(reason instanceof Error ? reason.message : "This room could not be found.");
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }

    void loadRoom();
    return () => {
      cancelled = true;
    };
  }, [roomId]);

  useEffect(() => {
    if (!room) return;

    const joinedAt = Date.now();
    const updateElapsedTime = () => {
      setElapsedSeconds(Math.floor((Date.now() - joinedAt) / 1000));
    };
    updateElapsedTime();
    const timerId = window.setInterval(updateElapsedTime, 1000);
    return () => window.clearInterval(timerId);
  }, [room, roomId]);

  const isHost = Boolean(room?.adminToken);
  const currentMemberId = user?.id ?? (guestId ? `guest-${guestId}` : "");
  const currentMember = useMemo(
    () => members.find((member) => member.id === currentMemberId),
    [currentMemberId, members],
  );
  const sortedMembers = useMemo(
    () => [...members].sort((a, b) => Number(b.isHost) - Number(a.isHost)),
    [members],
  );

  function saveNickname(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextName = nicknameDraft.trim().replace(/\s+/g, " ");
    if (!nextName || nextName.length > 40) return;
    setDisplayName(nextName);
    setIsSettingsOpen(false);
  }

  async function updateMemberControl(member: RoomMember, enabled: boolean) {
    if (!room || !isHost || !member.browserUserId || member.isHost || updatingMemberId) return;

    setUpdatingMemberId(member.id);
    setControlError("");
    try {
      const response = await fetch(`/api/rooms/${encodeURIComponent(room.id)}/control`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: member.browserUserId,
          memberId: member.id,
          enabled,
        }),
      });
      const payload = await readJsonResponse(response);
      const message =
        payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string"
          ? payload.error
          : "Could not update browser control.";

      if (!response.ok) throw new Error(message);
      setMembers((current) =>
        current.map((item) =>
          item.id === member.id ? { ...item, canControl: enabled } : item,
        ),
      );
    } catch (reason) {
      setControlError(reason instanceof Error ? reason.message : "Could not update browser control.");
    } finally {
      setUpdatingMemberId("");
    }
  }

  if (isLoading) {
    return (
      <main className="grid min-h-screen place-items-center bg-ink text-zinc-400">
        <div className="flex items-center gap-3 text-sm">
          <LoaderCircle size={20} className="animate-spin text-accent" />
          Finding your room…
        </div>
      </main>
    );
  }

  if (!room) {
    return (
      <main className="grid min-h-screen place-items-center bg-ink px-5 text-center text-white">
        <div className="max-w-sm">
          <div className="mx-auto grid h-12 w-12 place-items-center rounded-xl bg-rose-400/10 text-rose-300">
            <Radio size={20} />
          </div>
          <h1 className="mt-4 text-xl font-semibold">Room unavailable</h1>
          <p role="alert" className="mt-2 text-sm leading-6 text-zinc-400">{error || "This room could not be found."}</p>
          <Link href="/" className="mt-6 inline-flex rounded-lg bg-white/10 px-4 py-2.5 text-sm font-medium hover:bg-white/15">
            Back to WeRaveParty
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="room-holiday-backdrop relative isolate flex min-h-screen flex-col overflow-hidden text-white">
      <div aria-hidden="true" className="winter-snow" />
      {browserUserId && guestId && (
        <RoomPresence
          roomId={room.id}
          guestId={guestId}
          name={displayName.trim() || "Guest"}
          browserUserId={browserUserId}
          onMembersChange={setMembers}
          onError={setPresenceError}
        />
      )}
      <header className="relative z-20 flex min-h-16 items-center justify-between gap-3 border-b border-white/[.07] bg-black/10 px-4 backdrop-blur-md sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <Link href="/" aria-label="Back to home" className="holiday-button-quiet grid h-9 w-9 shrink-0 place-items-center rounded-lg text-zinc-400">
            <ArrowLeft size={17} />
          </Link>
          <Image
            src="/werave-logo.png"
            alt="WeRaveParty"
            width={43}
            height={32}
            className="hidden h-8 w-auto object-contain sm:block"
          />
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold">{room.name}</h1>
            <p className="flex items-center gap-1.5 text-[11px] text-zinc-500">
              <span className="h-1.5 w-1.5 rounded-full bg-accent" />
              Live room
              <span
                title="Time since you joined this room"
                aria-label={`Time in room: ${formatElapsedTime(elapsedSeconds)}`}
                className="ml-1 inline-flex items-center gap-1 text-zinc-400"
              >
                <Clock3 size={11} />
                {formatElapsedTime(elapsedSeconds)}
              </span>
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setIsPeopleOpen((open) => !open);
              setIsSettingsOpen(false);
              setControlError("");
            }}
            aria-label={`View participants${members.length ? ` (${members.length})` : ""}`}
            aria-expanded={isPeopleOpen}
            className="holiday-button-quiet inline-flex h-9 items-center gap-2 rounded-lg px-3 text-xs font-medium"
          >
            <span className="relative grid h-5 w-5 place-items-center">
              <Users size={15} />
              {members.length > 0 && (
                <span aria-hidden="true" className="absolute -right-2 -top-2 grid h-4 min-w-4 place-items-center rounded-full border border-[#101512] bg-[#c96670] px-1 text-[9px] font-bold leading-none text-white shadow-sm">
                  {members.length > 99 ? "99+" : members.length}
                </span>
              )}
            </span>
            <span className="hidden sm:inline">People</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setNicknameDraft(displayName);
              setIsSettingsOpen(true);
              setIsPeopleOpen(false);
            }}
            aria-label="Room settings"
            className="holiday-button-quiet grid h-9 w-9 place-items-center rounded-lg text-zinc-300"
          >
            <Settings size={16} />
          </button>
        </div>

        {isPeopleOpen && (
          <section
            aria-label="Room participants"
            className="absolute right-4 top-[calc(100%+0.5rem)] z-40 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-white/10 bg-[#101512] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-white/[.07] px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold text-zinc-100">In this room</h2>
                <p className="mt-0.5 text-[11px] text-zinc-500">{members.length} participant{members.length === 1 ? "" : "s"}</p>
              </div>
              <button
                type="button"
                onClick={() => setIsPeopleOpen(false)}
                aria-label="Close participants"
                className="grid h-8 w-8 place-items-center rounded-lg text-zinc-400 hover:bg-white/5 hover:text-white"
              >
                <X size={15} />
              </button>
            </div>
            {presenceError && <p role="alert" className="px-4 pt-3 text-xs text-rose-300">{presenceError}</p>}
            {controlError && <p role="alert" className="px-4 pt-3 text-xs text-rose-300">{controlError}</p>}
            <ul className="max-h-72 overflow-y-auto p-2">
              {sortedMembers.map((member) => (
                <li key={member.id} className="flex items-center gap-3 rounded-lg px-2 py-2.5 hover:bg-white/[.03]">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-white/10 bg-white/[.06] text-xs font-semibold text-zinc-200">
                    {member.name.slice(0, 1).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-zinc-200">
                      {member.name}{member.id === currentMemberId ? <span className="ml-1.5 text-[10px] text-zinc-500">(you)</span> : null}
                    </p>
                    <p className="mt-0.5 flex items-center gap-1 text-[11px] text-zinc-500">
                      {member.isHost ? <><Shield size={11} className="text-amber-200" /> Host</> : member.canControl ? "Can control browser" : "Viewer"}
                    </p>
                  </div>
                  {isHost && !member.isHost && (
                    <button
                      type="button"
                      role="switch"
                      aria-checked={member.canControl}
                      aria-label={`${member.canControl ? "Revoke" : "Grant"} browser control for ${member.name}`}
                      disabled={updatingMemberId !== "" || member.browserUserId === ""}
                      onClick={() => void updateMemberControl(member, !member.canControl)}
                      className={`relative h-6 w-11 shrink-0 rounded-full border transition disabled:cursor-wait disabled:opacity-50 ${
                        member.canControl ? "border-emerald-200/50 bg-emerald-300/70" : "border-white/15 bg-white/10"
                      }`}
                    >
                      <span className={`absolute top-0.5 grid h-4 w-4 place-items-center rounded-full bg-white text-[#101512] shadow transition ${
                        member.canControl ? "left-[1.35rem]" : "left-0.5"
                      }`}>
                        {updatingMemberId === member.id ? <LoaderCircle size={11} className="animate-spin" /> : null}
                      </span>
                    </button>
                  )}
                  {!isHost && !member.isHost && (
                    <span className="text-[10px] text-zinc-500">{member.canControl ? "Control on" : "View only"}</span>
                  )}
                </li>
              ))}
              {members.length === 0 && (
                <li className="px-3 py-6 text-center text-xs text-zinc-500">
                  {presenceError || "Connecting to the participant list…"}
                </li>
              )}
            </ul>
            {isHost && <p className="border-t border-white/[.07] px-4 py-3 text-[11px] leading-5 text-zinc-500">Grant browser control to individual viewers. Host control always stays enabled.</p>}
          </section>
        )}
      </header>

      <div className="relative z-10 mx-auto grid w-full max-w-[1700px] flex-1 gap-3 p-3 sm:gap-4 sm:p-4 lg:grid-cols-[minmax(0,1fr)_360px] lg:p-5 xl:grid-cols-[minmax(0,1fr)_390px]">
        <VirtualBrowser room={room} onBrowserUserId={setBrowserUserId} />

        <aside className="room-chat-surface flex min-h-[480px] flex-col overflow-hidden rounded-2xl border border-emerald-100/15 shadow-[0_24px_70px_rgba(0,0,0,.3)] lg:min-h-0 lg:max-h-[calc(100vh-7.5rem)]">
          <div className="relative z-10 flex min-h-14 items-center justify-between border-b border-white/[.08] px-4">
            <div className="flex items-center gap-2 text-xs font-medium text-zinc-200">
              <MessageCircle size={15} className="text-accent" />
              Live Chat
            </div>
            <div className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[.12em] text-emerald-100/70">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-300" />
              Live
            </div>
          </div>
          <div className="min-h-0 flex-1">
            <ChatPanel roomId={room.id} username={displayName.trim() || "Guest"} guestId={guestId} />
          </div>
        </aside>
      </div>

      {isSettingsOpen && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setIsSettingsOpen(false)}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="room-settings-title"
            onClick={(event) => event.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-white/10 bg-[#101512] p-5 shadow-2xl sm:p-6"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="room-settings-title" className="text-lg font-semibold text-white">Room settings</h2>
                <p className="mt-1 text-xs text-zinc-500">Choose how you appear to everyone in this room.</p>
              </div>
              <button
                type="button"
                onClick={() => setIsSettingsOpen(false)}
                aria-label="Close room settings"
                className="grid h-8 w-8 place-items-center rounded-lg text-zinc-400 hover:bg-white/5 hover:text-white"
              >
                <X size={16} />
              </button>
            </div>
            <form onSubmit={saveNickname} className="mt-5">
              <label htmlFor="room-nickname" className="mb-2 block text-xs font-medium text-zinc-300">Nickname</label>
              <input
                id="room-nickname"
                value={nicknameDraft}
                onChange={(event) => setNicknameDraft(event.target.value.slice(0, 40))}
                maxLength={40}
                required
                autoComplete="nickname"
                className="holiday-input w-full rounded-lg px-3 py-2.5 text-sm text-white outline-none"
              />
              <p className="mt-1.5 text-[11px] text-zinc-500">This name is used for chat and the participant list in this room.</p>

              <div className="mt-5 rounded-xl border border-white/[.07] bg-black/10 p-4">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-medium text-zinc-300">Your room role</span>
                  <span className={`rounded-full px-2.5 py-1 text-[10px] font-semibold ${
                    isHost ? "bg-amber-100/10 text-amber-100" : "bg-white/[.06] text-zinc-300"
                  }`}>
                    {isHost ? "Host" : "Viewer"}
                  </span>
                </div>
                <div className="mt-3 flex items-start gap-2.5">
                  {isHost ? <Shield size={15} className="mt-0.5 shrink-0 text-amber-200" /> : <Check size={15} className="mt-0.5 shrink-0 text-emerald-200" />}
                  <p className="text-xs leading-5 text-zinc-400">
                    {isHost
                      ? "Host browser control is always enabled. Manage viewer access from the People list."
                      : currentMember?.canControl
                        ? "The host has granted you browser control."
                        : "You can watch and chat. The host can grant you browser control from the People list."}
                  </p>
                </div>
              </div>

              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsSettingsOpen(false)}
                  className="holiday-button-quiet rounded-lg px-4 py-2 text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!nicknameDraft.trim()}
                  className="holiday-button-primary inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Check size={14} />
                  Save nickname
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </main>
  );
}
