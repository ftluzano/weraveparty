# WeRaveParty

WeRaveParty is a mobile-first co-watching room built with Next.js, Hyperbeam, Pusher, Clerk, and Turso.

## Setup

1. Install Node.js 20 or newer and copy `.env.example` to `.env.local`.
2. Fill in the Clerk, Turso, Hyperbeam, Pusher, and Resend credentials.
3. Install dependencies:

   ```sh
   npm install next@15 react@19 react-dom@19 @clerk/nextjs @libsql/client drizzle-orm @hyperbeam/iframe pusher pusher-js resend lucide-react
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

Room links are bearer links: anyone who has a link can open the room directly and join its browser and chat without signing in. The room host can also email an invitation from the browser toolbar.

Nicknames are room-local. The People list shows active participants and identifies the host; only the host can grant or revoke browser control for individual viewers. Pusher presence authorization is handled by `/api/pusher/auth`.

Hosts must enter a room name before creating a room. Each participant sees their own elapsed time in the room.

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

```text
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
CLERK_SECRET_KEY
TURSO_DATABASE_URL
TURSO_AUTH_TOKEN
HYPERBEAM_API_KEY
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

Chat reactions require the `message_reactions` table. Apply it to the same production database with `npm run db:push`, or run this in the Turso SQL Console:

```sql
CREATE TABLE IF NOT EXISTS message_reactions (
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  emoji TEXT NOT NULL,
  PRIMARY KEY (message_id, user_id)
);
```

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
│   ├── werave-wordmark.png
│   ├── werave-logo.png
│   └── xmass.gif
├── src/
│   ├── middleware.ts
│   ├── app/
│   │   ├── api/
│   │   │   ├── chat/route.ts
│   │   │   ├── chat/reactions/route.ts
│   │   │   ├── pusher/auth/route.ts
│   │   │   └── rooms/
│   │   │       ├── [roomId]/route.ts
│   │   │       ├── [roomId]/invite/route.ts
│   │   │       ├── [roomId]/control/route.ts
│   │   │       └── route.ts
│   │   ├── room/[roomId]/page.tsx
│   │   ├── globals.css
│   │   ├── layout.tsx
│   │   └── page.tsx
│   ├── components/
│   │   ├── chat-panel.tsx
│   │   ├── home-page.tsx
│   │   ├── room-presence.tsx
│   │   ├── room-client.tsx
│   │   └── virtual-browser.tsx
│   ├── db/
│   │   ├── index.ts
│   │   └── schema.ts
│   ├── lib/
│   │   ├── pusher.ts
│   │   └── validation.ts
│   └── types.d.ts
├── tailwind.config.ts
└── tsconfig.json
```
