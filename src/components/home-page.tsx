"use client";

import { SignInButton, UserButton, useAuth } from "@clerk/nextjs";
import { ArrowDown, ArrowRight, Gift, Link2, LoaderCircle, Snowflake } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";

function getRoomId(value: string): string {
  const input = value.trim();
  const match = input.match(/\/room\/([A-Za-z0-9_-]+)/);
  return match?.[1] ?? input;
}

export function HomePage() {
  const router = useRouter();
  const { isSignedIn } = useAuth();
  const [roomName, setRoomName] = useState("");
  const [joinValue, setJoinValue] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  const [joinError, setJoinError] = useState("");

  async function createRoom() {
    const normalizedName = roomName.trim().replace(/\s+/g, " ");
    if (!normalizedName) {
      setCreateError("Enter a room name before creating the room.");
      return;
    }
    if (normalizedName.length > 48) {
      setCreateError("Room names must be 48 characters or fewer.");
      return;
    }

    setCreateError("");
    setIsCreating(true);
    try {
      const response = await fetch("/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: normalizedName }),
      });
      const responseBody = await response.text();
      let payload: unknown;
      if (responseBody) {
        try {
          payload = JSON.parse(responseBody) as unknown;
        } catch {
          payload = undefined;
        }
      }

      const serverError =
        payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string"
          ? payload.error
          : undefined;

      if (!response.ok) {
        throw new Error(
          serverError ??
            `Room creation failed (HTTP ${response.status}). Check your Vercel function logs and environment variables.`,
        );
      }

      if (
        !payload ||
        typeof payload !== "object" ||
        !("roomId" in payload) ||
        typeof payload.roomId !== "string"
      ) {
        throw new Error("The server returned an invalid response while creating the room. Check your Vercel function logs.");
      }
      router.push(`/room/${payload.roomId}`);
    } catch (reason) {
      setCreateError(reason instanceof Error ? reason.message : "Could not create your room. Please try again.");
    } finally {
      setIsCreating(false);
    }
  }

  function joinRoom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!joinValue.trim()) {
      setJoinError("Paste a room link or ID before joining.");
      document.getElementById("room-link")?.focus();
      return;
    }
    const roomId = getRoomId(joinValue);
    if (!/^[A-Za-z0-9_-]{6,32}$/.test(roomId)) {
      setJoinError("Enter a valid room ID or invite link.");
      return;
    }
    setJoinError("");
    router.push(`/room/${roomId}`);
  }

  return (
    <main className="relative isolate min-h-screen overflow-hidden bg-[#080b0a] text-white">
      <div aria-hidden="true" className="holiday-backdrop" />
      <div aria-hidden="true" className="winter-snow" />

      <header className="relative z-10 mx-auto flex max-w-7xl items-center justify-center px-5 py-5 sm:px-8">
        <Link href="/" aria-label="WeRaveParty home" className="rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-amber-200">
          <Image
            src="/werave-wordmark.png"
            alt="WeRaveParty — Watch together anywhere"
            width={477}
            height={117}
            priority
            className="h-8 w-auto object-contain sm:h-12"
          />
        </Link>
        <div className="absolute right-5 flex items-center gap-3 sm:right-8">
          {isSignedIn ? (
            <UserButton />
          ) : (
            <SignInButton mode="modal">
              <button className="holiday-button-quiet rounded-full px-4 py-2 text-sm font-medium">
                Sign in
              </button>
            </SignInButton>
          )}
        </div>
      </header>

      <section className="relative z-10 mx-auto w-full max-w-6xl px-5 pb-16 pt-5 sm:px-8 sm:pt-8 lg:pb-24">
        <h1 className="animate-enter whitespace-nowrap text-center text-[clamp(1rem,5.25vw,3.8rem)] font-semibold leading-tight tracking-[-.055em]">
          One Link, <span className="holiday-gradient-text">Endless Movie Nights.</span>
        </h1>

        <div className="mt-8 grid items-center gap-10 lg:grid-cols-2 lg:gap-14">
          <div className="animate-enter mx-auto w-full max-w-lg text-center">
            <div className="flex flex-col justify-center gap-3 sm:flex-row">
              {isSignedIn ? (
                <button
                  onClick={createRoom}
                  disabled={isCreating}
                  className="holiday-button-primary inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 font-semibold disabled:cursor-wait disabled:opacity-70"
                >
                  {isCreating ? <LoaderCircle size={18} className="animate-spin" /> : <Gift size={18} />}
                  {isCreating ? "Preparing your room…" : "Create a room"}
                  {!isCreating && <ArrowRight size={17} />}
                </button>
              ) : (
                <SignInButton mode="modal">
                  <button className="holiday-button-primary inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 font-semibold">
                    <Gift size={18} />
                    Sign in to host
                    <ArrowRight size={17} />
                  </button>
                </SignInButton>
              )}
              <a
                href="#join"
                onClick={(event) => {
                  if (!joinValue.trim()) {
                    event.preventDefault();
                    setJoinError("Paste a room link or ID before joining.");
                    document.getElementById("room-link")?.focus();
                  }
                }}
                className="holiday-button-quiet inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 font-medium"
              >
                Join a room
                <ArrowDown size={16} />
              </a>
            </div>

            {isSignedIn && (
              <div className="mx-auto mt-4 block max-w-sm">
                <label htmlFor="room-name" className="mb-2 block text-left text-sm font-medium text-zinc-300">
                  Room name <span className="text-rose-300">(required)</span>
                </label>
                <input
                  id="room-name"
                  value={roomName}
                  onChange={(event) => {
                    setRoomName(event.target.value);
                    setCreateError("");
                  }}
                  maxLength={48}
                  placeholder="Enter a room name"
                  required
                  className="holiday-input w-full rounded-lg px-4 py-3 text-sm text-white outline-none placeholder:text-zinc-500"
                />
                {createError && <p role="alert" className="mt-2 text-left text-sm text-rose-300">{createError}</p>}
              </div>
            )}

            <form id="join" onSubmit={joinRoom} className="mx-auto mt-8 max-w-md scroll-mt-24 text-left">
              <label htmlFor="room-link" className="mb-2 block text-sm font-medium text-zinc-300">
                Join with an invite
              </label>
              <div className="holiday-input-wrap flex gap-2 rounded-xl p-1.5">
                <div className="flex min-w-0 flex-1 items-center gap-2 pl-2.5 text-zinc-500">
                  <Link2 size={17} className="shrink-0" />
                  <input
                    id="room-link"
                    value={joinValue}
                    onChange={(event) => {
                      setJoinValue(event.target.value);
                      setJoinError("");
                    }}
                    placeholder="Paste room link or ID"
                    className="min-w-0 flex-1 bg-transparent py-2 text-sm text-white outline-none placeholder:text-zinc-500"
                  />
                </div>
                <button
                  type="submit"
                  className="holiday-button-quiet rounded-lg px-4 py-2 text-sm font-semibold"
                >
                  Join
                </button>
              </div>
              {joinError && <p role="alert" className="mt-3 text-sm text-rose-300">{joinError}</p>}
            </form>
          </div>

          <div
            aria-hidden="true"
            className="animate-enter showcase-card relative mx-auto flex aspect-[1.32] w-full max-w-lg flex-col overflow-hidden rounded-[1.75rem]"
          >
            <div className="showcase-topbar relative z-20 flex min-h-10 shrink-0 items-center justify-between border-b border-white/[.08] px-4">
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-[#d66b66]" />
                <span className="h-2 w-2 rounded-full bg-[#d7b867]" />
                <span className="h-2 w-2 rounded-full bg-[#62a685]" />
              </div>
              <span className="text-[10px] font-medium uppercase tracking-[.2em] text-zinc-500">
                WeRaveParty
              </span>
              <Snowflake size={15} className="text-amber-200/70" />
            </div>

            <div className="showcase-stage relative mx-3 mb-3 mt-2 min-h-0 flex-1 overflow-hidden rounded-[1.2rem]">
              <div className="showcase-sparkles absolute inset-0" />
              <div className="showcase-halo">
                <Image
                  src="/xmass.gif"
                  alt=""
                  width={300}
                  height={360}
                  unoptimized
                  className="showcase-tree"
                />
              </div>
              <span className="showcase-ornament showcase-ornament-red absolute left-[14%] top-[17%]" />
              <span className="showcase-ornament showcase-ornament-gold absolute right-[17%] top-[25%]" />
              <span className="showcase-ornament showcase-ornament-green absolute bottom-[16%] right-[21%]" />
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
