export function isSiteAdmin(userId: string | null | undefined): boolean {
  const adminUserId = process.env.ADMIN_CLERK_USER_ID?.trim();
  return Boolean(adminUserId && userId === adminUserId);
}
