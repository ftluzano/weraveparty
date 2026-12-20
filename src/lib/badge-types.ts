export type VerificationBadge = "man" | "woman";
export type UserBadgeType = "moderator" | VerificationBadge;

export function isVerificationBadge(value: unknown): value is VerificationBadge {
  return value === "man" || value === "woman";
}

export function isUserBadgeType(value: unknown): value is UserBadgeType {
  return value === "moderator" || isVerificationBadge(value);
}
