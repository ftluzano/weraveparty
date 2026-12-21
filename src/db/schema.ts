import { relations, sql } from "drizzle-orm";
import { integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { VerificationBadge } from "@/lib/badge-types";

export const rooms = sqliteTable("rooms", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  hostId: text("host_id").notNull(),
  hyperbeamSessionId: text("hyperbeam_session_id").notNull(),
  hyperbeamEmbedUrl: text("hyperbeam_embed_url").notNull(),
  hyperbeamAdminToken: text("hyperbeam_admin_token").notNull(),
  hyperbeamKeySlot: integer("hyperbeam_key_slot").notNull().default(1),
  imageBytesUsed: integer("image_bytes_used"),
  nowWatching: text("now_watching"),
  coverImageData: text("cover_image_data"),
  coverImageMimeType: text("cover_image_mime_type"),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  isPublic: integer("is_public", { mode: "boolean" }).notNull().default(true),
  passwordHash: text("password_hash"),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

export const messages = sqliteTable("messages", {
  id: text("id").primaryKey(),
  roomId: text("room_id")
    .notNull()
    .references(() => rooms.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull(),
  username: text("username").notNull(),
  avatarUrl: text("avatar_url"),
  content: text("content").notNull(),
  imageData: text("image_data"),
  imageMimeType: text("image_mime_type"),
  replyToMessageId: text("reply_to_message_id"),
  isPinned: integer("is_pinned", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

export const profiles = sqliteTable(
  "profiles",
  {
    userId: text("user_id").primaryKey(),
    displayName: text("display_name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    avatarUrl: text("avatar_url"),
    nameChangedAt: integer("name_changed_at", { mode: "timestamp" }),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (table) => ({
    normalizedNameUnique: uniqueIndex("profiles_normalized_name_unique").on(table.normalizedName),
  }),
);

export const verificationRequests = sqliteTable("verification_requests", {
  userId: text("user_id").primaryKey(),
  requestedBadge: text("requested_badge").$type<VerificationBadge>().notNull(),
  status: text("status").$type<"pending" | "approved" | "rejected">().notNull().default("pending"),
  requestedAt: integer("requested_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
  reviewedAt: integer("reviewed_at", { mode: "timestamp" }),
  reviewedBy: text("reviewed_by"),
  reapplyAt: integer("reapply_at", { mode: "timestamp" }),
});

export const roomNicknames = sqliteTable(
  "room_nicknames",
  {
    roomId: text("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    isCustom: integer("is_custom", { mode: "boolean" }).notNull().default(false),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.roomId, table.userId] }),
    roomNameUnique: uniqueIndex("room_nicknames_room_name_unique").on(
      table.roomId,
      table.normalizedName,
    ),
  }),
);

export const roomKicks = sqliteTable(
  "room_kicks",
  {
    roomId: text("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    memberId: text("member_id").notNull(),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.roomId, table.memberId] }),
  }),
);

export const nicknameChangeLimits = sqliteTable("nickname_change_limits", {
  userId: text("user_id").primaryKey(),
  windowStartedAt: integer("window_started_at", { mode: "timestamp" }).notNull(),
  changesCount: integer("changes_count").notNull(),
});

export const apiRateLimits = sqliteTable("api_rate_limits", {
  key: text("key").primaryKey(),
  windowStartedAt: integer("window_started_at", { mode: "timestamp" }).notNull(),
  requestCount: integer("request_count").notNull(),
});

export const roomCapacitySlots = sqliteTable(
  "room_capacity_slots",
  {
    slot: integer("slot").primaryKey(),
    roomId: text("room_id").references(() => rooms.id, { onDelete: "cascade" }),
    reservationId: text("reservation_id").unique(),
    reservationExpiresAt: integer("reservation_expires_at", { mode: "timestamp" }),
  },
  (table) => ({
    roomUnique: uniqueIndex("room_capacity_slots_room_unique").on(table.roomId),
  }),
);

export const messageReactions = sqliteTable(
  "message_reactions",
  {
    messageId: text("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    emoji: text("emoji").notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.messageId, table.userId] }),
  }),
);

export const roomsRelations = relations(rooms, ({ many }) => ({
  messages: many(messages),
  nicknames: many(roomNicknames),
}));

export const messagesRelations = relations(messages, ({ one, many }) => ({
  room: one(rooms, {
    fields: [messages.roomId],
    references: [rooms.id],
  }),
  reactions: many(messageReactions),
}));

export const messageReactionsRelations = relations(messageReactions, ({ one }) => ({
  message: one(messages, {
    fields: [messageReactions.messageId],
    references: [messages.id],
  }),
}));

export const roomNicknamesRelations = relations(roomNicknames, ({ one }) => ({
  room: one(rooms, {
    fields: [roomNicknames.roomId],
    references: [rooms.id],
  }),
}));

export const roomKicksRelations = relations(roomKicks, ({ one }) => ({
  room: one(rooms, {
    fields: [roomKicks.roomId],
    references: [rooms.id],
  }),
}));
