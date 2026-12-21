"use client";

import { useUser } from "@clerk/nextjs";
import {
  ArrowLeft,
  Check,
  Clock3,
  Copy,
  Expand,
  LockKeyhole,
  LoaderCircle,
  Mail,
  MessageCircle,
  Minimize2,
  Radio,
  Settings,
  Shield,
  Users,
  UserRoundX,
  X,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChatPanel } from "@/components/chat-panel";
import { ProfileSettings } from "@/components/profile-settings";
import { RoomPresence, type RoomMember } from "@/components/room-presence";
import { UserBadge } from "@/components/user-badge";
import { VirtualBrowser, type VirtualBrowserHandle } from "@/components/virtual-browser";
import { isRecord } from "@/lib/validation";

type RoomDetails = {
  id: string;
  name: string;
  embedUrl: string;
  adminToken?: string;
  isAdmin: boolean;
  nowWatching: string | null;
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
  const [identityReadyFor, setIdentityReadyFor] = useState("");
  const identityKey = isLoaded ? user?.id ?? "guest" : "";
  const identityReady = identityKey !== "" && identityReadyFor === identityKey;
  const [room, setRoom] = useState<RoomDetails | null>(null);
  const [nowWatching, setNowWatching] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState("Guest");
  const [nicknameDraft, setNicknameDraft] = useState("");
  const [memberId, setMemberId] = useState("");
  const [nicknameLoaded, setNicknameLoaded] = useState(false);
  const [nicknameError, setNicknameError] = useState("");
  const [isSavingNickname, setIsSavingNickname] = useState(false);
  const [nicknameChangesLeft, setNicknameChangesLeft] = useState(2);
  const [nicknameNextChangeAt, setNicknameNextChangeAt] = useState<string | null>(null);
  const [browserUserId, setBrowserUserId] = useState("");
  const [members, setMembers] = useState<RoomMember[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isKicked, setIsKicked] = useState(false);
  const [isLocked, setIsLocked] = useState(false);
  const [roomPassword, setRoomPassword] = useState("");
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState("");
  const [isPeopleOpen, setIsPeopleOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isEmailInviteOpen, setIsEmailInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteStatus, setInviteStatus] = useState("");
  const [inviteError, setInviteError] = useState("");
  const [isSendingInvite, setIsSendingInvite] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [updatingMemberId, setUpdatingMemberId] = useState("");
  const [presenceError, setPresenceError] = useState("");
  const [controlError, setControlError] = useState("");
  const [error, setError] = useState("");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [isBrowserFullscreen, setIsBrowserFullscreen] = useState(false);
  const virtualBrowserRef = useRef<VirtualBrowserHandle>(null);
  const handleKicked = useCallback(() => setIsKicked(true), []);

  const suggestedDisplayName = useMemo(() => {
    const accountName = [user?.firstName, user?.lastName]
      .filter((part): part is string => typeof part === "string" && Boolean(part.trim()))
      .join(" ");
    const emailName = user?.primaryEmailAddress?.emailAddress.split("@")[0];
    const name = user
      ? user.fullName ||
        user.username ||
        accountName ||
        emailName ||
        `Member ${user.id.slice(-6)}`
      : `Guest-${roomId.slice(0, 4)}`;
    return name.slice(0, 40);
  }, [roomId, user]);

  useEffect(() => {
    if (!isLoaded) return;
    setNicknameLoaded(false);
    setDisplayName(suggestedDisplayName);
    setIdentityReadyFor(user?.id ?? "guest");
  }, [isLoaded, suggestedDisplayName, user?.id]);

  useEffect(() => {
    if (!isLoaded) return;
    if (user?.id) {
      setMemberId(user.id);
      return;
    }
    let cancelled = false;
    setMemberId("");
    window.localStorage.removeItem(`weraveparty_guest_${roomId}`);

    async function createGuestSession() {
      try {
        const response = await fetch(
          `/api/rooms/${encodeURIComponent(roomId)}/guest-session`,
          { method: "POST", cache: "no-store" },
        );
        const payload: unknown = await readJsonResponse(response);
        if (
          !response.ok ||
          !isRecord(payload) ||
          typeof payload.memberId !== "string"
        ) {
          throw new Error(
            isRecord(payload) && typeof payload.error === "string"
              ? payload.error
              : "Could not create a guest session.",
          );
        }
        if (!cancelled) setMemberId(payload.memberId);
      } catch (reason) {
        if (!cancelled) {
          setError(reason instanceof Error ? reason.message : "Could not create a guest session.");
          setIsLoading(false);
        }
      }
    }

    void createGuestSession();
    return () => {
      cancelled = true;
    };
  }, [isLoaded, roomId, user?.id]);

  useEffect(() => {
    if (!identityReady || !memberId) return;
    let cancelled = false;

    async function loadRoom() {
      try {
        const response = await fetch(
          `/api/rooms/${encodeURIComponent(roomId)}`,
          { cache: "no-store" },
        );
        const payload: unknown = await readJsonResponse(response);
        if (response.status === 403 && isRecord(payload) && payload.code === "ROOM_KICKED") {
          if (!cancelled) setIsKicked(true);
          return;
        }
        if (
          !response.ok &&
          payload &&
          typeof payload === "object" &&
          "code" in payload &&
          payload.code === "PASSWORD_REQUIRED"
        ) {
          if (!cancelled) {
            setIsLocked(true);
            setError("");
          }
          return;
        }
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
          isAdmin: "isAdmin" in payload && payload.isAdmin === true,
          nowWatching: "nowWatching" in payload && typeof payload.nowWatching === "string"
            ? payload.nowWatching
            : null,
          ...( "adminToken" in payload && typeof payload.adminToken === "string"
            ? { adminToken: payload.adminToken }
            : {}),
        };
        if (!cancelled) {
          setRoom(roomDetails);
          setNowWatching(roomDetails.nowWatching);
          setIsLocked(false);
        }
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
  }, [identityReady, memberId, roomId]);

  useEffect(() => {
    if (!identityReady || !room || !memberId) return;
    let cancelled = false;
    setNicknameLoaded(false);
    const query = new URLSearchParams({ name: displayName });

    void fetch(`/api/rooms/${encodeURIComponent(room.id)}/nickname?${query.toString()}`, { cache: "no-store" })
      .then(async (response) => {
        const payload: unknown = await readJsonResponse(response);
        if (
          !response.ok ||
          !isRecord(payload) ||
          typeof payload.name !== "string"
        ) {
          const message =
            isRecord(payload) && typeof payload.error === "string"
              ? payload.error
              : "Could not load your room nickname.";
          throw new Error(message);
        }
        return payload;
      })
      .then((payload) => {
        if (cancelled) return;
        if (typeof payload.name === "string") {
          setDisplayName(payload.name);
          setNicknameDraft(payload.name);
        }
        setNicknameChangesLeft(typeof payload.changesLeft === "number" ? payload.changesLeft : 2);
        setNicknameNextChangeAt(typeof payload.nextChangeAt === "string" ? payload.nextChangeAt : null);
        setNicknameError("");
      })
      .catch((reason: unknown) => {
        if (!cancelled) setNicknameError(reason instanceof Error ? reason.message : "Could not load your room nickname.");
      })
      .finally(() => {
        if (!cancelled) setNicknameLoaded(true);
      });

    return () => {
      cancelled = true;
    };
  }, [displayName, identityReady, memberId, room]);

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
  const isSiteAdmin = room?.isAdmin === true;
  const currentMemberId = user?.id ?? memberId;
  const currentMember = useMemo(
    () => members.find((member) => member.id === currentMemberId),
    [currentMemberId, members],
  );
  const sortedMembers = useMemo(
    () =>     [...members].sort((a, b) =>
      Number(b.isHost) - Number(a.isHost) || Number(b.isAdmin) - Number(a.isAdmin),
    ),
    [members],
  );

  async function saveNickname(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSavingNickname) return;
    const nextName = nicknameDraft.trim().replace(/\s+/g, " ");
    if (!nextName || nextName.length > 40) return;
    setNicknameError("");
    setIsSavingNickname(true);
    try {
      const response = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/nickname`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: nextName }),
      });
      const payload: unknown = await readJsonResponse(response);
      if (!response.ok || !isRecord(payload) || typeof payload.name !== "string") {
        const message =
          isRecord(payload) && typeof payload.error === "string"
            ? payload.error
            : "Could not save your nickname.";
        throw new Error(message);
      }
      setDisplayName(payload.name);
      setNicknameDraft(payload.name);
      setNicknameChangesLeft(typeof payload.changesLeft === "number" ? payload.changesLeft : nicknameChangesLeft);
      setNicknameNextChangeAt(typeof payload.nextChangeAt === "string" ? payload.nextChangeAt : null);
      setIsSettingsOpen(false);
    } catch (reason) {
      setNicknameError(reason instanceof Error ? reason.message : "Could not save your nickname.");
    } finally {
      setIsSavingNickname(false);
    }
  }

  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedInvite(true);
      window.setTimeout(() => setCopiedInvite(false), 1800);
    } catch (reason) {
      console.error("Could not copy the room invite link.", reason);
      setInviteError("Could not access the clipboard. Copy the room URL from your browser.");
    }
  }

  async function sendEmailInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!room?.adminToken || isSendingInvite) return;

    setInviteError("");
    setInviteStatus("");
    setIsSendingInvite(true);
    try {
      const response = await fetch(`/api/rooms/${encodeURIComponent(room.id)}/invite`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: inviteEmail }),
      });
      const payload = await readJsonResponse(response);
      const message =
        isRecord(payload) && typeof payload.error === "string"
          ? payload.error
          : undefined;
      if (!response.ok) {
        throw new Error(message ?? `Could not send the invitation (HTTP ${response.status}).`);
      }

      setInviteStatus(`Invitation sent to ${inviteEmail.trim()}.`);
      setInviteEmail("");
    } catch (reason) {
      setInviteError(reason instanceof Error ? reason.message : "Could not send the invitation. Please try again.");
    } finally {
      setIsSendingInvite(false);
    }
  }

  async function unlockRoom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isUnlocking) return;

    setUnlockError("");
    setIsUnlocking(true);
    try {
      const response = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/unlock`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: roomPassword }),
      });
      const payload = await readJsonResponse(response);
      if (!response.ok) {
        const message =
          payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string"
            ? payload.error
            : "Could not unlock this room.";
        throw new Error(message);
      }

      window.location.reload();
    } catch (reason) {
      setUnlockError(reason instanceof Error ? reason.message : "Could not unlock this room.");
    } finally {
      setIsUnlocking(false);
    }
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

  async function kickMember(member: RoomMember) {
    if (!room || !isHost || member.isHost || updatingMemberId) return;

    setUpdatingMemberId(member.id);
    setControlError("");
    try {
      const response = await fetch(`/api/rooms/${encodeURIComponent(room.id)}/kick`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ memberId: member.id }),
      });
      const payload = await readJsonResponse(response);
      const message =
        isRecord(payload) && typeof payload.error === "string"
          ? payload.error
          : "Could not remove this participant.";
      if (!response.ok) throw new Error(message);
      setMembers((current) => current.filter((item) => item.id !== member.id));
    } catch (reason) {
      setControlError(reason instanceof Error ? reason.message : "Could not remove this participant.");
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

  if (isKicked) {
    return (
      <main className="grid min-h-screen place-items-center bg-ink px-5 text-center text-white">
        <div className="max-w-sm">
          <div className="mx-auto grid h-12 w-12 place-items-center rounded-xl bg-rose-400/10 text-rose-300">
            <UserRoundX size={20} />
          </div>
          <h1 className="mt-4 text-xl font-semibold">Removed from room</h1>
          <p className="mt-2 text-sm leading-6 text-zinc-400">The host removed you from this room.</p>
          <Link href="/" className="mt-6 inline-flex rounded-lg bg-white/10 px-4 py-2.5 text-sm font-medium hover:bg-white/15">
            Back to WeRaveParty
          </Link>
        </div>
      </main>
    );
  }

  if (!room) {
    if (isLocked) {
      return (
        <main className="room-holiday-backdrop relative grid min-h-screen place-items-center overflow-hidden px-5 text-white">
          <div aria-hidden="true" className="winter-snow" />
          <form onSubmit={unlockRoom} className="relative z-10 w-full max-w-sm rounded-2xl border border-white/10 bg-[#101512]/90 p-6 shadow-2xl backdrop-blur-xl">
            <span className="mx-auto grid h-12 w-12 place-items-center rounded-full border border-amber-100/20 bg-amber-100/[.07] text-amber-100">
              <LockKeyhole size={20} />
            </span>
            <h1 className="mt-4 text-center text-xl font-semibold">Private room</h1>
            <p className="mt-2 text-center text-sm leading-6 text-zinc-400">Enter the room password to join.</p>
            <label htmlFor="private-room-password" className="mb-2 mt-5 block text-xs font-medium text-zinc-300">Password</label>
            <input
              id="private-room-password"
              type="password"
              autoComplete="current-password"
              autoFocus
              required
              maxLength={128}
              value={roomPassword}
              onChange={(event) => {
                setRoomPassword(event.target.value);
                setUnlockError("");
              }}
              className="holiday-input w-full rounded-lg px-3 py-2.5 text-sm text-white outline-none"
            />
            {unlockError && <p role="alert" className="mt-2 text-xs text-rose-300">{unlockError}</p>}
            <button type="submit" disabled={isUnlocking} className="holiday-button-primary mt-4 inline-flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold disabled:cursor-wait disabled:opacity-70">
              {isUnlocking && <LoaderCircle size={15} className="animate-spin" />}
              Unlock room
            </button>
            <Link href="/" className="mt-4 block text-center text-xs text-zinc-500 transition hover:text-zinc-300">Back to rooms</Link>
          </form>
        </main>
      );
    }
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
    <main className="room-holiday-backdrop relative isolate flex min-h-[100dvh] flex-col overflow-hidden text-white">
      <div aria-hidden="true" className="winter-snow" />
      {browserUserId && memberId && nicknameLoaded && (
        <RoomPresence
          roomId={room.id}
          memberId={currentMemberId}
          name={displayName.trim() || "Guest"}
          browserUserId={browserUserId}
          onMembersChange={setMembers}
          onError={setPresenceError}
          onKicked={handleKicked}
        />
      )}
      <header className={`room-main-header relative z-20 flex min-h-16 items-center justify-between gap-3 border-b border-white/[.07] bg-black/10 px-4 backdrop-blur-md sm:px-6 ${
        isBrowserFullscreen ? "room-header-fullscreen" : ""
      }`}>
        <div className="room-header-title flex min-w-0 items-center gap-3">
          <Link href="/" aria-label="Back to home" className="holiday-button-quiet grid h-9 w-9 shrink-0 place-items-center rounded-lg text-zinc-400">
            <ArrowLeft size={17} />
          </Link>
          <Image
            src="/badges/logo.png"
            alt="WeRaveParty"
            width={160}
            height={90}
            className="hidden h-12 w-auto object-contain sm:block"
          />
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold">{room.name}</h1>
            {nowWatching && (
              <p className="truncate text-[10px] text-emerald-100/70">Now watching: {nowWatching}</p>
            )}
            <p className="room-header-status hidden items-center gap-1.5 text-[11px] text-zinc-500 sm:flex">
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
        <div className="room-header-controls flex shrink-0 items-center gap-2">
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
          {user?.id && <ProfileSettings compact />}
          <button
            type="button"
            onClick={() => virtualBrowserRef.current?.toggleFullscreen()}
            aria-label={isBrowserFullscreen ? "Exit browser full screen" : "View browser full screen"}
            title={isBrowserFullscreen ? "Exit browser full screen" : "View browser full screen"}
            className="holiday-button-quiet grid h-9 w-9 place-items-center rounded-lg text-zinc-300 sm:hidden"
          >
            {isBrowserFullscreen ? <Minimize2 size={16} /> : <Expand size={16} />}
          </button>
        </div>
        <button
          type="button"
          onClick={() => virtualBrowserRef.current?.toggleFullscreen()}
          aria-label={isBrowserFullscreen ? "Exit browser full screen" : "View browser full screen"}
          className="room-landscape-fullscreen-button hidden h-10 items-center gap-2 rounded-lg border border-white/15 bg-black/75 px-3 text-xs font-medium text-white shadow-lg"
        >
          {isBrowserFullscreen ? <Minimize2 size={16} /> : <Expand size={16} />}
          <span>{isBrowserFullscreen ? "Exit full screen" : "Full screen"}</span>
        </button>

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
                  <span
                    role="img"
                    aria-label={`${member.name}'s profile picture`}
                    className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-full border border-white/10 bg-white/[.06] text-xs font-semibold text-zinc-200"
                    style={member.avatarUrl ? {
                      backgroundImage: `url("${member.avatarUrl}")`,
                      backgroundPosition: "center",
                      backgroundSize: "cover",
                    } : undefined}
                  >
                    {!member.avatarUrl && member.name.slice(0, 1).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-zinc-200">
                      <span className="inline-flex max-w-full items-center gap-1.5">
                        <span className="truncate">{member.name}</span>
                        <UserBadge badgeType={member.badgeType} />
                        {member.id === currentMemberId ? <span className="shrink-0 text-[10px] text-zinc-500">(you)</span> : null}
                      </span>
                    </p>
                    <p className="mt-0.5 flex items-center gap-1 text-[11px] text-zinc-500">
                      {member.isAdmin
                        ? <><Shield size={11} className="text-sky-200" /> Admin</>
                        : member.isHost
                          ? <><Shield size={11} className="text-amber-200" /> Host</>
                          : member.canControl
                            ? "Can control browser"
                            : "Viewer"}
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
                  {isHost && !member.isHost && !member.isAdmin && (
                      <button
                        type="button"
                        aria-label={`Remove ${member.name} from room`}
                        title={`Remove ${member.name} from room`}
                        disabled={updatingMemberId !== ""}
                        onClick={() => void kickMember(member)}
                        className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-zinc-400 transition hover:bg-rose-400/10 hover:text-rose-300 disabled:cursor-wait disabled:opacity-50"
                      >
                        {updatingMemberId === member.id
                          ? <LoaderCircle size={15} className="animate-spin" />
                          : <UserRoundX size={15} />}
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
            {isHost && <p className="border-t border-white/[.07] px-4 py-3 text-[11px] leading-5 text-zinc-500">Grant browser control or remove a participant. Removed members cannot rejoin until the room closes.</p>}
          </section>
        )}
      </header>

      <div className="relative z-10 mx-auto grid w-full max-w-[1700px] flex-1 gap-3 p-3 sm:gap-4 sm:p-4 lg:grid-cols-[minmax(0,1fr)_360px] lg:p-5 xl:grid-cols-[minmax(0,1fr)_390px]">
        <VirtualBrowser
          ref={virtualBrowserRef}
          room={room}
          onBrowserUserId={setBrowserUserId}
          onNowWatchingChange={setNowWatching}
          onFullscreenChange={setIsBrowserFullscreen}
        />

        <aside className="room-chat-surface flex h-[min(38dvh,340px)] min-h-[260px] flex-col overflow-hidden rounded-2xl border border-emerald-100/15 shadow-[0_24px_70px_rgba(0,0,0,.3)] lg:h-auto lg:min-h-0 lg:max-h-[calc(100vh-7.5rem)]">
          <div className="relative z-10 flex min-h-14 items-center justify-between border-b border-white/[.08] px-4">
            <div className="flex items-center gap-2 text-xs font-medium text-zinc-200">
              <MessageCircle size={15} className="text-accent" />
              Chat Room
            </div>
            <div className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[.12em] text-emerald-100/70">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-300" />
              Live
            </div>
          </div>
          <div className="min-h-0 flex-1">
            <ChatPanel
              roomId={room.id}
              username={displayName.trim() || "Guest"}
              isHost={isHost}
              canChat={isLoaded && Boolean(user?.id)}
              onNowWatchingChange={setNowWatching}
            />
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
            className="max-h-[min(90dvh,48rem)] w-full max-w-md overflow-y-auto rounded-2xl border border-white/10 bg-[#101512] p-5 shadow-2xl sm:p-6"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="room-settings-title" className="text-lg font-semibold text-white">Room settings</h2>
                <p className="mt-1 text-xs text-zinc-500">Manage your room profile and invitations.</p>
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
            <div className="mt-5 rounded-xl border border-white/[.07] bg-black/10 p-4">
              <p className="text-xs font-medium text-zinc-300">Room invitations</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void copyInvite()}
                  className="holiday-button-quiet inline-flex h-9 items-center gap-2 rounded-lg px-3 text-xs font-medium"
                >
                  <Copy size={14} />
                  {copiedInvite ? "Copied!" : "Invite"}
                </button>
                {isHost && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsEmailInviteOpen((shown) => !shown);
                      setInviteError("");
                      setInviteStatus("");
                    }}
                    aria-expanded={isEmailInviteOpen}
                    className="holiday-button-quiet inline-flex h-9 items-center gap-2 rounded-lg px-3 text-xs font-medium"
                  >
                    <Mail size={14} />
                    Email invite
                  </button>
                )}
              </div>
              {isEmailInviteOpen && isHost && (
                <form onSubmit={sendEmailInvite} className="mt-4">
                  <label htmlFor="room-settings-invite-email" className="mb-2 block text-sm font-medium text-zinc-200">
                    Invite by email
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="room-settings-invite-email"
                      type="email"
                      required
                      maxLength={254}
                      value={inviteEmail}
                      onChange={(event) => setInviteEmail(event.target.value)}
                      placeholder="friend@example.com"
                      className="holiday-input min-w-0 flex-1 rounded-lg px-3 py-2 text-sm text-white outline-none placeholder:text-zinc-500"
                    />
                    <button
                      type="submit"
                      disabled={isSendingInvite}
                      className="holiday-button-primary inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold disabled:cursor-wait disabled:opacity-70"
                    >
                      {isSendingInvite && <LoaderCircle size={14} className="animate-spin" />}
                      Send
                    </button>
                  </div>
                  <p className="mt-2 text-xs text-zinc-500">The link opens the room directly. No account is required.</p>
                </form>
              )}
              {inviteError && <p role="alert" className="mt-2 text-xs text-rose-300">{inviteError}</p>}
              {inviteStatus && <p role="status" className="mt-2 text-xs text-emerald-200">{inviteStatus}</p>}
            </div>
            <form onSubmit={(event) => void saveNickname(event)} className="mt-5">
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
              <p className="mt-1.5 text-[11px] text-zinc-500">
                Nickname changes left this week: {nicknameChangesLeft} of 2.
                {nicknameNextChangeAt
                  ? ` Available again ${new Date(nicknameNextChangeAt).toLocaleDateString()}.`
                  : ""}
              </p>
              {nicknameError && <p role="alert" className="mt-2 text-xs text-rose-300">{nicknameError}</p>}

              <div className="mt-5 rounded-xl border border-white/[.07] bg-black/10 p-4">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-medium text-zinc-300">Your room role</span>
                  <span className={`rounded-full px-2.5 py-1 text-[10px] font-semibold ${
                    isHost ? "bg-amber-100/10 text-amber-100" : "bg-white/[.06] text-zinc-300"
                  }`}>
                    {isSiteAdmin ? "Admin" : isHost ? "Host" : "Viewer"}
                  </span>
                </div>
                <div className="mt-3 flex items-start gap-2.5">
                  {isHost ? <Shield size={15} className="mt-0.5 shrink-0 text-amber-200" /> : <Check size={15} className="mt-0.5 shrink-0 text-emerald-200" />}
                  <p className="text-xs leading-5 text-zinc-400">
                    {isSiteAdmin
                      ? "Site administrator access is protected from room kicks."
                      : isHost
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
                  disabled={!nicknameDraft.trim() || nicknameChangesLeft === 0 || isSavingNickname}
                  className="holiday-button-primary inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isSavingNickname ? <LoaderCircle size={14} className="animate-spin" /> : <Check size={14} />}
                  {isSavingNickname ? "Saving…" : "Save nickname"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </main>
  );
}
