"use client";

import { useUser } from "@clerk/nextjs";
import { ArrowLeft, LoaderCircle, MessageCircle, Radio, Users } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ChatPanel } from "@/components/chat-panel";
import { VirtualBrowser } from "@/components/virtual-browser";

type RoomDetails = {
  id: string;
  name: string;
  embedUrl: string;
  adminToken?: string;
};

export function RoomClient({ roomId }: { roomId: string }) {
  const { isLoaded, user } = useUser();
  const [room, setRoom] = useState<RoomDetails | null>(null);
  const [displayName, setDisplayName] = useState("Guest");
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!isLoaded) return;
    const suggestedName = user?.fullName || user?.username || `Guest-${roomId.slice(0, 4)}`;
    setDisplayName(suggestedName.slice(0, 40));
  }, [isLoaded, roomId, user?.fullName, user?.username]);

  useEffect(() => {
    let cancelled = false;

    async function loadRoom() {
      try {
        const response = await fetch(`/api/rooms/${encodeURIComponent(roomId)}`, { cache: "no-store" });
        const payload: unknown = await response.json();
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
    <main className="relative isolate flex min-h-screen flex-col overflow-hidden bg-[#080b0a] text-white">
      <div aria-hidden="true" className="winter-snow" />
      <header className="relative z-10 flex min-h-16 items-center justify-between gap-3 border-b border-white/[.07] bg-black/10 px-4 backdrop-blur-md sm:px-6">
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
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 text-xs text-zinc-500">
          <Users size={15} />
          <label className="sr-only" htmlFor="display-name">Your display name</label>
          <input
            id="display-name"
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value.slice(0, 40))}
            maxLength={40}
            className="holiday-input w-24 rounded-md px-2 py-1.5 text-xs text-zinc-200 outline-none sm:w-32"
            aria-label="Your display name"
          />
        </div>
      </header>

      <div className="relative z-10 mx-auto grid w-full max-w-[1700px] flex-1 gap-3 p-3 sm:gap-4 sm:p-4 lg:grid-cols-[minmax(0,1fr)_360px] lg:p-5 xl:grid-cols-[minmax(0,1fr)_390px]">
        <VirtualBrowser room={room} />

        <aside className="flex min-h-[480px] flex-col overflow-hidden rounded-2xl border border-emerald-100/10 bg-[#101512]/95 shadow-[0_24px_70px_rgba(0,0,0,.24)] lg:min-h-0 lg:max-h-[calc(100vh-7.5rem)]">
          <div className="flex min-h-14 items-center justify-between border-b border-white/[.07] px-4">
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
            <ChatPanel roomId={room.id} username={displayName.trim() || "Guest"} />
          </div>
        </aside>
      </div>
    </main>
  );
}
