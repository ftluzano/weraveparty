# WeRaveParty

WeRaveParty is a mobile-first co-watching room built with Next.js, Hyperbeam, Pusher, Clerk, and Turso.

## Setup

1. Install Node.js 20 or newer and copy `.env.example` to `.env.local`.
2. Fill in the Clerk, Turso, Hyperbeam, Pusher, and Resend credentials, plus a separate `ROOM_ACCESS_SECRET` as described below.
3. Install dependencies:

   ```sh
   npm install next@15 react@19 react-dom@19 @clerk/nextjs @libsql/client drizzle-orm @hyperbeam/web pusher pusher-js resend lucide-react
   ```

4. Install development dependencies:

   ```sh
   npm install --save-dev typescript @types/node @types/react @types/react-dom drizzle-kit tailwindcss@3 postcss autoprefixer eslint eslint-config-next @eslint/eslintrc
   ```

5. Apply the database schema to the configured Turso database:

   ```sh
   npm run db:push
   ```

6. Start the app:

   ```sh
   npm run dev
   ```

## Environment

`NEXT_PUBLIC_*` values are intentionally public client configuration. Keep all other provider secrets private and never commit `.env.local`.

Public room links let anyone join without signing in. Private rooms require the room password before the browser, chat, reactions, or participant presence can be accessed, except for the configured site administrator and room host. The site administrator is protected from being kicked by room hosts. New private-room passwords must be 4–128 characters. Private-room access is granted with a signed, HTTP-only cookie and expires after eight hours; its signature uses a dedicated `ROOM_ACCESS_SECRET`, separate from Clerk credentials. Generate it with `openssl rand -base64 32` and store it only in your environment secret manager. The room host can email an invitation; for a private room, share the password separately.

Guests receive a random, room-scoped HTTP-only session cookie. Chat, kicks, and Pusher presence derive a public member ID from that private cookie, so the session secret is never sent in message bodies or Pusher authorization parameters. Existing guests receive a new identity the next time they join.

Nicknames are room-local. The People list shows active participants and identifies the host; the host can toggle their own browser control, grant or revoke control for individual viewers, and remove participants. Removed members are blocked from rejoining that room until it closes. Apply the updated database schema with `npm run db:push` before deploying. Pusher presence authorization is handled by `/api/pusher/auth`.

The shared browser includes a Picture-in-Picture control on browsers that support native video PiP. Availability depends on the viewer's browser and device.

The room lobby shows live participant avatars and counts for public rooms and private rooms the viewer has unlocked. Locked private-room rosters stay hidden.

The room lobby shows the host's active browser tab title as "Now watching." Titles are detected automatically, may describe a non-movie page, and are visible only to viewers allowed to see that room.

Hosts must enter a room name before creating a room and can choose public access or a private room protected by a password (minimum four characters). Signed-in users can browse active public and private rooms on the landing page. Each participant sees their own elapsed time in the room.

Signed-in users can edit a unique account name and profile picture from Profile settings. Account names are limited to letters, numbers, and spaces and can be changed once every seven days. Room nicknames use the same character rule and can be changed twice in a rolling seven-day window. These limits are enforced by the API and database, not only by the UI.

Signed-in users can request a self-attested Man or Woman verification badge from Profile settings. Set the server-only `ADMIN_CLERK_USER_ID` to the administrator's Clerk user ID (for example, `user_...`) in Vercel. This account can join private rooms without their password and cannot be kicked by room hosts; it does not receive room-host browser control unless it created that room. The administrator can also approve or reject verification requests there. Rejected users can reapply after 24 hours; approved badges appear beside names in chat and the participant list.

Chat supports text and JPEG, PNG, WebP, or GIF image messages up to 5 MB each, with a 50 MB aggregate image-storage cap per room, inline replies, host-managed pinned messages, typing indicators, and six reactions. Image usage is reserved atomically per room. Original image bytes are stored as a base64-encoded string in Turso's `messages.image_data` TEXT column; image access is restricted to room members and base64 is not sent through Pusher. Enable client events in the Pusher app settings for typing indicators.

Guests can join rooms and read chat, but must sign in to send messages or reactions.

Abuse controls use shared Turso-backed fixed-window counters for room unlocks (10 attempts per IP and room every 15 minutes), invitations (5 per signed-in user per hour), and Pusher authorization. Room creation and chat requests have no request-count rate limit. Chat image uploads remain limited to 5 MB per image and 50 MB of stored images per room. Configure Turso and apply the schema before deploying these controls.

Pusher presence channels support up to 100 members, which limits the live participant list for each room. This is separate from Hyperbeam viewer access; the app does not enforce a hard 100-viewer cap on the shared browser.

Room capacity is two Hyperbeam sessions per configured API key, up to ten total with all five keys. Set `HYPERBEAM_API_KEY` through `HYPERBEAM_API_KEY_5` to keys from the separate Hyperbeam developer accounts; each room stores its key slot so cleanup uses the same account that created it. Keep each key assigned to its slot while rooms created with it are active. A capacity slot is reserved before Hyperbeam is called so simultaneous requests cannot exceed the configured limit. The lobby and room-creation check reconcile stale, empty rooms against Pusher presence; enable Pusher's `channel_vacated` webhook for immediate cleanup and point it to `https://weraveparty.me/api/pusher/webhook` (use your deployed app URL). The webhook signature is verified with the Pusher server credentials. The app checks live presence before deleting a room and calls Hyperbeam to delete the VM. Hyperbeam's configured five-minute offline timeout remains a fallback if VM deletion fails.

Clerk continues to manage accounts and new-device sign-in. Enable email code or email-link sign-in in the Clerk Dashboard. Resend sends room-invitation emails from your verified domain; it is not a separate authentication system.

Verify `weraveparty.me` in Resend and configure the domain's requested DNS records before sending production invitations. Set `RESEND_FROM_EMAIL` to an address on that verified domain, such as `WeRaveParty <invites@weraveparty.me>`.

To deliver Clerk authentication emails through Resend as well, configure Clerk's custom SMTP provider if that option is available for your Clerk instance:

```text
Host: smtp.resend.com
Port: 587
Username: resend
Password: your Resend API key
```

Resend SMTP requires a verified sending domain. Otherwise, Clerk continues to send its own sign-in emails while Resend sends room invites.

## Deploy on Vercel

Add these values in **Vercel → Project → Settings → Environment Variables**. Add them to every environment where the app should run (Production, Preview, and/or Development), then redeploy after changing them.

Production uses `https://weraveparty.me` as its canonical host; `www.weraveparty.me` redirects there so Clerk sessions and invitation links use the same origin. Set `APP_URL` to the canonical host. If you previously signed in on `www`, sign in again after the redirect.

```text
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
CLERK_SECRET_KEY
ROOM_ACCESS_SECRET
ADMIN_CLERK_USER_ID
TURSO_DATABASE_URL
TURSO_AUTH_TOKEN
HYPERBEAM_API_KEY
HYPERBEAM_API_KEY_2
HYPERBEAM_API_KEY_3
HYPERBEAM_API_KEY_4
HYPERBEAM_API_KEY_5
RESEND_API_KEY
RESEND_FROM_EMAIL
APP_URL
PUSHER_APP_ID
PUSHER_KEY
PUSHER_SECRET
PUSHER_CLUSTER
NEXT_PUBLIC_PUSHER_KEY
NEXT_PUBLIC_PUSHER_CLUSTER
```

Use the same Pusher key and cluster in both the server (`PUSHER_KEY`, `PUSHER_CLUSTER`) and browser (`NEXT_PUBLIC_PUSHER_KEY`, `NEXT_PUBLIC_PUSHER_CLUSTER`) variables. Keep secret keys private; only the `NEXT_PUBLIC_*` values are exposed to the browser. Before the first deployment, run `npm run db:push` against the production Turso database.

If room creation reports `no such table: rooms`, the production Turso database has not been initialized. Put the production `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` from Vercel in your local, git-ignored `.env.local`, then run `npm run db:push` from this project. The Drizzle config loads `.env.local` and applies the schema to that database; never commit or share the token.

Run `npm run db:push` after deploying schema changes. The current schema adds `is_public`, `password_hash`, `hyperbeam_key_slot`, `image_bytes_used`, and `now_watching` columns to `rooms`. Until `now_watching` is applied, room loading and discovery continue without titles; title updates remain unavailable. The old nullable `cover_image_data` and `cover_image_mime_type` columns remain in the schema to preserve existing database data, but room covers are no longer used. It also adds `avatar_url`, `image_data`, `image_mime_type`, `reply_to_message_id`, and `is_pinned` columns to `messages`, and creates the `message_reactions`, `profiles`, `verification_requests`, `room_nicknames`, `nickname_change_limits`, `api_rate_limits`, `room_capacity_slots`, and `room_kicks` tables. If applying manually in the Turso SQL Console, run each statement only if that column/table does not already exist:

```sql
ALTER TABLE rooms ADD COLUMN is_public INTEGER NOT NULL DEFAULT 1;
ALTER TABLE rooms ADD COLUMN password_hash TEXT;
ALTER TABLE rooms ADD COLUMN hyperbeam_key_slot INTEGER NOT NULL DEFAULT 1;
ALTER TABLE rooms ADD COLUMN image_bytes_used INTEGER;
ALTER TABLE rooms ADD COLUMN now_watching TEXT;
ALTER TABLE rooms ADD COLUMN cover_image_data TEXT;
ALTER TABLE rooms ADD COLUMN cover_image_mime_type TEXT;
ALTER TABLE messages ADD COLUMN avatar_url TEXT;
ALTER TABLE messages ADD COLUMN image_data TEXT;
ALTER TABLE messages ADD COLUMN image_mime_type TEXT;
ALTER TABLE messages ADD COLUMN reply_to_message_id TEXT;
ALTER TABLE messages ADD COLUMN is_pinned INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS message_reactions (
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  emoji TEXT NOT NULL,
  PRIMARY KEY (message_id, user_id)
);

CREATE TABLE IF NOT EXISTS profiles (
  user_id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  normalized_name TEXT NOT NULL UNIQUE,
  avatar_url TEXT,
  name_changed_at INTEGER,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS verification_requests (
  user_id TEXT PRIMARY KEY,
  requested_badge TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  requested_at INTEGER NOT NULL DEFAULT (unixepoch()),
  reviewed_at INTEGER,
  reviewed_by TEXT,
  reapply_at INTEGER
);

CREATE TABLE IF NOT EXISTS room_nicknames (
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  is_custom INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (room_id, user_id),
  UNIQUE (room_id, normalized_name)
);

CREATE TABLE IF NOT EXISTS nickname_change_limits (
  user_id TEXT PRIMARY KEY,
  window_started_at INTEGER NOT NULL,
  changes_count INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS api_rate_limits (
  key TEXT PRIMARY KEY,
  window_started_at INTEGER NOT NULL,
  request_count INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS room_capacity_slots (
  slot INTEGER PRIMARY KEY,
  room_id TEXT UNIQUE REFERENCES rooms(id) ON DELETE CASCADE,
  reservation_id TEXT UNIQUE,
  reservation_expires_at INTEGER
);

CREATE TABLE IF NOT EXISTS room_kicks (
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (room_id, member_id)
);
```

After applying the new schema, refresh the signed-in lobby or create a room. Existing active rooms are accounted for when the app next reserves capacity. Configure the Pusher webhook before relying on automatic empty-room deletion.

Set `APP_URL` to `https://weraveparty.me` in Vercel. Verify that domain in Resend, set `RESEND_FROM_EMAIL` to `WeRaveParty <invites@weraveparty.me>`, and keep `RESEND_API_KEY` secret. For Clerk sign-in emails through Resend, use the Resend SMTP credentials in Clerk's custom SMTP settings if available for your instance; otherwise Clerk's built-in delivery still handles sign-in.

## Project layout

```text
.
├── .env.example
├── .gitignore
├── eslint.config.mjs
├── drizzle.config.ts
├── next.config.ts
├── package.json
├── postcss.config.mjs
├── public/
│   ├── badges/
│   │   ├── moderator.gif
│   │   ├── favcon.png
│   │   ├── logo.png
│   │   ├── verified-man.gif
│   │   └── verified-woman.gif
│   └── xmass.gif
├── src/
│   ├── middleware.ts
│   ├── app/
│   │   ├── api/
│   │   │   ├── chat/route.ts
│   │   │   ├── chat/reactions/route.ts
│   │   │   ├── pusher/auth/route.ts
│   │   │   ├── pusher/webhook/route.ts
│   │   │   ├── profile/route.ts
│   │   │   ├── profile/avatar/route.ts
│   │   │   ├── verification/
│   │   │   │   ├── [userId]/route.ts
│   │   │   │   └── route.ts
│   │   │   └── rooms/
│   │   │       ├── [roomId]/route.ts
│   │   │       ├── [roomId]/nickname/route.ts
│   │   │       ├── [roomId]/invite/route.ts
│   │   │       ├── [roomId]/control/route.ts
│   │   │       ├── [roomId]/unlock/route.ts
│   │   │       ├── discover/route.ts
│   │   │       └── route.ts
│   │   ├── room/[roomId]/page.tsx
│   │   ├── globals.css
│   │   ├── layout.tsx
│   │   └── page.tsx
│   ├── components/
│   │   ├── chat-panel.tsx
│   │   ├── home-page.tsx
│   │   ├── profile-settings.tsx
│   │   ├── room-directory.tsx
│   │   ├── room-presence.tsx
│   │   ├── room-client.tsx
│   │   ├── virtual-browser.tsx
│   │   └── user-badge.tsx
│   ├── db/
│   │   ├── index.ts
│   │   └── schema.ts
│   ├── lib/
│   │   ├── profile-events.ts
│   │   ├── badge-types.ts
│   │   ├── user-badge-data.ts
│   │   ├── room-capacity.ts
│   │   ├── pusher.ts
│   │   ├── room-access.ts
│   │   └── validation.ts
│   └── types.d.ts
├── tailwind.config.ts
└── tsconfig.json
```
