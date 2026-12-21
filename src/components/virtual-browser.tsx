"use client";

import Hyperbeam from "@hyperbeam/web";
import { Copy, Expand, LoaderCircle, Mail, Minimize2, MousePointer2, PictureInPicture2, RefreshCw, Volume2, VolumeX } from "lucide-react";
import {
  FormEvent,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  WheelEvent as ReactWheelEvent,
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";

export type VirtualBrowserHandle = {
  toggleFullscreen: () => void;
};

type RoomDetails = {
  id: string;
  name: string;
  embedUrl: string;
  adminToken?: string;
};

type PictureInPictureTrackType = "audio" | "video";
const MAX_NOW_WATCHING_LENGTH = 160;

function getNowWatchingTitle(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const title = value
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NOW_WATCHING_LENGTH);
  return title && !/^(?:new tab|google|about:blank)$/i.test(title) ? title : null;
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

async function setBrowserControl(
  roomId: string,
  browserUserId: string,
  enabled: boolean,
  memberId?: string,
): Promise<void> {
  const response = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/control`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId: browserUserId, enabled, ...(memberId ? { memberId } : {}) }),
  });
  const payload = await readJsonResponse(response);
  const message =
    payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string"
      ? payload.error
      : "Could not update browser control.";

  if (!response.ok) {
    throw new Error(message);
  }
}

type VirtualBrowserProps = {
  room: RoomDetails;
  onBrowserUserId: (userId: string) => void;
  onNowWatchingChange?: (title: string | null) => void;
  onFullscreenChange?: (isFullscreen: boolean) => void;
};

export const VirtualBrowser = forwardRef<VirtualBrowserHandle, VirtualBrowserProps>(
  function VirtualBrowser({ room, onBrowserUserId, onNowWatchingChange, onFullscreenChange }, ref) {
  const containerRef = useRef<HTMLDivElement>(null);
  const clientRef = useRef<Awaited<ReturnType<typeof Hyperbeam>> | null>(null);
  const pictureInPictureVideoRef = useRef<HTMLVideoElement>(null);
  const pictureInPictureStreamRef = useRef<MediaStream | null>(null);
  const pictureInPictureTracksRef = useRef<Partial<Record<PictureInPictureTrackType, MediaStreamTrack>>>({});
  const remotePointerRef = useRef<HTMLDivElement>(null);
  const [isReady, setIsReady] = useState(false);
  const [connectionState, setConnectionState] = useState<"connecting" | "playing" | "reconnecting" | "failed">("connecting");
  const [browserError, setBrowserError] = useState("");
  const [connectionAttempt, setConnectionAttempt] = useState(0);
  const [hasPictureInPictureVideo, setHasPictureInPictureVideo] = useState(false);
  const [hasPictureInPictureAudio, setHasPictureInPictureAudio] = useState(false);
  const [isSharedAudioMuted, setIsSharedAudioMuted] = useState(true);
  const [isPictureInPicture, setIsPictureInPicture] = useState(false);
  const [supportsPictureInPicture, setSupportsPictureInPicture] = useState(false);
  const [pictureInPictureError, setPictureInPictureError] = useState("");
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
  const [isFallbackFullscreen, setIsFallbackFullscreen] = useState(false);
  const [isHostControlReady, setIsHostControlReady] = useState(false);
  const [isGrantingHostControl, setIsGrantingHostControl] = useState(false);
  const [hostControlError, setHostControlError] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [showEmailInvite, setShowEmailInvite] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteStatus, setInviteStatus] = useState("");
  const [inviteError, setInviteError] = useState("");
  const [isSendingInvite, setIsSendingInvite] = useState(false);
  const browserStageRef = useRef<HTMLDivElement>(null);
  const isFullscreen = isNativeFullscreen || isFallbackFullscreen;

  const playPictureInPictureStream = useCallback((withAudio: boolean) => {
    const video = pictureInPictureVideoRef.current;
    if (!video) return;

    video.muted = !withAudio;
    if (withAudio && clientRef.current) clientRef.current.volume = 0;
    void video.play().then(() => {
      setPictureInPictureError("");
      if (withAudio) setIsSharedAudioMuted(false);
      else if (!pictureInPictureTracksRef.current.audio) setIsSharedAudioMuted(true);
    }).catch((reason: unknown) => {
      if (withAudio && reason instanceof Error && reason.name === "NotAllowedError") {
        video.muted = true;
        setIsSharedAudioMuted(true);
        void video.play().catch((mutedReason: unknown) => {
          console.error("Could not start the picture-in-picture video.", {
            errorType: mutedReason instanceof Error ? mutedReason.name : "UnknownError",
          });
          setPictureInPictureError("The PiP video could not start. Try again once the shared browser is playing.");
        });
        return;
      }
      console.error("Could not start the picture-in-picture video.", {
        errorType: reason instanceof Error ? reason.name : "UnknownError",
      });
      setPictureInPictureError("The PiP video could not start. Try again once the shared browser is playing.");
    });
  }, []);

  const attachPictureInPictureTrack = useCallback((type: PictureInPictureTrackType, track: MediaStreamTrack) => {
    const stream = pictureInPictureStreamRef.current ?? new MediaStream();
    pictureInPictureStreamRef.current = stream;
    const previousTrack = pictureInPictureTracksRef.current[type];
    if (previousTrack) stream.removeTrack(previousTrack);
    pictureInPictureTracksRef.current[type] = track;
    stream.addTrack(track);

    const video = pictureInPictureVideoRef.current;
    if (video && video.srcObject !== stream) video.srcObject = stream;
    if (type === "video") {
      setHasPictureInPictureVideo(true);
    } else {
      setHasPictureInPictureAudio(true);
      if (clientRef.current) clientRef.current.volume = 0;
    }
    if (video && pictureInPictureTracksRef.current.video) {
      playPictureInPictureStream(Boolean(pictureInPictureTracksRef.current.audio));
    }

    track.addEventListener("ended", () => {
      if (pictureInPictureTracksRef.current[type] !== track) return;
      stream.removeTrack(track);
      delete pictureInPictureTracksRef.current[type];
      if (type === "video") setHasPictureInPictureVideo(false);
      if (type === "audio") {
        setHasPictureInPictureAudio(false);
        setIsSharedAudioMuted(true);
      }
    }, { once: true });
  }, [playPictureInPictureStream]);

  useEffect(() => {
    setSupportsPictureInPicture(document.pictureInPictureEnabled);
  }, []);

  useEffect(() => {
    const video = pictureInPictureVideoRef.current;
    if (!video) return;

    function handlePictureInPictureExit() {
      setIsPictureInPicture(false);
    }

    video.addEventListener("leavepictureinpicture", handlePictureInPictureExit);
    return () => video.removeEventListener("leavepictureinpicture", handlePictureInPictureExit);
  }, []);

  useEffect(() => {
    function syncFullscreenState() {
      const stage = browserStageRef.current;
      const fullscreenElement = document.fullscreenElement;
      setIsNativeFullscreen(Boolean(stage && fullscreenElement && stage.contains(fullscreenElement)));
    }

    document.addEventListener("fullscreenchange", syncFullscreenState);
    return () => document.removeEventListener("fullscreenchange", syncFullscreenState);
  }, []);

  useEffect(() => {
    onFullscreenChange?.(isFullscreen);
  }, [isFullscreen, onFullscreenChange]);

  useEffect(() => {
    if (!isFallbackFullscreen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [isFallbackFullscreen]);

  useEffect(() => {
    let disposed = false;
    let activeTabListenerAttached = false;
    let updatedTabListenerAttached = false;
    let titleSyncTimeout: number | null = null;
    let titleSyncPromise: Promise<void> = Promise.resolve();
    let lastPublishedTitle: string | null | undefined;
    let tabTrackingClient: Awaited<ReturnType<typeof Hyperbeam>> | null = null;
    const currentContainer = containerRef.current;
    if (!currentContainer) return;
    const container: HTMLDivElement = currentContainer;
    const pictureInPictureVideo = pictureInPictureVideoRef.current;

    async function syncNowWatchingTitle(client: Awaited<ReturnType<typeof Hyperbeam>>) {
      try {
        const tabs = await client.tabs.query({ active: true });
        const activeTab = tabs.find((tab) => tab.active);
        const title = getNowWatchingTitle(activeTab?.title);
        if (disposed || title === lastPublishedTitle) return;

        const response = await fetch(`/api/rooms/${encodeURIComponent(room.id)}/now-watching`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title }),
        });
        const payload = await readJsonResponse(response);
        if (!response.ok) {
          const message = payload && typeof payload === "object" && "error" in payload &&
            typeof payload.error === "string"
            ? payload.error
            : "Could not update the room's now-watching title.";
          throw new Error(message);
        }
        if (
          !payload ||
          typeof payload !== "object" ||
          !("nowWatching" in payload) ||
          (payload.nowWatching !== null && typeof payload.nowWatching !== "string")
        ) {
          throw new Error("The server returned an invalid now-watching response.");
        }
        onNowWatchingChange?.(payload.nowWatching);
        lastPublishedTitle = title;
      } catch (reason) {
        if (!disposed) {
          console.error("Could not detect the active browser tab title.", {
            errorType: reason instanceof Error ? reason.name : "UnknownError",
          });
        }
      }
    }

    function scheduleNowWatchingSync(client: Awaited<ReturnType<typeof Hyperbeam>>, delay = 500) {
      if (disposed) return;
      if (titleSyncTimeout !== null) window.clearTimeout(titleSyncTimeout);
      titleSyncTimeout = window.setTimeout(() => {
        titleSyncTimeout = null;
        titleSyncPromise = titleSyncPromise.then(() => syncNowWatchingTitle(client));
      }, delay);
    }

    const handleTabActivated = () => {
      if (tabTrackingClient) scheduleNowWatchingSync(tabTrackingClient);
    };
    const handleTabUpdated = (
      _tabId: number,
      changeInfo: { title?: string },
      tab: { active?: boolean },
    ) => {
      if (tab.active && changeInfo.title !== undefined && tabTrackingClient) {
        scheduleNowWatchingSync(tabTrackingClient);
      }
    };

    function removeTabListeners(client: Awaited<ReturnType<typeof Hyperbeam>>) {
      if (activeTabListenerAttached) {
        void client.tabs.onActivated.removeListener(handleTabActivated).catch((reason: unknown) => {
          console.error("Could not remove the Hyperbeam active-tab listener.", {
            errorType: reason instanceof Error ? reason.name : "UnknownError",
          });
        });
        activeTabListenerAttached = false;
      }
      if (updatedTabListenerAttached) {
        void client.tabs.onUpdated.removeListener(handleTabUpdated).catch((reason: unknown) => {
          console.error("Could not remove the Hyperbeam tab-title listener.", {
            errorType: reason instanceof Error ? reason.name : "UnknownError",
          });
        });
        updatedTabListenerAttached = false;
      }
    }

    async function connect() {
      try {
        const client = await Hyperbeam(container, room.embedUrl, {
          ...(room.adminToken ? { adminToken: room.adminToken } : {}),
          delegateKeyboard: false,
          videoTrackCb: (track) => {
            if (!disposed) attachPictureInPictureTrack("video", track);
          },
          audioTrackCb: (track) => {
            if (!disposed) attachPictureInPictureTrack("audio", track);
          },
          onConnectionStateChange: ({ state }) => {
            if (disposed) return;
            setConnectionState(state);
            if (state === "playing") setBrowserError("");
          },
          onDisconnect: ({ type }) => {
            if (disposed) return;
            setConnectionState("failed");
            setBrowserError(
              type === "kicked"
                ? "You were disconnected from the shared browser."
                : "The shared browser session ended. Try reconnecting.",
            );
          },
        });
        if (disposed) {
          client.destroy();
          return;
        }
        clientRef.current = client;
        if (pictureInPictureTracksRef.current.audio) client.volume = 0;
        onBrowserUserId(client.userId);

        if (room.adminToken) {
          tabTrackingClient = client;
          scheduleNowWatchingSync(client, 0);
          void (async () => {
            try {
              await client.tabs.onActivated.addListener(handleTabActivated);
              if (disposed) {
                await client.tabs.onActivated.removeListener(handleTabActivated);
                return;
              }
              activeTabListenerAttached = true;

              await client.tabs.onUpdated.addListener(handleTabUpdated);
              if (disposed) {
                await client.tabs.onUpdated.removeListener(handleTabUpdated);
                return;
              }
              updatedTabListenerAttached = true;
              scheduleNowWatchingSync(client);
            } catch (reason) {
              if (!disposed) {
                console.error("Could not monitor the active Hyperbeam tab.", {
                  errorType: reason instanceof Error ? reason.name : "UnknownError",
                });
              }
            }
          })();

          setIsGrantingHostControl(true);
          try {
            await setBrowserControl(room.id, client.userId, true);
            if (!disposed) {
              setIsHostControlReady(true);
              setHostControlError("");
            }
          } catch (reason) {
            console.error(
              "Could not grant the host browser control:",
              reason instanceof Error ? reason.message : "Unknown error",
            );
            if (!disposed) {
              setHostControlError(
                reason instanceof Error ? reason.message : "Could not enable host browser control.",
              );
            }
          } finally {
            if (!disposed) setIsGrantingHostControl(false);
          }
        }
        if (!disposed) setIsReady(true);
      } catch (reason) {
        console.error("Could not connect to the Hyperbeam browser.", {
          errorType: reason instanceof Error ? reason.name : "UnknownError",
        });
        if (!disposed) {
          setConnectionState("failed");
          setBrowserError("The shared browser could not be loaded.");
        }
      }
    }

    void connect();
    return () => {
      disposed = true;
      if (titleSyncTimeout !== null) window.clearTimeout(titleSyncTimeout);
      if (tabTrackingClient) removeTabListeners(tabTrackingClient);
      if (pictureInPictureVideo && document.pictureInPictureElement === pictureInPictureVideo) {
        void document.exitPictureInPicture().catch((reason: unknown) => {
          console.error("Could not close picture-in-picture after disconnect.", {
            errorType: reason instanceof Error ? reason.name : "UnknownError",
          });
        });
      }
      if (pictureInPictureVideo) {
        pictureInPictureVideo.pause();
        pictureInPictureVideo.srcObject = null;
      }
      pictureInPictureTracksRef.current = {};
      pictureInPictureStreamRef.current = null;
      clientRef.current?.destroy();
      clientRef.current = null;
    };
  }, [
    attachPictureInPictureTrack,
    connectionAttempt,
    onBrowserUserId,
    onNowWatchingChange,
    room.adminToken,
    room.embedUrl,
    room.id,
  ]);

  async function toggleSharedAudio() {
    const video = pictureInPictureVideoRef.current;
    if (!video || !hasPictureInPictureAudio) return;

    if (!isSharedAudioMuted) {
      video.muted = true;
      setIsSharedAudioMuted(true);
      return;
    }

    video.muted = false;
    if (clientRef.current) clientRef.current.volume = 0;
    try {
      await video.play();
      setIsSharedAudioMuted(false);
      setPictureInPictureError("");
    } catch (reason) {
      video.muted = true;
      setIsSharedAudioMuted(true);
      console.error("Could not enable shared browser audio.", {
        errorType: reason instanceof Error ? reason.name : "UnknownError",
      });
      setPictureInPictureError("Your browser blocked shared audio. Click Enable sound to try again.");
    }
  }

  async function togglePictureInPicture() {
    const video = pictureInPictureVideoRef.current;
    if (!video || !supportsPictureInPicture || !hasPictureInPictureVideo) {
      setPictureInPictureError("Picture-in-picture is not available in this browser.");
      return;
    }
    if (document.pictureInPictureElement === video) {
      try {
        await document.exitPictureInPicture();
      } catch (reason) {
        console.error("Could not exit picture-in-picture.", {
          errorType: reason instanceof Error ? reason.name : "UnknownError",
        });
        setPictureInPictureError("Could not close the picture-in-picture window.");
      }
      return;
    }
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      setPictureInPictureError("The shared browser video is still starting. Try again in a moment.");
      return;
    }

    if (pictureInPictureTracksRef.current.audio) {
      video.muted = false;
      if (clientRef.current) clientRef.current.volume = 0;
      setIsSharedAudioMuted(false);
    }

    try {
      await video.requestPictureInPicture();
      setPictureInPictureError("");
      setIsPictureInPicture(true);
    } catch (reason) {
      console.error("Could not enter picture-in-picture.", {
        errorType: reason instanceof Error ? reason.name : "UnknownError",
      });
      setPictureInPictureError("Picture-in-picture could not start. Your browser may not support it for this stream.");
    }
  }

  function retryBrowserConnection() {
    setBrowserError("");
    setConnectionState("reconnecting");
    const client = clientRef.current;
    if (client) {
      client.reconnect();
    } else {
      setIsReady(false);
      setConnectionAttempt((attempt) => attempt + 1);
    }
  }

  async function retryHostControl() {
    const client = clientRef.current;
    if (!client || !room.adminToken || isGrantingHostControl) return;

    setIsGrantingHostControl(true);
    setHostControlError("");
    try {
      await setBrowserControl(room.id, client.userId, true);
      setIsHostControlReady(true);
    } catch (reason) {
      console.error(
        "Could not grant the host browser control:",
        reason instanceof Error ? reason.message : "Unknown error",
      );
      setHostControlError(
        reason instanceof Error ? reason.message : "Could not enable host browser control.",
      );
    } finally {
      setIsGrantingHostControl(false);
    }
  }

  async function toggleHostControl() {
    const client = clientRef.current;
    if (!client || !room.adminToken || isGrantingHostControl) return;

    const enabled = !isHostControlReady;
    setIsGrantingHostControl(true);
    setHostControlError("");
    try {
      await setBrowserControl(room.id, client.userId, enabled, "self");
      setIsHostControlReady(enabled);
    } catch (reason) {
      console.error(
        "Could not update host browser control:",
        reason instanceof Error ? reason.message : "Unknown error",
      );
      setHostControlError(
        reason instanceof Error ? reason.message : "Could not update host browser control.",
      );
    } finally {
      setIsGrantingHostControl(false);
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

  const toggleFullscreen = useCallback(async () => {
    const stage = browserStageRef.current;
    if (!stage) return;

    if (isFallbackFullscreen) {
      setIsFallbackFullscreen(false);
      return;
    }

    if (document.fullscreenElement && stage.contains(document.fullscreenElement)) {
      try {
        await document.exitFullscreen();
      } catch (reason) {
        console.error("Could not exit browser fullscreen.", {
          errorType: reason instanceof Error ? reason.name : "UnknownError",
        });
      }
      return;
    }

    try {
      if (typeof stage.requestFullscreen === "function") {
        await stage.requestFullscreen();
      } else {
        setIsFallbackFullscreen(true);
      }
    } catch {
      setIsFallbackFullscreen(true);
    }
  }, [isFallbackFullscreen]);

  useImperativeHandle(ref, () => ({
    toggleFullscreen: () => {
      void toggleFullscreen();
    },
  }), [toggleFullscreen]);

  async function sendEmailInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!room.adminToken || isSendingInvite) return;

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
        payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string"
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

  function getRemotePointerPosition(clientX: number, clientY: number) {
    const video = pictureInPictureVideoRef.current;
    if (!video) return null;
    const bounds = video.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return null;

    if (!video.videoWidth || !video.videoHeight) {
      if (
        clientX < bounds.left ||
        clientX > bounds.right ||
        clientY < bounds.top ||
        clientY > bounds.bottom
      ) {
        return null;
      }
      return {
        x: Math.max(0, Math.min(1, (clientX - bounds.left) / bounds.width)),
        y: Math.max(0, Math.min(1, (clientY - bounds.top) / bounds.height)),
      };
    }

    const scale = Math.min(bounds.width / video.videoWidth, bounds.height / video.videoHeight);
    const renderedWidth = video.videoWidth * scale;
    const renderedHeight = video.videoHeight * scale;
    const left = bounds.left + (bounds.width - renderedWidth) / 2;
    const top = bounds.top + (bounds.height - renderedHeight) / 2;
    if (
      clientX < left ||
      clientX > left + renderedWidth ||
      clientY < top ||
      clientY > top + renderedHeight
    ) {
      return null;
    }

    return {
      x: Math.max(0, Math.min(1, (clientX - left) / renderedWidth)),
      y: Math.max(0, Math.min(1, (clientY - top) / renderedHeight)),
    };
  }

  function forwardRemoteMouseEvent(
    event: ReactPointerEvent<HTMLDivElement>,
    type: "mousedown" | "mousemove" | "mouseup",
  ) {
    const client = clientRef.current;
    const position = getRemotePointerPosition(event.clientX, event.clientY);
    if (!client || !position) return;
    client.sendEvent(type === "mousemove"
      ? { type, ...position }
      : { type, ...position, button: event.button });
  }

  function handleRemotePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    event.preventDefault();
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    updateRemotePointer(event);
    forwardRemoteMouseEvent(event, "mousedown");
  }

  function handleRemotePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    updateRemotePointer(event);
    forwardRemoteMouseEvent(event, "mousemove");
  }

  function handleRemotePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    updateRemotePointer(event);
    forwardRemoteMouseEvent(event, "mouseup");
  }

  function updateRemotePointer(event: ReactPointerEvent<HTMLDivElement>) {
    const pointer = remotePointerRef.current;
    if (!pointer) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    pointer.style.transform =
      `translate3d(${event.clientX - bounds.left - 1}px, ${event.clientY - bounds.top - 1}px, 0)`;
    pointer.style.visibility = "visible";
  }

  function handleRemoteKey(
    event: ReactKeyboardEvent<HTMLDivElement>,
    type: "keydown" | "keyup",
  ) {
    const client = clientRef.current;
    if (!client) return;
    if (event.key === "Escape" && type === "keydown" && isFullscreen) {
      event.preventDefault();
      void toggleFullscreen();
      return;
    }
    event.preventDefault();
    client.sendEvent({
      type,
      key: event.key,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
    });
  }

  function handleRemoteWheel(event: ReactWheelEvent<HTMLDivElement>) {
    event.preventDefault();
    clientRef.current?.sendEvent({
      type: "wheel",
      deltaX: event.deltaX,
      deltaY: event.deltaY,
    });
  }

  return (
    <section className="relative flex min-h-0 flex-col overflow-hidden rounded-2xl border border-emerald-100/10 bg-[#101512] shadow-[0_24px_70px_rgba(0,0,0,.24)]">
      <div className="virtual-browser-toolbar flex min-h-14 items-center justify-between gap-3 border-b border-white/[.07] px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-zinc-100">WeRaveParty</p>
            <p className="text-[11px] text-zinc-500">
              {connectionState === "playing"
                ? "Shared browser"
                : connectionState === "reconnecting"
                  ? "Reconnecting…"
                  : connectionState === "failed"
                    ? "Connection issue"
                    : "Connecting browser…"}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {room.adminToken && (
            <button
              type="button"
              onClick={() => void toggleHostControl()}
              disabled={!isReady || isGrantingHostControl}
              aria-pressed={isHostControlReady}
              aria-label={isHostControlReady ? "Turn off host browser control" : "Turn on host browser control"}
              title={isHostControlReady ? "Turn off your browser control" : "Turn on your browser control"}
              className={`inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-xs font-medium transition disabled:cursor-wait disabled:opacity-60 ${
                isHostControlReady
                  ? "border-emerald-200/20 bg-emerald-900/30 text-emerald-100 hover:border-rose-200/30 hover:bg-rose-950/30 hover:text-rose-100"
                  : "border-white/10 bg-white/[.04] text-zinc-300 hover:border-emerald-200/20 hover:bg-emerald-900/20 hover:text-emerald-100"
              }`}
            >
              {isGrantingHostControl ? <LoaderCircle size={14} className="animate-spin" /> : <MousePointer2 size={14} />}
              <span className="hidden sm:inline">
                {isGrantingHostControl
                  ? "Updating…"
                  : isHostControlReady
                    ? "Host control on"
                    : isReady
                      ? "Host control off"
                      : "Enabling control…"}
              </span>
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
          {room.adminToken && (
            <button
              type="button"
              onClick={() => {
                setShowEmailInvite((shown) => !shown);
                setInviteError("");
                setInviteStatus("");
              }}
              aria-expanded={showEmailInvite}
              className="holiday-button-quiet inline-flex h-9 items-center gap-2 rounded-lg px-3 text-xs font-medium"
            >
              <Mail size={14} />
              <span className="hidden sm:inline">Email invite</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void togglePictureInPicture()}
            disabled={!supportsPictureInPicture || !hasPictureInPictureVideo}
            aria-label={isPictureInPicture ? "Exit picture-in-picture" : "Picture-in-picture"}
            aria-pressed={isPictureInPicture}
            title={
              !supportsPictureInPicture
                ? "Picture-in-picture is not supported in this browser"
                : !hasPictureInPictureVideo
                  ? "Waiting for the shared browser video"
                  : isPictureInPicture
                    ? "Exit picture-in-picture"
                    : "Open picture-in-picture"
            }
            className="holiday-button-quiet inline-flex h-9 items-center gap-2 rounded-lg px-3 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-40"
          >
            <PictureInPicture2 size={14} />
            <span className="hidden sm:inline">PiP</span>
          </button>
          {hasPictureInPictureAudio && (
            <button
              type="button"
              onClick={() => void toggleSharedAudio()}
              aria-label={isSharedAudioMuted ? "Enable shared browser audio" : "Mute shared browser audio"}
              aria-pressed={!isSharedAudioMuted}
              title={isSharedAudioMuted ? "Enable shared browser audio" : "Mute shared browser audio"}
              className="holiday-button-quiet inline-flex h-9 items-center gap-2 rounded-lg px-3 text-xs font-medium"
            >
              {isSharedAudioMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
              <span className="hidden sm:inline">{isSharedAudioMuted ? "Enable sound" : "Mute audio"}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            aria-label={isFullscreen ? "Exit full screen" : "View browser full screen"}
            title={isFullscreen ? "Exit full screen" : "View browser full screen"}
            className="browser-toolbar-fullscreen-toggle holiday-button-quiet inline-flex h-9 items-center gap-2 rounded-lg px-3 text-xs font-medium"
          >
            {isFullscreen ? <Minimize2 size={14} /> : <Expand size={14} />}
            <span className="hidden sm:inline">{isFullscreen ? "Exit full screen" : "Full screen"}</span>
          </button>
        </div>
      </div>

      {showEmailInvite && room.adminToken && (
        <form
          onSubmit={sendEmailInvite}
          className="absolute right-3 top-16 z-20 w-[min(21rem,calc(100%-1.5rem))] rounded-xl border border-white/10 bg-[#111713] p-4 shadow-2xl"
        >
          <label htmlFor="invite-email" className="mb-2 block text-sm font-medium text-zinc-200">
            Invite by email
          </label>
          <div className="flex gap-2">
            <input
              id="invite-email"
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
          {inviteError && <p role="alert" className="mt-2 text-xs text-rose-300">{inviteError}</p>}
          {inviteStatus && <p role="status" className="mt-2 text-xs text-emerald-200">{inviteStatus}</p>}
        </form>
      )}

      <div className="relative flex min-h-[300px] flex-1 flex-col items-center bg-gradient-to-b from-[#1b2025] via-[#101418] to-[#272c32] px-2 pt-3 sm:px-5 sm:pt-4">
        <div ref={browserStageRef} className={`browser-fullscreen-stage relative flex min-h-[260px] w-full flex-1 flex-col overflow-hidden rounded-t-[1.1rem] border border-white/15 bg-[#050607] shadow-[0_16px_45px_rgba(0,0,0,.4),inset_0_1px_0_rgba(255,255,255,.08)] sm:min-h-[380px] ${isFallbackFullscreen ? "browser-fullscreen-fallback" : ""}`}>
          <div aria-hidden="true" className="grid h-3 shrink-0 place-items-center bg-[#08090b]">
            <span className="h-[3px] w-12 rounded-full bg-[#25292e]" />
          </div>
          <div className="relative min-h-0 flex-1 bg-black">
            <div ref={containerRef} className="absolute inset-0 h-full w-full" />
            <video
              ref={pictureInPictureVideoRef}
              autoPlay
              muted={isSharedAudioMuted}
              playsInline
              aria-hidden="true"
              className={`pointer-events-none absolute inset-0 z-[1] h-full w-full bg-black object-contain ${
                hasPictureInPictureVideo ? "opacity-100" : "opacity-0"
              }`}
            />
            {hasPictureInPictureVideo && (
              <div
                role="application"
                aria-label="Shared browser controls"
                tabIndex={0}
                onPointerDown={handleRemotePointerDown}
                onPointerMove={handleRemotePointerMove}
                onPointerUp={handleRemotePointerUp}
                onPointerCancel={handleRemotePointerUp}
                onWheel={handleRemoteWheel}
                onKeyDown={(event) => handleRemoteKey(event, "keydown")}
                onKeyUp={(event) => handleRemoteKey(event, "keyup")}
                onContextMenu={(event) => event.preventDefault()}
                className="absolute inset-0 z-[2] touch-none cursor-none bg-transparent outline-none"
              >
                <div
                  ref={remotePointerRef}
                  aria-hidden="true"
                  className="pointer-events-none invisible absolute left-0 top-0 z-[3] text-white drop-shadow-[0_1px_2px_rgba(0,0,0,.9)]"
                >
                  <MousePointer2 size={19} className="fill-white stroke-black" />
                </div>
              </div>
            )}
            {isFullscreen && (
              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                aria-label="Exit browser full screen"
                title="Exit browser full screen"
                className="fixed z-[10000] inline-flex h-11 w-11 items-center justify-center rounded-lg border border-white/20 bg-black/80 text-white shadow-lg backdrop-blur hover:bg-black/95 sm:h-10 sm:w-auto sm:gap-2 sm:px-3 sm:text-xs sm:font-medium"
                style={{
                  right: "max(0.75rem, env(safe-area-inset-right))",
                  top: "max(0.75rem, env(safe-area-inset-top))",
                }}
              >
                <Minimize2 size={15} />
                <span className="browser-fullscreen-exit-label hidden sm:inline">Exit full screen</span>
              </button>
            )}
            {!isReady && connectionState !== "failed" && (
              <div className="absolute inset-0 grid place-items-center bg-[#0b0b0d]">
                <div className="flex flex-col items-center gap-3 text-sm text-zinc-400">
                  <LoaderCircle size={24} className="animate-spin text-accent" />
                  Starting the shared browser…
                </div>
              </div>
            )}
            {isReady && (connectionState === "connecting" || connectionState === "reconnecting") && (
              <div className="absolute inset-0 z-10 grid place-items-center bg-black/55 backdrop-blur-[2px]">
                <div role="status" className="flex items-center gap-2 rounded-xl border border-white/10 bg-[#101512]/90 px-4 py-3 text-sm text-zinc-200 shadow-xl">
                  <LoaderCircle size={16} className="animate-spin text-emerald-200" />
                  {connectionState === "reconnecting" ? "Reconnecting to the shared browser…" : "Connecting to the shared browser…"}
                </div>
              </div>
            )}
            {connectionState === "failed" && (
              <div className="absolute inset-0 z-10 grid place-items-center bg-[#080b0a]/90 p-5 text-center backdrop-blur-sm">
                <div className="max-w-sm">
                  <span className="mx-auto grid h-11 w-11 place-items-center rounded-full border border-rose-200/15 bg-rose-200/[.06] text-rose-200">
                    <RefreshCw size={18} />
                  </span>
                  <p className="mt-4 text-sm font-semibold text-white">The shared browser lost connection</p>
                  <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                    {browserError || "Check your connection, then try again."}
                  </p>
                  <button
                    type="button"
                    onClick={retryBrowserConnection}
                    className="holiday-button-primary mt-4 inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-xs font-semibold"
                  >
                    <RefreshCw size={13} />
                    Retry connection
                  </button>
                </div>
              </div>
            )}
            {hostControlError && room.adminToken && (
              <div
                role="alert"
                className="pointer-events-none absolute bottom-3 left-3 right-3 z-20 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-300/25 bg-rose-950/90 px-3 py-2 text-xs text-rose-100 shadow-lg"
              >
                <span>The browser loaded, but control permission failed: {hostControlError}</span>
                <button
                  type="button"
                  onClick={() => void retryHostControl()}
                  disabled={isGrantingHostControl}
                  className="pointer-events-auto inline-flex shrink-0 items-center gap-1.5 rounded-md border border-white/15 bg-white/10 px-2.5 py-1.5 font-semibold hover:bg-white/15 disabled:opacity-50"
                >
                  {isGrantingHostControl && <LoaderCircle size={12} className="animate-spin" />}
                  Retry
                </button>
              </div>
            )}
            {pictureInPictureError && (
              <div role="alert" className="absolute bottom-3 left-3 right-3 z-20 rounded-lg border border-rose-300/25 bg-rose-950/90 px-3 py-2 text-xs text-rose-100 shadow-lg">
                {pictureInPictureError}
              </div>
            )}
            {error && (
              <div role="alert" className="pointer-events-none absolute bottom-3 left-3 right-3 rounded-lg border border-rose-400/20 bg-rose-950/80 px-3 py-2 text-xs text-rose-200">
                {error}
              </div>
            )}
          </div>
        </div>
        <div aria-hidden="true" className="relative z-10 mx-[-1%] h-3 w-[102%] rounded-b-[1.1rem] border border-t-white/20 bg-gradient-to-b from-[#545b63] via-[#2a3036] to-[#11151a] shadow-[0_12px_24px_rgba(0,0,0,.32)]">
          <span className="absolute left-1/2 top-0 h-1 w-16 -translate-x-1/2 rounded-b-md bg-[#15191e]/80" />
        </div>
      </div>
    </section>
  );
  },
);
