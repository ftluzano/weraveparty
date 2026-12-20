"use client";

import Hyperbeam from "@hyperbeam/iframe";
import { Copy, LoaderCircle, MousePointer2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

type RoomDetails = {
  id: string;
  name: string;
  embedUrl: string;
  adminToken?: string;
};

async function updateRoomControl(
  roomId: string,
  userId: string,
  enabled: boolean,
) {
  const response = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/control`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId, enabled }),
  });
  const payload: unknown = await response.json();
  if (!response.ok) {
    const message =
      payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string"
        ? payload.error
        : "Could not update browser control.";
    throw new Error(message);
  }
}

export function VirtualBrowser({ room }: { room: RoomDetails }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const clientRef = useRef<Awaited<ReturnType<typeof Hyperbeam>> | null>(null);
  const [isReady, setIsReady] = useState(false);
  const [isSharing, setIsSharing] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let disposed = false;
    const currentContainer = containerRef.current;
    if (!currentContainer) return;
    const container: HTMLDivElement = currentContainer;

    async function connect() {
      try {
        const client = await Hyperbeam(container, room.embedUrl, {
          ...(room.adminToken ? { adminToken: room.adminToken } : {}),
        });
        if (disposed) {
          client.destroy();
          return;
        }
        clientRef.current = client;

        if (room.adminToken) {
          try {
            await updateRoomControl(room.id, client.userId, false);
          } catch (reason) {
            console.error("Could not grant the host browser control.", reason);
            setError("The browser is open, but host control could not be enabled.");
          }
        }
        if (!disposed) setIsReady(true);
      } catch (reason) {
        console.error("Could not connect to the Hyperbeam browser.", reason);
        if (!disposed) setError("The shared browser could not be loaded. Refresh the page to try again.");
      }
    }

    void connect();
    return () => {
      disposed = true;
      clientRef.current?.destroy();
      clientRef.current = null;
    };
  }, [room.adminToken, room.embedUrl, room.id]);

  async function toggleSharing() {
    const client = clientRef.current;
    if (!client || !room.adminToken || isUpdating) return;

    setIsUpdating(true);
    setError("");
    try {
      await updateRoomControl(room.id, client.userId, !isSharing);
      setIsSharing(!isSharing);
    } catch (reason) {
      console.error("Could not update browser control sharing.", reason);
      setError("Could not update remote control. Please try again.");
    } finally {
      setIsUpdating(false);
    }
  }

  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch (reason) {
      console.error("Could not copy the room invite link.", reason);
      setError("Could not access the clipboard. Copy the room URL from your browser.");
    }
  }

  return (
    <section className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-emerald-100/10 bg-[#101512] shadow-[0_24px_70px_rgba(0,0,0,.24)]">
      <div className="flex min-h-14 items-center justify-between gap-3 border-b border-white/[.07] px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white/[.06] text-accent">
            <MousePointer2 size={16} />
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-zinc-100">{room.name}</p>
            <p className="text-[11px] text-zinc-500">{isReady ? "Shared browser" : "Connecting browser…"}</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {room.adminToken && (
            <button
              type="button"
              onClick={toggleSharing}
              disabled={!isReady || isUpdating}
              title={isSharing ? "Stop sharing control" : "Let everyone control the browser"}
              className={`holiday-button-quiet inline-flex h-9 items-center gap-2 rounded-lg px-3 text-xs font-medium disabled:opacity-50 ${
                isSharing ? "holiday-button-shared" : "text-zinc-300"
              }`}
            >
              {isUpdating ? <LoaderCircle size={14} className="animate-spin" /> : <MousePointer2 size={14} />}
              <span className="hidden sm:inline">{isSharing ? "Remote is shared" : "Pass the remote"}</span>
            </button>
          )}
          <button
            type="button"
            onClick={copyInvite}
            className="holiday-button-quiet inline-flex h-9 items-center gap-2 rounded-lg px-3 text-xs font-medium"
          >
            <Copy size={14} />
            <span className="hidden sm:inline">{copied ? "Copied!" : "Invite"}</span>
          </button>
        </div>
      </div>

      <div className="relative min-h-[260px] flex-1 bg-black sm:min-h-[380px]">
        <div ref={containerRef} className="absolute inset-0 h-full w-full" />
        {!isReady && !error && (
          <div className="absolute inset-0 grid place-items-center bg-[#0b0b0d]">
            <div className="flex flex-col items-center gap-3 text-sm text-zinc-400">
              <LoaderCircle size={24} className="animate-spin text-accent" />
              Starting the shared browser…
            </div>
          </div>
        )}
        {error && (
          <div role="alert" className="absolute bottom-3 left-3 right-3 rounded-lg border border-rose-400/20 bg-rose-950/80 px-3 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}
      </div>
    </section>
  );
}
