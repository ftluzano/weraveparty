"use client";

import { useUser } from "@clerk/nextjs";
import { Camera, Check, LoaderCircle, UserRoundPen, X } from "lucide-react";
import { ChangeEvent, FormEvent, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { UserBadge } from "@/components/user-badge";
import { isVerificationBadge, type VerificationBadge } from "@/lib/badge-types";
import { isRecord } from "@/lib/validation";

type ProfileData = {
  name: string;
  avatarUrl: string | null;
  nameUnavailable: boolean;
  nameChangeAvailableAt: string | null;
};

type VerificationRequest = {
  badgeType: VerificationBadge;
  status: "pending" | "approved" | "rejected";
  requestedAt: string;
  reapplyAt: string | null;
};

type PendingVerificationRequest = {
  userId: string;
  badgeType: VerificationBadge;
  displayName: string;
  requestedAt: string;
};

type VerificationData = {
  isAdmin: boolean;
  request: VerificationRequest | null;
  pendingRequests: PendingVerificationRequest[];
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

function readVerificationData(value: unknown): VerificationData | null {
  if (
    !isRecord(value) ||
    typeof value.isAdmin !== "boolean" ||
    !Array.isArray(value.pendingRequests)
  ) {
    return null;
  }

  let request: VerificationRequest | null = null;
  if (value.request !== null) {
    if (
      !isRecord(value.request) ||
      !isVerificationBadge(value.request.badgeType) ||
      (value.request.status !== "pending" &&
        value.request.status !== "approved" &&
        value.request.status !== "rejected") ||
      typeof value.request.requestedAt !== "string" ||
      (value.request.reapplyAt !== null && typeof value.request.reapplyAt !== "string")
    ) {
      return null;
    }
    request = {
      badgeType: value.request.badgeType,
      status: value.request.status,
      requestedAt: value.request.requestedAt,
      reapplyAt: value.request.reapplyAt,
    };
  }

  const pendingRequests = value.pendingRequests.flatMap((item) => {
    if (
      !isRecord(item) ||
      typeof item.userId !== "string" ||
      !isVerificationBadge(item.badgeType) ||
      typeof item.displayName !== "string" ||
      typeof item.requestedAt !== "string"
    ) {
      return [];
    }
    return [{
      userId: item.userId,
      badgeType: item.badgeType,
      displayName: item.displayName,
      requestedAt: item.requestedAt,
    }];
  });

  return { isAdmin: value.isAdmin, request, pendingRequests };
}

async function fetchVerificationData(): Promise<VerificationData> {
  const response = await fetch("/api/verification", { cache: "no-store" });
  const payload = await readJsonResponse(response);
  const data = readVerificationData(payload);
  if (!response.ok || !data) {
    throw new Error(getErrorMessage(payload, "Could not load verification settings."));
  }
  return data;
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

function formatReapplyTime(value: string): string {
  const hoursLeft = Math.ceil((new Date(value).getTime() - Date.now()) / (60 * 60 * 1000));
  if (hoursLeft <= 1) return "less than an hour";
  return `${hoursLeft} hours`;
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
  const [verificationData, setVerificationData] = useState<VerificationData | null>(null);
  const [isLoadingVerification, setIsLoadingVerification] = useState(false);
  const [isSubmittingVerification, setIsSubmittingVerification] = useState(false);
  const [reviewingUserId, setReviewingUserId] = useState("");
  const [verificationBadgeDraft, setVerificationBadgeDraft] = useState<VerificationBadge>("man");
  const [verificationError, setVerificationError] = useState("");
  const [verificationNotice, setVerificationNotice] = useState("");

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

  useEffect(() => {
    if (!isOpen || !isLoaded || !user) return;
    let cancelled = false;
    setIsLoadingVerification(true);
    setVerificationError("");

    void fetchVerificationData()
      .then((data) => {
        if (!cancelled) setVerificationData(data);
      })
      .catch((reason: unknown) => {
        if (!cancelled) {
          setVerificationError(reason instanceof Error ? reason.message : "Could not load verification settings.");
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingVerification(false);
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

  async function submitVerificationRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || isSubmittingVerification) return;

    setIsSubmittingVerification(true);
    setVerificationError("");
    setVerificationNotice("");
    try {
      const response = await fetch("/api/verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ badgeType: verificationBadgeDraft }),
      });
      const payload = await readJsonResponse(response);
      const requestPayload = isRecord(payload) ? payload.request : null;
      if (
        !response.ok ||
        !isRecord(requestPayload) ||
        !isVerificationBadge(requestPayload.badgeType) ||
        typeof requestPayload.requestedAt !== "string"
      ) {
        throw new Error(getErrorMessage(payload, "Could not submit your verification request."));
      }
      const requestedBadge = requestPayload.badgeType;
      const requestedAt = requestPayload.requestedAt;

      setVerificationData((current) => current ? {
        ...current,
        request: {
          badgeType: requestedBadge,
          status: "pending",
          requestedAt,
          reapplyAt: null,
        },
      } : current);
      setVerificationNotice("Your request was submitted for admin review.");
    } catch (reason) {
      setVerificationError(reason instanceof Error ? reason.message : "Could not submit your verification request.");
    } finally {
      setIsSubmittingVerification(false);
    }
  }

  async function reviewVerificationRequest(
    requestUserId: string,
    decision: "approve" | "reject",
  ) {
    if (reviewingUserId) return;
    setReviewingUserId(requestUserId);
    setVerificationError("");
    setVerificationNotice("");
    try {
      const response = await fetch(`/api/verification/${encodeURIComponent(requestUserId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision }),
      });
      const payload = await readJsonResponse(response);
      if (!response.ok) {
        throw new Error(getErrorMessage(payload, "Could not review this request."));
      }

      setVerificationData(await fetchVerificationData());
      setVerificationNotice(decision === "approve" ? "Verification request approved." : "Verification request rejected.");
    } catch (reason) {
      setVerificationError(reason instanceof Error ? reason.message : "Could not review this request.");
    } finally {
      setReviewingUserId("");
    }
  }

  const nameLocked =
    Boolean(profile?.nameChangeAvailableAt) &&
    new Date(profile?.nameChangeAvailableAt ?? "").getTime() > Date.now();
  const avatarUrl = profile?.avatarUrl ?? user?.imageUrl ?? null;
  const verificationRequest = verificationData?.request ?? null;
  const canRequestVerification =
    !verificationRequest ||
    (verificationRequest.status === "rejected" &&
      (!verificationRequest.reapplyAt || Date.parse(verificationRequest.reapplyAt) <= Date.now()));

  useEffect(() => {
    if (!isOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [isOpen]);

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

      {isOpen && createPortal(
        <div
          className="profile-settings-overlay"
          onClick={() => setIsOpen(false)}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="profile-settings-title"
            onClick={(event) => event.stopPropagation()}
            className="profile-settings-dialog"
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

                <section className="mt-7 border-t border-white/[.08] pt-5">
                  <h3 className="text-sm font-semibold text-zinc-100">Verification badge</h3>
                  <p className="mt-1 text-xs leading-5 text-zinc-500">
                    Request a Man or Woman badge for admin review. This is self-attested; do not upload identity documents.
                  </p>
                  {verificationError && <p role="alert" className="mt-3 text-xs text-rose-300">{verificationError}</p>}
                  {verificationNotice && <p role="status" className="mt-3 text-xs text-emerald-200">{verificationNotice}</p>}

                  {isLoadingVerification ? (
                    <div className="mt-4 flex items-center gap-2 text-xs text-zinc-400">
                      <LoaderCircle size={14} className="animate-spin" /> Loading verification status…
                    </div>
                  ) : verificationData ? (
                    <>
                      {verificationRequest?.status === "pending" && (
                        <div className="mt-4 rounded-lg border border-amber-200/15 bg-amber-100/[.04] p-3 text-xs text-amber-100">
                          Your {verificationRequest.badgeType === "man" ? "Man" : "Woman"} badge request is pending review.
                        </div>
                      )}
                      {verificationRequest?.status === "approved" && (
                        <div className="mt-4 flex items-center gap-2 rounded-lg border border-emerald-200/15 bg-emerald-100/[.04] p-3 text-xs text-emerald-100">
                          <UserBadge badgeType={verificationRequest.badgeType} />
                          Your {verificationRequest.badgeType === "man" ? "Man" : "Woman"} badge is approved.
                        </div>
                      )}
                      {verificationRequest?.status === "rejected" && !canRequestVerification && verificationRequest.reapplyAt && (
                        <p className="mt-3 text-xs text-zinc-400">
                          Your request was not approved. You can apply again in {formatReapplyTime(verificationRequest.reapplyAt)}.
                        </p>
                      )}
                      {canRequestVerification && (
                        <form onSubmit={(event) => void submitVerificationRequest(event)} className="mt-4">
                          <fieldset disabled={isSubmittingVerification}>
                            <legend className="mb-2 text-xs font-medium text-zinc-300">Choose a badge</legend>
                            <div className="grid grid-cols-2 gap-2">
                              {(["man", "woman"] as const).map((badgeType) => (
                                <label
                                  key={badgeType}
                                  className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2.5 text-xs ${
                                    verificationBadgeDraft === badgeType
                                      ? "border-emerald-200/40 bg-emerald-100/[.07] text-white"
                                      : "border-white/10 text-zinc-300"
                                  }`}
                                >
                                  <input
                                    type="radio"
                                    name="verification-badge"
                                    value={badgeType}
                                    checked={verificationBadgeDraft === badgeType}
                                    onChange={() => setVerificationBadgeDraft(badgeType)}
                                  />
                                  <UserBadge badgeType={badgeType} />
                                  {badgeType === "man" ? "Man" : "Woman"}
                                </label>
                              ))}
                            </div>
                          </fieldset>
                          <button
                            type="submit"
                            disabled={isSubmittingVerification}
                            className="holiday-button-primary mt-3 inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold disabled:cursor-wait disabled:opacity-60"
                          >
                            {isSubmittingVerification && <LoaderCircle size={13} className="animate-spin" />}
                            Submit request
                          </button>
                        </form>
                      )}

                      {verificationData.isAdmin && (
                        <div className="mt-6 border-t border-white/[.08] pt-5">
                          <h4 className="text-sm font-semibold text-zinc-100">Pending verification requests</h4>
                          {verificationData.pendingRequests.length === 0 ? (
                            <p className="mt-2 text-xs text-zinc-500">There are no pending requests.</p>
                          ) : (
                            <ul className="mt-3 space-y-2">
                              {verificationData.pendingRequests.map((item) => (
                                <li key={item.userId} className="rounded-lg border border-white/[.08] bg-black/10 p-3">
                                  <div className="flex items-center gap-2">
                                    <UserBadge badgeType={item.badgeType} />
                                    <span className="min-w-0 flex-1 truncate text-xs font-medium text-zinc-200">
                                      {item.displayName}
                                    </span>
                                    <span className="text-[10px] text-zinc-500">
                                      {item.badgeType === "man" ? "Man" : "Woman"}
                                    </span>
                                  </div>
                                  <p className="mt-1 text-[10px] text-zinc-500">
                                    Requested {new Date(item.requestedAt).toLocaleString()}
                                  </p>
                                  <div className="mt-3 flex justify-end gap-2">
                                    <button
                                      type="button"
                                      disabled={reviewingUserId !== ""}
                                      onClick={() => void reviewVerificationRequest(item.userId, "reject")}
                                      className="inline-flex items-center gap-1 rounded-md border border-rose-200/15 px-2.5 py-1.5 text-[11px] text-rose-200 hover:bg-rose-400/10 disabled:opacity-50"
                                    >
                                      {reviewingUserId === item.userId && <LoaderCircle size={12} className="animate-spin" />}
                                      Reject
                                    </button>
                                    <button
                                      type="button"
                                      disabled={reviewingUserId !== ""}
                                      onClick={() => void reviewVerificationRequest(item.userId, "approve")}
                                      className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-medium text-emerald-100 hover:bg-emerald-500/25 disabled:opacity-50"
                                    >
                                      {reviewingUserId === item.userId && <LoaderCircle size={12} className="animate-spin" />}
                                      Approve
                                    </button>
                                  </div>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}
                    </>
                  ) : null}
                </section>
              </>
            )}
          </section>
        </div>,
        document.body,
      )}
    </>
  );
}
