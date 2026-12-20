export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isValidRoomId(value: string): boolean {
  return /^[A-Za-z0-9_-]{6,32}$/.test(value);
}

export function getDisplayName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim().replace(/\s+/g, " ");
  return name.length >= 1 && name.length <= 40 ? name : null;
}

export function getSafeProfileName(value: unknown): string | null {
  const name = getDisplayName(value);
  if (!name || !/^[\p{L}\p{M}\d ]+$/u.test(name)) return null;
  return name;
}

export function normalizeDisplayName(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase("en-US");
}
