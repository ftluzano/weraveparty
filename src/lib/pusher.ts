import Pusher from "pusher";

let pusher: Pusher | undefined;

export function getPusher(): Pusher {
  if (pusher) return pusher;

  const appId = process.env.PUSHER_APP_ID;
  const key = process.env.PUSHER_KEY;
  const secret = process.env.PUSHER_SECRET;
  const cluster = process.env.PUSHER_CLUSTER;

  if (!appId || !key || !secret || !cluster) {
    throw new Error("Pusher server credentials are not fully configured.");
  }

  pusher = new Pusher({ appId, key, secret, cluster, useTLS: true });
  return pusher;
}
