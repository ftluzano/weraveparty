"use client";

import { SignInButton } from "@clerk/nextjs";
import Pusher, { type Channel } from "pusher-js";
import {
  ImagePlus,
  LoaderCircle,
  MessageSquareReply,
  Pin,
  Send,
  SmilePlus,
  Snowflake,
  X,
} from "lucide-react";
import Image from "next/image";
import {
  ChangeEvent,
  FormEvent,
  PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { UserBadge } from "@/components/user-badge";
import { isUserBadgeType, type UserBadgeType } from "@/lib/badge-types";
import { isRecord } from "@/lib/validation";

const reactionOptions = ["👍", "❤️", "😂", "😮", "😢", "🎉"] as const;
type ReactionEmoji = (typeof reactionOptions)[number];

type ReactionCount = {
  emoji: ReactionEmoji;
  count: number;
};

type ReplyPreview = {
  id: string;
  username: string;
  content: string;
  hasImage: boolean;
};

type ChatMessage = {
  id: string;
  userId: string;
  username: string;
  avatarUrl: string | null;
  badgeType: UserBadgeType | null;
  content: string;
  imageUrl: string | null;
  createdAt: string;
  isMine: boolean;
  reactions: ReactionCount[];
  myReaction: ReactionEmoji | null;
  replyTo: ReplyPreview | null;
  isPinned: boolean;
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

function readReplyPreview(value: unknown): ReplyPreview | null {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.username !== "string" ||
    typeof value.content !== "string" ||
    typeof value.hasImage !== "boolean"
  ) {
    return null;
  }
  return {
    id: value.id,
    username: value.username,
    content: value.content,
    hasImage: value.hasImage,
  };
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
    (value.imageUrl !== undefined && value.imageUrl !== null && typeof value.imageUrl !== "string") ||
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
    imageUrl: typeof value.imageUrl === "string" ? value.imageUrl : null,
    createdAt: value.createdAt,
    isMine: typeof value.isMine === "boolean" ? value.isMine : false,
    reactions: readReactionCounts(value.reactions),
    myReaction: isReactionEmoji(value.myReaction) ? value.myReaction : null,
    replyTo: readReplyPreview(value.replyTo),
    isPinned: value.isPinned === true,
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
  isHost,
  canChat,
  onNowWatchingChange,
}: {
  roomId: string;
  username: string;
  isHost: boolean;
  canChat: boolean;
  onNowWatchingChange: (title: string | null) => void;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [selectedImage, setSelectedImage] = useState<File | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [viewingImageUrl, setViewingImageUrl] = useState<string | null>(null);
  const [replyTarget, setReplyTarget] = useState<ChatMessage | null>(null);
  const [typingUsers, setTypingUsers] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [reactingMessageId, setReactingMessageId] = useState("");
  const [pinningMessageId, setPinningMessageId] = useState("");
  const [activeReactionMessageId, setActiveReactionMessageId] = useState("");
  const [error, setError] = useState("");
  const messageListRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const messageInputRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const holdTimerRef = useRef<number | null>(null);
  const typingChannelRef = useRef<Channel | null>(null);
  const typingTimeoutsRef = useRef(new Map<string, number>());
  const lastTypingSentAtRef = useRef(0);
  const messageCountRef = useRef(0);
  const newMessageIdsRef = useRef(new Set<string>());
  const shouldAutoScrollRef = useRef(true);
  const usernameRef = useRef(username);
  usernameRef.current = username;

  useEffect(() => {
    let cancelled = false;
    const typingTimeouts = typingTimeoutsRef.current;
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
        paramsProvider: () => ({ roomId, name: usernameRef.current }),
      },
    });
    const channelName = `private-room-${roomId}`;
    const channel = pusher.subscribe(channelName);
    typingChannelRef.current = channel;
    channel.bind("new-message", (incoming: unknown) => {
      const message = readChatMessage(incoming);
      if (message) {
        newMessageIdsRef.current.add(message.id);
        setMessages((current) => mergeMessage(current, message));
      }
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
    channel.bind("message-pin-updated", (incoming: unknown) => {
      if (
        !isRecord(incoming) ||
        typeof incoming.messageId !== "string" ||
        typeof incoming.pinned !== "boolean"
      ) {
        return;
      }
      const { messageId, pinned } = incoming;
      setMessages((current) =>
        current.map((message) =>
          message.id === messageId
            ? { ...message, isPinned: pinned }
            : message,
        ),
      );
    });
    channel.bind("now-watching-updated", (incoming: unknown) => {
      if (
        !isRecord(incoming) ||
        (incoming.title !== null && typeof incoming.title !== "string")
      ) {
        return;
      }
      onNowWatchingChange(incoming.title);
    });
    channel.bind("client-typing", (incoming: unknown) => {
      if (!isRecord(incoming) || typeof incoming.username !== "string") return;
      const typingUsername = incoming.username.trim().slice(0, 40);
      if (!typingUsername || typingUsername === usernameRef.current) return;

      const previousTimeout = typingTimeouts.get(typingUsername);
      if (previousTimeout !== undefined) window.clearTimeout(previousTimeout);
      setTypingUsers((current) =>
        current.includes(typingUsername) ? current : [...current, typingUsername],
      );
      const timeout = window.setTimeout(() => {
        typingTimeouts.delete(typingUsername);
        setTypingUsers((current) => current.filter((name) => name !== typingUsername));
      }, 3500);
      typingTimeouts.set(typingUsername, timeout);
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
        const query = new URLSearchParams({ roomId });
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
      typingChannelRef.current = null;
      for (const timeout of typingTimeouts.values()) window.clearTimeout(timeout);
      typingTimeouts.clear();
      channel.unbind_all();
      pusher.unsubscribe(channelName);
      pusher.disconnect();
    };
  }, [onNowWatchingChange, roomId]);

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

  useEffect(
    () => () => {
      if (imagePreviewUrl) URL.revokeObjectURL(imagePreviewUrl);
    },
    [imagePreviewUrl],
  );

  useEffect(() => {
    if (!viewingImageUrl) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setViewingImageUrl(null);
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [viewingImageUrl]);

  function openReactionPicker(messageId: string) {
    if (!canChat) return;
    setActiveReactionMessageId((activeId) => activeId === messageId ? "" : messageId);
  }

  function startLongPress(event: ReactPointerEvent<HTMLElement>, messageId: string) {
    if (!canChat || event.pointerType === "mouse") return;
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

  function updateDraft(value: string) {
    setDraft(value);
    if (!value.trim() || Date.now() - lastTypingSentAtRef.current < 1500) return;
    if (typingChannelRef.current?.trigger("client-typing", { username })) {
      lastTypingSentAtRef.current = Date.now();
    }
  }

  function replyToMessage(message: ChatMessage) {
    setReplyTarget(message);
    window.requestAnimationFrame(() => messageInputRef.current?.focus());
  }

  function scrollToMessage(messageId: string) {
    document.getElementById(`chat-message-${messageId}`)?.scrollIntoView({
      behavior: "smooth",
      block: "center",
    });
  }

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canChat) return;
    const content = draft.trim();
    if ((!content && !selectedImage) || isSending) return;

    setIsSending(true);
    setError("");
    try {
      const formData = new FormData();
      formData.set("roomId", roomId);
      formData.set("username", username);
      formData.set("content", content);
      if (replyTarget) formData.set("replyToMessageId", replyTarget.id);
      if (selectedImage) formData.set("image", selectedImage);

      const response = await fetch("/api/chat", {
        method: "POST",
        body: formData,
      });
      const payload = await readJsonResponse(response);
      if (!response.ok || !isRecord(payload) || !("message" in payload)) {
        const message = isRecord(payload) && typeof payload.error === "string"
          ? payload.error
          : "Could not send your message.";
        throw new Error(message);
      }

      const sentMessage = readChatMessage(payload.message);
      if (sentMessage) {
        newMessageIdsRef.current.add(sentMessage.id);
        setMessages((current) => mergeMessage(current, sentMessage));
      }
      setDraft("");
      setReplyTarget(null);
      setSelectedImage(null);
      setImagePreviewUrl(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not send your message.");
    } finally {
      setIsSending(false);
    }
  }

  function chooseImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!canChat || !file) return;
    if (file.size > 5 * 1024 * 1024) {
      setError("Images must be 5 MB or smaller.");
      return;
    }
    if (file.type && !["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.type)) {
      setError("Choose a JPEG, PNG, WebP, or GIF image.");
      return;
    }

    setError("");
    setSelectedImage(file);
    setImagePreviewUrl(URL.createObjectURL(file));
  }

  function removeSelectedImage() {
    setSelectedImage(null);
    setImagePreviewUrl(null);
  }

  async function toggleReaction(messageId: string, emoji: ReactionEmoji) {
    if (!canChat || reactingMessageId) return;

    setReactingMessageId(messageId);
    setError("");
    try {
      const response = await fetch("/api/chat/reactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roomId, messageId, emoji }),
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

  async function togglePin(message: ChatMessage) {
    if (!isHost || pinningMessageId) return;

    const pinned = !message.isPinned;
    setPinningMessageId(message.id);
    setError("");
    try {
      const response = await fetch("/api/chat/pins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roomId, messageId: message.id, pinned }),
      });
      const payload = await readJsonResponse(response);
      if (
        !response.ok ||
        !isRecord(payload) ||
        payload.messageId !== message.id ||
        payload.pinned !== pinned
      ) {
        const messageText = isRecord(payload) && typeof payload.error === "string"
          ? payload.error
          : "Could not update the pinned message.";
        throw new Error(messageText);
      }
      setMessages((current) =>
        current.map((item) =>
          item.id === message.id ? { ...item, isPinned: pinned } : item,
        ),
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update the pinned message.");
    } finally {
      setPinningMessageId("");
    }
  }

  const pinnedMessages = messages.filter((message) => message.isPinned);

  return (
    <div className="relative flex h-full min-h-0 flex-col lg:min-h-[340px]">
      <div
        ref={messageListRef}
        onScroll={handleMessageListScroll}
        className="relative z-10 flex min-h-0 flex-1 flex-col gap-3 overflow-x-hidden overflow-y-auto overscroll-contain px-3 py-4 sm:px-4"
      >
        {pinnedMessages.length > 0 && (
          <div className="sticky top-0 z-20 -mx-1 flex max-w-full items-center gap-2 overflow-x-auto rounded-xl border border-amber-100/15 bg-[#111713]/95 p-2 shadow-lg backdrop-blur">
            <Pin size={14} className="shrink-0 text-amber-200" />
            <div className="flex min-w-0 items-center gap-2">
              {pinnedMessages.map((message) => (
                <button
                  key={message.id}
                  type="button"
                  onClick={() => scrollToMessage(message.id)}
                  className="max-w-48 shrink-0 rounded-lg bg-white/[.05] px-2.5 py-1.5 text-left text-[10px] text-zinc-300 transition hover:bg-white/10"
                  title={`Pinned by host: ${message.username}`}
                >
                  <span className="mr-1 font-semibold text-amber-100">{message.username}</span>
                  <span className="truncate">{message.content || (message.imageUrl ? "Photo" : "Message")}</span>
                </button>
              ))}
            </div>
          </div>
        )}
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
        {messages.map((message) => {
          const imageUrl = message.imageUrl ?? "";
          return (
          <article
            key={message.id}
            id={`chat-message-${message.id}`}
            onAnimationEnd={(event) => {
              if (event.target === event.currentTarget) newMessageIdsRef.current.delete(message.id);
            }}
            className={`group relative flex shrink-0 flex-col px-1 py-1 ${
              message.isMine ? "items-end" : "items-start"
            } ${newMessageIdsRef.current.has(message.id) ? "chat-message-pop" : ""}`}
          >
            {activeReactionMessageId === message.id && (
              <div
                role="group"
                aria-label="React to message"
                className={`chat-reaction-picker mb-1 flex max-w-full items-center gap-1 rounded-full border border-zinc-200 bg-white/95 p-1 shadow-xl shadow-black/20 ${
                  message.isMine ? "self-end" : "self-start"
                }`}
              >
                {reactionOptions.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    disabled={reactingMessageId === message.id}
                    onClick={() => void toggleReaction(message.id, emoji)}
                    aria-label={`React with ${emoji}`}
                    className={`grid h-8 w-8 place-items-center rounded-full text-lg transition hover:scale-125 hover:bg-zinc-100 disabled:opacity-50 ${
                      message.myReaction === emoji ? "bg-pink-100" : ""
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
              <div className={`relative w-fit min-w-[4.5rem] max-w-[90%] sm:max-w-[86%] ${
                message.reactions.length > 0 ? "mt-3" : ""
              }`}>
                {message.reactions.length > 0 && (
                  <div className={`absolute -top-3 z-10 flex max-w-[94%] flex-wrap gap-1 ${
                    message.isMine ? "right-2 justify-end" : "left-2"
                  }`}>
                    {message.reactions.map(({ emoji, count }) => (
                      <button
                        key={`${emoji}-${count}`}
                        type="button"
                        onClick={() => void toggleReaction(message.id, emoji)}
                        disabled={!canChat || reactingMessageId === message.id}
                        aria-label={`${emoji} reaction, ${count} ${count === 1 ? "person" : "people"}`}
                        aria-pressed={message.myReaction === emoji}
                        className={`chat-reaction-pop inline-flex h-7 min-w-7 items-center justify-center gap-1 rounded-full border px-2 text-xs shadow-lg shadow-black/20 transition hover:scale-110 active:scale-95 disabled:opacity-50 ${
                          message.myReaction === emoji
                            ? "border-sky-300 bg-sky-500 text-white"
                            : "border-white bg-white text-zinc-700"
                        }`}
                      >
                        <span>{emoji}</span>
                        <span className="text-[10px] font-semibold">{count}</span>
                      </button>
                    ))}
                  </div>
                )}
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
                  className={`relative rounded-[1.35rem] px-4 py-3 text-sm font-medium leading-5 shadow-sm shadow-black/10 ${
                    message.isMine
                      ? "rounded-br-md bg-[#dce6ff] text-[#18243d]"
                      : "rounded-bl-md border border-white/70 bg-[#f0eff4] text-[#25232b]"
                  }`}
                >
                  {message.replyTo && (
                    <button
                      type="button"
                      onClick={() => {
                        if (message.replyTo) scrollToMessage(message.replyTo.id);
                      }}
                      className="mb-2 block w-full rounded-lg border-l-2 border-current/30 bg-black/[.06] px-2.5 py-1.5 text-left"
                    >
                      <span className="block truncate text-[10px] font-semibold opacity-75">
                        {message.replyTo.username}
                      </span>
                      <span className="block truncate text-xs opacity-70">
                        {message.replyTo.content || (message.replyTo.hasImage ? "Photo" : "Message")}
                      </span>
                    </button>
                  )}
                  {message.imageUrl && (
                    <button
                      type="button"
                      onClick={() => setViewingImageUrl(imageUrl)}
                      aria-label={`View ${message.username}'s image at full size`}
                      className="mb-1 block max-w-full overflow-hidden rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                    >
                      <Image
                        src={imageUrl}
                        alt={`Image shared by ${message.username}`}
                        width={640}
                        height={480}
                        unoptimized
                        className="h-auto max-h-64 w-auto max-w-full rounded-xl object-contain"
                      />
                    </button>
                  )}
                  {message.content && <p className="whitespace-pre-wrap break-words">{message.content}</p>}
                  <time className="mt-1 block whitespace-nowrap text-right text-[9px] text-zinc-500">
                    {formatTime(message.createdAt)}
                  </time>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100">
                {canChat && (
                  <>
                    <button
                      type="button"
                      onClick={() => openReactionPicker(message.id)}
                      aria-label={`Add a reaction to ${message.username}'s message`}
                      className="grid h-7 w-7 place-items-center rounded-full border border-white/15 bg-white/10 text-zinc-300 shadow-lg transition hover:bg-white/20 hover:text-white"
                    >
                      <SmilePlus size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => replyToMessage(message)}
                      aria-label={`Reply to ${message.username}`}
                      className="grid h-7 w-7 place-items-center rounded-full border border-white/15 bg-white/10 text-zinc-300 shadow-lg transition hover:bg-white/20 hover:text-white"
                    >
                      <MessageSquareReply size={14} />
                    </button>
                  </>
                )}
                {isHost && (
                  <button
                    type="button"
                    onClick={() => void togglePin(message)}
                    disabled={pinningMessageId !== ""}
                    aria-label={`${message.isPinned ? "Unpin" : "Pin"} ${message.username}'s message`}
                    aria-pressed={message.isPinned}
                    className={`grid h-7 w-7 place-items-center rounded-full border border-white/15 bg-white/10 shadow-lg transition hover:bg-white/20 disabled:opacity-50 ${
                      message.isPinned ? "text-amber-200" : "text-zinc-300 hover:text-white"
                    }`}
                  >
                    {pinningMessageId === message.id
                      ? <LoaderCircle size={13} className="animate-spin" />
                      : <Pin size={13} />}
                  </button>
                )}
              </div>
            </div>
          </article>
          );
        })}
        <div ref={bottomRef} />
      </div>

      <div className="relative z-10 border-t border-white/[.08] p-3">
        {error && <p role="alert" className="mb-2 text-xs text-rose-300">{error}</p>}
        {canChat && selectedImage && imagePreviewUrl && (
          <div className="mb-2 flex items-center gap-2 rounded-xl border border-white/10 bg-[#17191d]/90 p-2">
            <Image
              src={imagePreviewUrl}
              alt="Selected image preview"
              width={48}
              height={48}
              unoptimized
              className="h-12 w-12 rounded-lg object-cover"
            />
            <span className="min-w-0 flex-1 truncate text-xs text-zinc-300">{selectedImage.name}</span>
            <button
              type="button"
              onClick={removeSelectedImage}
              aria-label="Remove attached image"
              className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-zinc-400 hover:bg-white/10 hover:text-white"
            >
              <X size={15} />
            </button>
          </div>
        )}
        {canChat && replyTarget && (
          <div className="mb-2 flex items-center gap-2 rounded-xl border border-sky-200/10 bg-[#17191d]/90 p-2">
            <MessageSquareReply size={15} className="shrink-0 text-sky-200" />
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-semibold text-sky-100">Replying to {replyTarget.username}</p>
              <p className="truncate text-xs text-zinc-400">
                {replyTarget.content || (replyTarget.imageUrl ? "Photo" : "Message")}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setReplyTarget(null)}
              aria-label="Cancel reply"
              className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-zinc-400 hover:bg-white/10 hover:text-white"
            >
              <X size={15} />
            </button>
          </div>
        )}
        {canChat && typingUsers.length > 0 && (
          <p aria-live="polite" className="mb-2 min-h-4 truncate text-[10px] text-zinc-400">
            {typingUsers.join(", ")} {typingUsers.length === 1 ? "is" : "are"} typing…
          </p>
        )}
        {canChat ? (
          <>
            <form onSubmit={sendMessage} className="flex items-center gap-2 rounded-2xl border border-white/[.12] bg-[#17191d]/95 p-1.5 shadow-inner shadow-black/30 transition focus-within:border-sky-300/40 focus-within:ring-2 focus-within:ring-sky-300/[.08]">
              <input
                ref={imageInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                onChange={chooseImage}
                className="sr-only"
                aria-label="Choose an image to send"
              />
              <button
                type="button"
                onClick={() => imageInputRef.current?.click()}
                disabled={isSending}
                aria-label="Attach image"
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-zinc-400 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
              >
                <ImagePlus size={17} />
              </button>
              <label htmlFor="chat-message" className="sr-only">Message the room</label>
              <input
                id="chat-message"
                ref={messageInputRef}
                value={draft}
                onChange={(event) => updateDraft(event.target.value)}
                maxLength={500}
                placeholder="Wmessage"
                className="min-w-0 flex-1 bg-transparent px-3 py-2 text-sm text-white outline-none placeholder:text-zinc-500"
              />
              <button
                type="submit"
                disabled={(!draft.trim() && !selectedImage) || isSending}
                aria-label="Send message"
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#1688ff] text-white shadow-sm shadow-blue-950/40 transition hover:scale-105 hover:bg-[#3298ff] disabled:cursor-not-allowed disabled:opacity-40"
              >
                {isSending ? <LoaderCircle size={16} className="animate-spin" /> : <Send size={15} />}
              </button>
            </form>
            <p className="mt-2 text-center text-[10px] text-zinc-600">Double-click or press and hold a message to react</p>
          </>
        ) : (
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/[.12] bg-[#17191d]/95 p-3">
            <span className="text-xs text-zinc-400">Sign in to send messages and reactions.</span>
            <SignInButton mode="modal">
              <button className="shrink-0 rounded-lg bg-[#1688ff] px-3 py-2 text-xs font-semibold text-white transition hover:bg-[#3298ff]">
                Sign in
              </button>
            </SignInButton>
          </div>
        )}
      </div>
      {viewingImageUrl && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Full-size chat image"
          className="fixed inset-0 z-[10000] grid place-items-center bg-black/90 p-4 backdrop-blur-sm"
        >
          <button
            type="button"
            onClick={() => setViewingImageUrl(null)}
            aria-label="Close image viewer"
            className="absolute inset-0 cursor-default"
          />
          <button
            type="button"
            onClick={() => setViewingImageUrl(null)}
            aria-label="Close image viewer"
            className="absolute right-4 top-4 z-10 grid h-10 w-10 place-items-center rounded-full border border-white/15 bg-black/60 text-white hover:bg-white/15"
          >
            <X size={20} />
          </button>
          <Image
            src={viewingImageUrl}
            alt="Full-size chat image"
            width={1920}
            height={1200}
            unoptimized
            className="relative z-10 h-auto max-h-[90dvh] w-auto max-w-[94vw] rounded-lg object-contain shadow-2xl"
          />
        </div>,
        document.body,
      )}
    </div>
  );
}
