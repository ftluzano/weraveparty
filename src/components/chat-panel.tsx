"use client";

import Pusher from "pusher-js";
import { LoaderCircle, Send, Snowflake } from "lucide-react";
import { FormEvent, useEffect, useRef, useState } from "react";

type ChatMessage = {
  id: string;
  username: string;
  content: string;
  createdAt: string;
};

function isChatMessage(value: unknown): value is ChatMessage {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    "username" in value &&
    typeof value.username === "string" &&
    "content" in value &&
    typeof value.content === "string" &&
    "createdAt" in value &&
    typeof value.createdAt === "string"
  );
}

function mergeMessage(messages: ChatMessage[], incoming: ChatMessage): ChatMessage[] {
  const byId = new Map(messages.map((message) => [message.id, message]));
  byId.set(incoming.id, incoming);
  return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function ChatPanel({ roomId, username }: { roomId: string; username: string }) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    const key = process.env.NEXT_PUBLIC_PUSHER_KEY;
    const cluster = process.env.NEXT_PUBLIC_PUSHER_CLUSTER;

    if (!key || !cluster) {
      setError("Live chat is not configured.");
      setIsLoading(false);
      return;
    }

    const pusher = new Pusher(key, { cluster });
    const channel = pusher.subscribe(`room-${roomId}`);
    channel.bind("new-message", (incoming: unknown) => {
      if (isChatMessage(incoming)) {
        setMessages((current) => mergeMessage(current, incoming));
      }
    });

    async function loadHistory() {
      try {
        const response = await fetch(`/api/chat?roomId=${encodeURIComponent(roomId)}`);
        const payload: unknown = await response.json();
        if (!response.ok || !payload || typeof payload !== "object" || !("messages" in payload) || !Array.isArray(payload.messages)) {
          const message =
            payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string"
              ? payload.error
              : "Could not load chat history.";
          throw new Error(message);
        }
        if (!cancelled) {
          const history: unknown[] = payload.messages;
          setMessages((current) =>
            history.reduce<ChatMessage[]>((all, message) => {
              if (isChatMessage(message)) return mergeMessage(all, message);
              return all;
            }, current),
          );
        }
      } catch (reason) {
        if (!cancelled) {
          setError(reason instanceof Error ? reason.message : "Could not load chat history.");
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }

    void loadHistory();
    return () => {
      cancelled = true;
      channel.unbind_all();
      pusher.unsubscribe(`room-${roomId}`);
      pusher.disconnect();
    };
  }, [roomId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const content = draft.trim();
    if (!content || isSending) return;

    setIsSending(true);
    setError("");
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roomId, username, content }),
      });
      const payload: unknown = await response.json();
      if (!response.ok || !payload || typeof payload !== "object" || !("message" in payload)) {
        const message =
          payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string"
            ? payload.error
            : "Could not send your message.";
        throw new Error(message);
      }
      const sentMessage: unknown = payload.message;
      if (isChatMessage(sentMessage)) {
        setMessages((current) => mergeMessage(current, sentMessage));
      }
      setDraft("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not send your message.");
    } finally {
      setIsSending(false);
    }
  }

  return (
    <div className="flex h-full min-h-[340px] flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
        {isLoading && messages.length === 0 && (
          <div className="flex flex-1 items-center justify-center gap-2 text-xs text-zinc-500">
            <LoaderCircle size={15} className="animate-spin" />
            Loading conversation…
          </div>
        )}
        {!isLoading && messages.length === 0 && (
          <div className="flex flex-1 flex-col items-center justify-center text-center">
            <span className="grid h-10 w-10 place-items-center rounded-full border border-amber-100/10 bg-amber-100/[.04] text-amber-100/80">
              <Snowflake size={18} />
            </span>
            <p className="mt-3 text-sm font-medium text-zinc-300">Start the conversation</p>
          </div>
        )}
        {messages.map((message) => (
          <article key={message.id} className="group flex gap-3 rounded-xl px-2 py-1.5 transition-colors hover:bg-white/[.025]">
            <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full border border-white/10 bg-gradient-to-br from-amber-100/90 to-rose-300/80 text-[11px] font-semibold text-[#152019]">
              {message.username.slice(0, 1).toUpperCase()}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <p className="truncate text-xs font-semibold text-zinc-200">{message.username}</p>
                <time className="shrink-0 text-[10px] text-zinc-600">
                  {new Date(message.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                </time>
              </div>
              <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-5 text-zinc-400">{message.content}</p>
            </div>
          </article>
        ))}
        <div ref={bottomRef} />
      </div>

      <div className="border-t border-white/[.07] p-3">
        {error && <p role="alert" className="mb-2 text-xs text-rose-300">{error}</p>}
        <form onSubmit={sendMessage} className="flex items-center gap-2 rounded-xl border border-white/[.1] bg-[#0b100d] p-1.5 transition focus-within:border-amber-100/30 focus-within:ring-2 focus-within:ring-amber-100/[.06]">
          <label htmlFor="chat-message" className="sr-only">Message the room</label>
          <input
            id="chat-message"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            maxLength={500}
            placeholder="Write a message…"
            className="min-w-0 flex-1 bg-transparent px-2 py-2 text-sm text-white outline-none placeholder:text-zinc-600"
          />
          <button
            type="submit"
            disabled={!draft.trim() || isSending}
            aria-label="Send message"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-amber-100/20 bg-gradient-to-br from-amber-100 to-amber-300 text-[#172019] shadow-sm shadow-amber-300/10 transition hover:-translate-y-0.5 hover:shadow-md hover:shadow-amber-200/20 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isSending ? <LoaderCircle size={16} className="animate-spin" /> : <Send size={15} />}
          </button>
        </form>
      </div>
    </div>
  );
}
