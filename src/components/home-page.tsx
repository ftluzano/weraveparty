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
  const [error, setError] = useState("");

  async function createRoom() {
    setError("");
    setIsCreating(true);
    try {
      const response = await fetch("/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: roomName }),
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
      setError(reason instanceof Error ? reason.message : "Could not create your room. Please try again.");
    } finally {
      setIsCreating(false);
    }
  }

  function joinRoom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const roomId = getRoomId(joinValue);
    if (!/^[A-Za-z0-9_-]{6,32}$/.test(roomId)) {
      setError("Enter a valid room ID or invite link.");
      return;
    }
    setError("");
    router.push(`/room/${roomId}`);
  }

  return (
    <main className="relative isolate min-h-screen overflow-hidden bg-[#080b0a] text-white">
      <div aria-hidden="true" className="holiday-backdrop" />
      <div aria-hidden="true" className="winter-snow" />

      <header className="relative z-10 mx-auto flex max-w-7xl items-center justify-between px-5 py-5 sm:px-8">
        <Link href="/" aria-label="WeRaveParty home" className="rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-amber-200">
          <Image
            src="/werave-wordmark.png"
            alt="WeRaveParty — Watch together anywhere"
            width={477}
            height={117}
            priority
            className="h-10 w-auto object-contain sm:h-12"
          />
        </Link>
        <div className="flex items-center gap-3">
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

      <section className="relative z-10 mx-auto grid max-w-7xl items-center gap-14 px-5 pb-20 pt-14 sm:px-8 sm:pt-20 lg:grid-cols-[1.05fr_.95fr] lg:gap-10 lg:pb-28 lg:pt-24">
        <div className="animate-enter max-w-2xl">
          <h1 className="text-[2.8rem] font-semibold leading-[1.03] tracking-[-.055em] sm:text-6xl lg:text-7xl">
            One Link,
            <br />
            <span className="holiday-gradient-text">Endless Movie Nights.</span>
          </h1>

          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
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
              className="holiday-button-quiet inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 font-medium"
            >
              Join a room
              <ArrowDown size={16} />
            </a>
          </div>

          {isSignedIn && (
            <label className="mt-4 block max-w-sm">
              <span className="sr-only">Optional room name</span>
              <input
                value={roomName}
                onChange={(event) => setRoomName(event.target.value)}
                maxLength={48}
                placeholder="Room name (optional)"
                className="holiday-input w-full rounded-lg px-4 py-3 text-sm text-white outline-none placeholder:text-zinc-500"
              />
            </label>
          )}

          <form id="join" onSubmit={joinRoom} className="mt-10 max-w-md scroll-mt-24">
            <label htmlFor="room-link" className="mb-2 block text-sm font-medium text-zinc-300">
              Join with an invite
            </label>
            <div className="holiday-input-wrap flex gap-2 rounded-xl p-1.5">
              <div className="flex min-w-0 flex-1 items-center gap-2 pl-2.5 text-zinc-500">
                <Link2 size={17} className="shrink-0" />
                <input
                  id="room-link"
                  value={joinValue}
                  onChange={(event) => setJoinValue(event.target.value)}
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
            {error && <p role="alert" className="mt-3 text-sm text-rose-300">{error}</p>}
          </form>
        </div>

        <div className="animate-enter-delayed relative mx-auto w-full max-w-xl">
          <div className="holiday-preview relative overflow-hidden rounded-[1.75rem] p-3 shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/[.08] px-3 pb-3">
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

            <div className="holiday-stage relative mt-3 grid aspect-[1.32] place-items-center overflow-hidden rounded-[1.2rem]">
              <div className="holiday-ornament holiday-ornament-red absolute left-[14%] top-[15%]" />
              <div className="holiday-ornament holiday-ornament-gold absolute right-[17%] top-[22%]" />
              <div className="holiday-ornament holiday-ornament-green absolute bottom-[18%] right-[21%]" />
              <div className="absolute inset-0 grid place-items-center">
                <div className="holiday-tree-halo absolute h-56 w-56 rounded-full sm:h-72 sm:w-72" />
                <div className="relative flex flex-col items-center">
                  <Image
                    src="/xmass.gif"
                    alt="Colorfully lit Christmas tree"
                    width={240}
                    height={320}
                    unoptimized
                    className="holiday-tree-gif"
                  />
                  <div className="mt-2 flex items-center gap-2 rounded-full border border-white/10 bg-black/25 px-3 py-1.5 text-[10px] font-medium uppercase tracking-[.16em] text-zinc-300 backdrop-blur">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-300" />
                    Room is ready
                  </div>
                </div>
              </div>
              <div className="absolute bottom-4 left-4 flex -space-x-2">
                {["M", "J", "A", "K"].map((initial, index) => (
                  <span
                    key={initial}
                    className={`holiday-avatar holiday-avatar-${index + 1} grid h-8 w-8 place-items-center rounded-full border-2 border-[#102019] text-[10px] font-semibold`}
                  >
                    {initial}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
