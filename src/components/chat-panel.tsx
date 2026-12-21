"use client";

import Pusher from "pusher-js";
import {
  LoaderCircle,
  Send,
  SmilePlus,
  Snowflake,
} from "lucide-react";
import {
  FormEvent,
  PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { UserBadge } from "@/components/user-badge";
import { isUserBadgeType, type UserBadgeType } from "@/lib/badge-types";
import { isRecord } from "@/lib/validation";

const reactionOptions = ["👍", "❤️", "😂", "😮", "😢", "🎉"] as const;
type ReactionEmoji = (typeof reactionOptions)[number];

type ReactionCount = {
  emoji: ReactionEmoji;
  count: number;
};

type ChatMessage = {
  id: string;
  userId: string;
  username: string;
  avatarUrl: string | null;
  badgeType: UserBadgeType | null;
  content: string;
  createdAt: string;
  isMine: boolean;
  reactions: ReactionCount[];
  myReaction: ReactionEmoji | null;
};

function isReactionEmoji(value: unknown): value is ReactionEmoji {
  return typeof value === "string" && reactionOptions.some((emoji) => emoji === value);
}

function readReactionCounts(value: unknown): ReactionCount[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((reaction) => {
    if (
      !isRecord(reaction) ||
      !isReactionEmoji(reaction.emoji) ||
      typeof reaction.count !== "number" ||
      !Number.isInteger(reaction.count) ||
      reaction.count < 1
    ) {
      return [];
    }
    return [{ emoji: reaction.emoji, count: reaction.count }];
  });
}

function readChatMessage(value: unknown): ChatMessage | null {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    (value.userId !== undefined && typeof value.userId !== "string") ||
    typeof value.username !== "string" ||
    (value.avatarUrl !== undefined && value.avatarUrl !== null && typeof value.avatarUrl !== "string") ||
    (value.badgeType !== undefined && value.badgeType !== null && !isUserBadgeType(value.badgeType)) ||
    typeof value.content !== "string" ||
    typeof value.createdAt !== "string"
  ) {
    return null;
  }

  return {
    id: value.id,
    userId: typeof value.userId === "string" ? value.userId : "",
    username: value.username,
    avatarUrl: typeof value.avatarUrl === "string" ? value.avatarUrl : null,
    badgeType: isUserBadgeType(value.badgeType) ? value.badgeType : null,
    content: value.content,
    createdAt: value.createdAt,
    isMine: typeof value.isMine === "boolean" ? value.isMine : false,
    reactions: readReactionCounts(value.reactions),
    myReaction: isReactionEmoji(value.myReaction) ? value.myReaction : null,
  };
}

function mergeMessage(messages: ChatMessage[], incoming: ChatMessage): ChatMessage[] {
  const byId = new Map(messages.map((message) => [message.id, message]));
  const existing = byId.get(incoming.id);
  byId.set(incoming.id, {
    ...existing,
    ...incoming,
    isMine: existing?.isMine || incoming.isMine,
    myReaction: incoming.myReaction ?? existing?.myReaction ?? null,
  });
  return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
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

function formatTime(value: string): string {
  return new Date(value).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function ChatPanel({
  roomId,
  username,
  guestId,
}: {
  roomId: string;
  username: string;
  guestId: string;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [reactingMessageId, setReactingMessageId] = useState("");
  const [activeReactionMessageId, setActiveReactionMessageId] = useState("");
  const [error, setError] = useState("");
  const messageListRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const holdTimerRef = useRef<number | null>(null);
  const messageCountRef = useRef(0);
  const shouldAutoScrollRef = useRef(true);

  useEffect(() => {
    if (!guestId) return;

    let cancelled = false;
    const key = process.env.NEXT_PUBLIC_PUSHER_KEY;
    const cluster = process.env.NEXT_PUBLIC_PUSHER_CLUSTER;

    if (!key || !cluster) {
      setError("Live chat is not configured.");
      setIsLoading(false);
      return;
    }

    const pusher = new Pusher(key, {
      cluster,
      channelAuthorization: {
        endpoint: "/api/pusher/auth",
        transport: "ajax",
        paramsProvider: () => ({ roomId, guestId, name: username }),
      },
    });
    const channelName = `private-room-${roomId}`;
    const channel = pusher.subscribe(channelName);
    channel.bind("new-message", (incoming: unknown) => {
      const message = readChatMessage(incoming);
      if (message) setMessages((current) => mergeMessage(current, message));
    });
    channel.bind("new-reaction", (incoming: unknown) => {
      if (
        !isRecord(incoming) ||
        typeof incoming.messageId !== "string" ||
        !Array.isArray(incoming.reactions)
      ) {
        return;
      }

      const reactions = readReactionCounts(incoming.reactions);
      setMessages((current) =>
        current.map((message) =>
          message.id === incoming.messageId ? { ...message, reactions } : message,
        ),
      );
    });
    const updateMessageProfile = (incoming: unknown) => {
      if (
        !isRecord(incoming) ||
        typeof incoming.userId !== "string" ||
        typeof incoming.name !== "string" ||
        (incoming.avatarUrl !== null && typeof incoming.avatarUrl !== "string")
      ) {
        return;
      }
      const { userId, name, avatarUrl } = incoming;
      setMessages((current) =>
        current.map((message) =>
          message.userId === userId
            ? {
                ...message,
                username: name,
                avatarUrl: typeof avatarUrl === "string" ? avatarUrl : null,
              }
            : message,
        ),
      );
    };
    channel.bind("profile-updated", updateMessageProfile);
    channel.bind("nickname-updated", updateMessageProfile);
    channel.bind("user-badge-updated", (incoming: unknown) => {
      if (
        !isRecord(incoming) ||
        typeof incoming.userId !== "string" ||
        (incoming.badgeType !== null && !isUserBadgeType(incoming.badgeType))
      ) {
        return;
      }

      setMessages((current) =>
        current.map((message) =>
          message.userId === incoming.userId
            ? {
                ...message,
                badgeType: isUserBadgeType(incoming.badgeType) ? incoming.badgeType : null,
              }
            : message,
        ),
      );
    });

    async function loadHistory() {
      try {
        const query = new URLSearchParams({ roomId, guestId });
        const response = await fetch(`/api/chat?${query.toString()}`);
        const payload: unknown = await readJsonResponse(response);
        if (!response.ok || !isRecord(payload) || !Array.isArray(payload.messages)) {
          const message =
            isRecord(payload) && typeof payload.error === "string"
              ? payload.error
              : "Could not load chat history.";
          throw new Error(message);
        }
        if (!cancelled) {
          const history: unknown[] = payload.messages;
          setMessages((current) =>
            history.reduce<ChatMessage[]>((all, item) => {
              const message = readChatMessage(item);
              return message ? mergeMessage(all, message) : all;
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
      pusher.unsubscribe(channelName);
      pusher.disconnect();
    };
  }, [guestId, roomId, username]);

  useEffect(() => {
    if (messages.length > messageCountRef.current && shouldAutoScrollRef.current) {
      const list = messageListRef.current;
      if (list) list.scrollTo({ top: list.scrollHeight, behavior: "smooth" });
    }
    messageCountRef.current = messages.length;
  }, [messages.length]);

  useEffect(
    () => () => {
      if (holdTimerRef.current !== null) window.clearTimeout(holdTimerRef.current);
    },
    [],
  );

  function openReactionPicker(messageId: string) {
    setActiveReactionMessageId((activeId) => activeId === messageId ? "" : messageId);
  }

  function startLongPress(event: ReactPointerEvent<HTMLElement>, messageId: string) {
    if (event.pointerType === "mouse") return;
    if (holdTimerRef.current !== null) window.clearTimeout(holdTimerRef.current);
    holdTimerRef.current = window.setTimeout(() => {
      setActiveReactionMessageId(messageId);
      holdTimerRef.current = null;
    }, 500);
  }

  function stopLongPress() {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }

  function handleMessageListScroll() {
    const list = messageListRef.current;
    if (!list) return;
    shouldAutoScrollRef.current =
      list.scrollHeight - list.scrollTop - list.clientHeight < 120;
  }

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
        body: JSON.stringify({ roomId, username, content, guestId }),
      });
      const payload = await readJsonResponse(response);
      if (!response.ok || !isRecord(payload) || !("message" in payload)) {
        const message = isRecord(payload) && typeof payload.error === "string"
          ? payload.error
          : "Could not send your message.";
        throw new Error(message);
      }

      const sentMessage = readChatMessage(payload.message);
      if (sentMessage) setMessages((current) => mergeMessage(current, sentMessage));
      setDraft("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not send your message.");
    } finally {
      setIsSending(false);
    }
  }

  async function toggleReaction(messageId: string, emoji: ReactionEmoji) {
    if (reactingMessageId) return;

    setReactingMessageId(messageId);
    setError("");
    try {
      const response = await fetch("/api/chat/reactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roomId, messageId, emoji, guestId }),
      });
      const payload = await readJsonResponse(response);
      if (
        !response.ok ||
        !isRecord(payload) ||
        payload.messageId !== messageId ||
        !Array.isArray(payload.reactions)
      ) {
        const message = isRecord(payload) && typeof payload.error === "string"
          ? payload.error
          : "Could not save your reaction.";
        throw new Error(message);
      }

      const reactions = readReactionCounts(payload.reactions);
      const myReaction = isReactionEmoji(payload.myReaction) ? payload.myReaction : null;
      setMessages((current) =>
        current.map((message) =>
          message.id === messageId ? { ...message, reactions, myReaction } : message,
        ),
      );
      setActiveReactionMessageId("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save your reaction.");
    } finally {
      setReactingMessageId("");
    }
  }

  return (
    <div className="relative flex h-full min-h-[340px] flex-col">
      <div
        ref={messageListRef}
        onScroll={handleMessageListScroll}
        className="relative z-10 flex min-h-0 flex-1 flex-col gap-3 overflow-x-hidden overflow-y-auto overscroll-contain px-3 py-4 sm:px-4"
      >
        {isLoading && messages.length === 0 && (
          <div className="flex flex-1 items-center justify-center gap-2 text-xs text-zinc-400">
            <LoaderCircle size={15} className="animate-spin text-amber-100" />
            Loading conversation…
          </div>
        )}
        {!isLoading && messages.length === 0 && (
          <div className="flex flex-1 flex-col items-center justify-center text-center">
            <span className="grid h-11 w-11 place-items-center rounded-full border border-amber-100/15 bg-amber-100/[.07] text-amber-100 shadow-[0_0_30px_rgba(225,189,112,.12)]">
              <Snowflake size={18} />
            </span>
            <p className="mt-3 text-sm font-medium text-zinc-200">Start the conversation</p>
            <p className="mt-1 text-[11px] text-zinc-500">Share a favorite moment with the room.</p>
          </div>
        )}
        {messages.map((message) => (
          <article
            key={message.id}
            className={`group relative flex shrink-0 flex-col px-1 py-1 ${message.isMine ? "items-end" : "items-start"}`}
          >
            {activeReactionMessageId === message.id && (
              <div
                role="group"
                aria-label="React to message"
                className={`absolute -top-9 z-30 flex items-center gap-1 rounded-full border border-white/10 bg-[#25272b] p-1 shadow-xl ${
                  message.isMine ? "right-1" : "left-1"
                }`}
              >
                {reactionOptions.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    disabled={reactingMessageId === message.id}
                    onClick={() => void toggleReaction(message.id, emoji)}
                    aria-label={`React with ${emoji}`}
                    className={`grid h-8 w-8 place-items-center rounded-full text-lg transition hover:scale-125 hover:bg-white/10 disabled:opacity-50 ${
                      message.myReaction === emoji ? "bg-white/10" : ""
                    }`}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )}
            {(!message.isMine || message.badgeType) && (
              <p className={`mb-1 flex max-w-[85%] items-center gap-1.5 truncate text-[10px] font-medium text-zinc-400 ${
                message.isMine ? "mr-2 justify-end" : "ml-2"
              }`}>
                <span className="truncate">{message.username}</span>
                <UserBadge badgeType={message.badgeType} />
              </p>
            )}
            <div className={`flex w-full items-end gap-2 ${message.isMine ? "flex-row-reverse" : ""}`}>
              {!message.isMine && (
                <span
                  role="img"
                  aria-label={`${message.username}'s profile picture`}
                  className="mb-1 grid h-7 w-7 shrink-0 place-items-center overflow-hidden rounded-full border border-white/10 bg-white/[.06] text-[10px] font-semibold text-zinc-300"
                  style={message.avatarUrl ? {
                    backgroundImage: `url("${message.avatarUrl}")`,
                    backgroundPosition: "center",
                    backgroundSize: "cover",
                  } : undefined}
                >
                  {!message.avatarUrl && message.username.slice(0, 1).toUpperCase()}
                </span>
              )}
              <div className="relative w-fit min-w-[4.5rem] max-w-[90%] sm:max-w-[86%]">
              <div
                onDoubleClick={() => openReactionPicker(message.id)}
                onPointerDown={(event) => startLongPress(event, message.id)}
                onPointerUp={stopLongPress}
                onPointerCancel={stopLongPress}
                onPointerLeave={stopLongPress}
                onContextMenu={(event) => {
                  event.preventDefault();
                  openReactionPicker(message.id);
                }}
                className={`relative rounded-2xl px-3.5 py-2.5 text-sm leading-5 shadow-sm ${
                  message.isMine
                    ? "rounded-br-md bg-[#1688ff] text-white shadow-blue-950/30"
                    : "rounded-bl-md border border-white/[.06] bg-[#2b2d31] text-zinc-100 shadow-black/20"
                }`}
              >
                <p className="whitespace-pre-wrap break-words">{message.content}</p>
                <time className={`mt-1 block whitespace-nowrap text-right text-[9px] ${message.isMine ? "text-blue-100/75" : "text-zinc-400"}`}>
                  {formatTime(message.createdAt)}
                </time>
                </div>
              </div>
              <button
                type="button"
                onClick={() => openReactionPicker(message.id)}
                aria-label={`Add a reaction to ${message.username}'s message`}
                className={`absolute -top-2 hidden h-7 w-7 place-items-center rounded-full border border-white/10 bg-[#202226] text-zinc-300 shadow-lg transition hover:text-white group-hover:grid focus:grid ${
                  message.isMine ? "-left-8" : "-right-8"
                }`}
              >
                <SmilePlus size={14} />
              </button>
            </div>
            {message.reactions.length > 0 && (
              <div className={`mt-1 flex flex-wrap gap-1 ${message.isMine ? "justify-end" : "justify-start"}`}>
                {message.reactions.map(({ emoji, count }) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => void toggleReaction(message.id, emoji)}
                    disabled={reactingMessageId === message.id}
                    aria-label={`${emoji} reaction, ${count} ${count === 1 ? "person" : "people"}`}
                    aria-pressed={message.myReaction === emoji}
                    className={`inline-flex min-h-7 items-center gap-1 rounded-full border px-2 py-0.5 text-xs shadow-sm transition hover:scale-105 disabled:opacity-50 ${
                      message.myReaction === emoji
                        ? "border-sky-300/50 bg-sky-400/15 text-sky-100"
                        : "border-white/10 bg-[#202226] text-zinc-200"
                    }`}
                  >
                    <span>{emoji}</span>
                    <span className="text-[10px]">{count}</span>
                  </button>
                ))}
              </div>
            )}
          </article>
        ))}
        <div ref={bottomRef} />
      </div>

      <div className="relative z-10 border-t border-white/[.08] p-3">
        {error && <p role="alert" className="mb-2 text-xs text-rose-300">{error}</p>}
        <form onSubmit={sendMessage} className="flex items-center gap-2 rounded-2xl border border-white/[.12] bg-[#17191d]/95 p-1.5 shadow-inner shadow-black/30 transition focus-within:border-sky-300/40 focus-within:ring-2 focus-within:ring-sky-300/[.08]">
          <label htmlFor="chat-message" className="sr-only">Message the room</label>
          <input
            id="chat-message"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            maxLength={500}
            placeholder="iMessage"
            className="min-w-0 flex-1 bg-transparent px-3 py-2 text-sm text-white outline-none placeholder:text-zinc-500"
          />
          <button
            type="submit"
            disabled={!draft.trim() || isSending}
            aria-label="Send message"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#1688ff] text-white shadow-sm shadow-blue-950/40 transition hover:scale-105 hover:bg-[#3298ff] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isSending ? <LoaderCircle size={16} className="animate-spin" /> : <Send size={15} />}
          </button>
        </form>
        <p className="mt-2 text-center text-[10px] text-zinc-600">Double-click or press and hold a message to react</p>
      </div>
    </div>
  );
}
