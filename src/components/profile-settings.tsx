"use client";

import { useUser } from "@clerk/nextjs";
import { Camera, Check, LoaderCircle, UserRoundPen, X } from "lucide-react";
import { ChangeEvent, FormEvent, useEffect, useRef, useState } from "react";

type ProfileData = {
  name: string;
  avatarUrl: string | null;
  nameUnavailable: boolean;
  nameChangeAvailableAt: string | null;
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

function getErrorMessage(payload: unknown, fallback: string): string {
  return payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string"
    ? payload.error
    : fallback;
}

function formatAvailability(value: string | null): string {
  if (!value) return "";
  const remaining = new Date(value).getTime() - Date.now();
  if (remaining <= 0) return "";
  const days = Math.ceil(remaining / (24 * 60 * 60 * 1000));
  return `You can change your account name again in ${days} day${days === 1 ? "" : "s"}.`;
}

export function ProfileSettings({ compact = false }: { compact?: boolean }) {
  const { isLoaded, user } = useUser();
  const fileInput = useRef<HTMLInputElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [nameDraft, setNameDraft] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isSavingName, setIsSavingName] = useState(false);
  const [isSavingAvatar, setIsSavingAvatar] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!isOpen || !isLoaded || !user) return;
    let cancelled = false;
    setIsLoading(true);
    setError("");

    void fetch("/api/profile", { cache: "no-store" })
      .then(async (response) => {
        const payload = await readJsonResponse(response);
        if (!response.ok || !payload || typeof payload !== "object" || !("name" in payload) || typeof payload.name !== "string") {
          throw new Error(getErrorMessage(payload, "Could not load your profile."));
        }
        return payload as ProfileData;
      })
      .then((data) => {
        if (cancelled) return;
        setProfile(data);
        setNameDraft(data.name);
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : "Could not load your profile.");
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isLoaded, isOpen, user]);

  async function saveName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || isSavingName || !profile) return;

    const name = nameDraft.trim().replace(/\s+/g, " ");
    if (!name || name.length > 40 || !/^[\p{L}\p{M}\d ]+$/u.test(name)) {
      setError("Names can contain letters, numbers, and spaces only (up to 40 characters).");
      return;
    }

    setIsSavingName(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const payload = await readJsonResponse(response);
      if (!response.ok || !payload || typeof payload !== "object" || !("name" in payload) || typeof payload.name !== "string") {
        throw new Error(getErrorMessage(payload, "Could not update your profile."));
      }

      const updatedProfile = payload as ProfileData;
      setProfile({ ...profile, ...updatedProfile, nameUnavailable: false });
      setNameDraft(updatedProfile.name);
      const [firstName, ...lastParts] = updatedProfile.name.split(" ");
      let clerkUpdateFailed = false;
      try {
        await user.update({ firstName, lastName: lastParts.join(" ") });
      } catch {
        clerkUpdateFailed = true;
      }
      setNotice(clerkUpdateFailed
        ? "Your WeRaveParty name was saved. Clerk could not update its account display name."
        : "Your name is updated.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update your profile.");
    } finally {
      setIsSavingName(false);
    }
  }

  async function saveAvatar(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !user || isSavingAvatar) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) {
      setError("Choose a JPG, PNG, or WebP image smaller than 5 MB.");
      return;
    }

    setIsSavingAvatar(true);
    setError("");
    setNotice("");
    try {
      await user.setProfileImage({ file });
      const response = await fetch("/api/profile/avatar", { method: "POST" });
      const payload = await readJsonResponse(response);
      if (!response.ok) throw new Error(getErrorMessage(payload, "Could not save your profile picture."));
      const avatarUrl =
        payload && typeof payload === "object" && "avatarUrl" in payload && typeof payload.avatarUrl === "string"
          ? payload.avatarUrl
          : user.imageUrl;
      setProfile((current) => current ? { ...current, avatarUrl } : current);
      setNotice("Your profile picture is updated.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update your profile picture.");
    } finally {
      setIsSavingAvatar(false);
    }
  }

  const nameLocked =
    Boolean(profile?.nameChangeAvailableAt) &&
    new Date(profile?.nameChangeAvailableAt ?? "").getTime() > Date.now();
  const avatarUrl = profile?.avatarUrl ?? user?.imageUrl ?? null;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setIsOpen(true);
          setNotice("");
          setError("");
        }}
        aria-label="Profile settings"
        className={`holiday-button-quiet inline-flex items-center justify-center gap-2 rounded-full ${
          compact ? "h-9 w-9" : "px-3 py-2 text-xs font-medium"
        }`}
      >
        <UserRoundPen size={16} />
        {!compact && <span>Profile</span>}
      </button>

      {isOpen && (
        <div
          className="fixed inset-0 z-[70] grid place-items-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setIsOpen(false)}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="profile-settings-title"
            onClick={(event) => event.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-white/10 bg-[#101512] p-5 shadow-2xl sm:p-6"
          >
            <header className="flex items-start justify-between gap-4">
              <div>
                <h2 id="profile-settings-title" className="text-lg font-semibold text-white">Profile settings</h2>
                <p className="mt-1 text-xs text-zinc-500">Your name and picture appear to everyone in chat.</p>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Close profile settings"
                className="grid h-8 w-8 place-items-center rounded-lg text-zinc-400 hover:bg-white/5 hover:text-white"
              >
                <X size={16} />
              </button>
            </header>

            {isLoading ? (
              <div className="flex items-center justify-center gap-2 py-12 text-sm text-zinc-400">
                <LoaderCircle size={16} className="animate-spin" /> Loading profile…
              </div>
            ) : (
              <>
                <div className="mt-6 flex items-center gap-4">
                  <span
                    role="img"
                    aria-label="Profile picture preview"
                    className="grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-full border border-white/10 bg-white/[.06] text-lg font-semibold text-zinc-300"
                    style={avatarUrl ? { backgroundImage: `url("${avatarUrl}")`, backgroundPosition: "center", backgroundSize: "cover" } : undefined}
                  >
                    {!avatarUrl && (profile?.name.slice(0, 1).toUpperCase() || "?")}
                  </span>
                  <div>
                    <input
                      ref={fileInput}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="sr-only"
                      onChange={(event) => void saveAvatar(event)}
                    />
                    <button
                      type="button"
                      disabled={isSavingAvatar || !isLoaded}
                      onClick={() => fileInput.current?.click()}
                      className="holiday-button-quiet inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium disabled:opacity-50"
                    >
                      {isSavingAvatar ? <LoaderCircle size={14} className="animate-spin" /> : <Camera size={14} />}
                      Change picture
                    </button>
                    <p className="mt-1.5 text-[10px] text-zinc-500">JPG, PNG, or WebP · up to 5 MB</p>
                  </div>
                </div>

                <form onSubmit={saveName} className="mt-6">
                  <label htmlFor="account-display-name" className="mb-2 block text-xs font-medium text-zinc-300">
                    Account name
                  </label>
                  <input
                    id="account-display-name"
                    value={nameDraft}
                    onChange={(event) => setNameDraft(event.target.value.slice(0, 40))}
                    maxLength={40}
                    required
                    autoComplete="name"
                    disabled={nameLocked || isSavingName}
                    className="holiday-input w-full rounded-lg px-3 py-2.5 text-sm text-white outline-none disabled:cursor-not-allowed disabled:opacity-60"
                  />
                  <p className="mt-1.5 text-[11px] text-zinc-500">
                    Letters, numbers, and spaces only. Names must be unique.
                  </p>
                  {nameLocked && profile?.nameChangeAvailableAt && (
                    <p className="mt-1.5 text-[11px] text-amber-100/80">{formatAvailability(profile.nameChangeAvailableAt)}</p>
                  )}
                  {profile?.nameUnavailable && (
                    <p role="alert" className="mt-1.5 text-[11px] text-amber-100/80">
                      Your current Clerk name is already in use. Choose a unique name to continue.
                    </p>
                  )}
                  {error && <p role="alert" className="mt-3 text-xs text-rose-300">{error}</p>}
                  {notice && <p role="status" className="mt-3 text-xs text-emerald-200">{notice}</p>}
                  <div className="mt-5 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setIsOpen(false)}
                      className="holiday-button-quiet rounded-lg px-4 py-2 text-xs font-medium"
                    >
                      Done
                    </button>
                    <button
                      type="submit"
                      disabled={isSavingName || nameLocked || !nameDraft.trim()}
                      className="holiday-button-primary inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isSavingName ? <LoaderCircle size={14} className="animate-spin" /> : <Check size={14} />}
                      Save name
                    </button>
                  </div>
                </form>
              </>
            )}
          </section>
        </div>
      )}
    </>
  );
}
