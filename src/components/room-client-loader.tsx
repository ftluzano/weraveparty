"use client";

import dynamic from "next/dynamic";

const RoomClient = dynamic(
  () => import("@/components/room-client").then((module) => module.RoomClient),
  { ssr: false },
);

export function RoomClientLoader({ roomId }: { roomId: string }) {
  return <RoomClient roomId={roomId} />;
}
