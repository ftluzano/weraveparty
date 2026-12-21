import { RoomClientLoader } from "@/components/room-client-loader";

export default async function RoomPage({
  params,
}: {
  params: Promise<{ roomId: string }>;
}) {
  const { roomId } = await params;
  return <RoomClientLoader roomId={roomId} />;
}
