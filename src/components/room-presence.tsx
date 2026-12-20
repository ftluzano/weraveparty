"use client";

import Pusher, { type PresenceChannel } from "pusher-js";
import { useEffect, type Dispatch, type SetStateAction } from "react";
import { isUserBadgeType, type UserBadgeType } from "@/lib/badge-types";
import { isRecord } from "@/lib/validation";

export type RoomMember = {
  id: string;
  name: string;
  avatarUrl: string | null;
  isHost: boolean;
  browserUserId: string;
  canControl: boolean;
  badgeType: UserBadgeType | null;
};

function readMember(value: unknown): RoomMember | null {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    !isRecord(value.info)
  ) {
    return null;
  }

  const info = value.info;
  if (
    typeof info.name !== "string" ||
    (info.avatarUrl !== undefined && info.avatarUrl !== null && typeof info.avatarUrl !== "string") ||
    typeof info.isHost !== "boolean" ||
    typeof info.browserUserId !== "string" ||
    typeof info.canControl !== "boolean" ||
    (info.badgeType !== undefined && info.badgeType !== null && !isUserBadgeType(info.badgeType))
  ) {
    return null;
  }

  return {
    id: value.id,
    name: info.name,
    avatarUrl: typeof info.avatarUrl === "string" ? info.avatarUrl : null,
    isHost: info.isHost,
    browserUserId: info.browserUserId,
    canControl: info.canControl,
    badgeType: isUserBadgeType(info.badgeType) ? info.badgeType : null,
  };
}

export function RoomPresence({
  roomId,
  guestId,
  name,
  browserUserId,
  onMembersChange,
  onError,
}: {
  roomId: string;
  guestId: string;
  name: string;
  browserUserId: string;
  onMembersChange: Dispatch<SetStateAction<RoomMember[]>>;
  onError: (message: string) => void;
}) {
  useEffect(() => {
    const key = process.env.NEXT_PUBLIC_PUSHER_KEY;
    const cluster = process.env.NEXT_PUBLIC_PUSHER_CLUSTER;

    if (!key || !cluster) {
      onError("The participant list is not configured.");
      return;
    }

    const pusher = new Pusher(key, {
      cluster,
      channelAuthorization: {
        endpoint: "/api/pusher/auth",
        transport: "ajax",
        paramsProvider: () => ({
          roomId,
          guestId,
          name,
          browserUserId,
        }),
      },
    });
    const channel = pusher.subscribe(`presence-room-${roomId}`) as PresenceChannel;

    function syncMembers() {
      const currentMembers: RoomMember[] = [];
      channel.members.each((candidate: unknown) => {
        const member = readMember(candidate);
        if (member) currentMembers.push(member);
      });
      onMembersChange(currentMembers);
    }

    channel.bind("pusher:subscription_succeeded", syncMembers);
    channel.bind("pusher:member_added", syncMembers);
    channel.bind("pusher:member_removed", syncMembers);
    channel.bind("pusher:subscription_error", () => {
      onError("Could not load room participants. Check the room connection and try again.");
    });
    channel.bind("room-control-updated", (payload: unknown) => {
      if (
        !isRecord(payload) ||
        typeof payload.memberId !== "string" ||
        typeof payload.enabled !== "boolean"
      ) {
        return;
      }

      const { memberId, enabled } = payload;
      onMembersChange((currentMembers) =>
        currentMembers.map((member) =>
          member.id === memberId
            ? { ...member, canControl: enabled }
            : member,
        ),
      );
    });
    channel.bind("user-badge-updated", (payload: unknown) => {
      if (
        !isRecord(payload) ||
        typeof payload.userId !== "string" ||
        (payload.badgeType !== null && !isUserBadgeType(payload.badgeType))
      ) {
        return;
      }

      onMembersChange((currentMembers) =>
        currentMembers.map((member) =>
          member.id === payload.userId
            ? { ...member, badgeType: isUserBadgeType(payload.badgeType) ? payload.badgeType : null }
            : member,
        ),
      );
    });
    const updateMemberProfile = (payload: unknown) => {
      if (
        !isRecord(payload) ||
        typeof payload.userId !== "string" ||
        typeof payload.name !== "string" ||
        (payload.avatarUrl !== null && typeof payload.avatarUrl !== "string")
      ) {
        return;
      }
      const { userId, name, avatarUrl } = payload;
      onMembersChange((currentMembers) =>
        currentMembers.map((member) =>
          member.id === userId
            ? {
                ...member,
                name,
                avatarUrl: typeof avatarUrl === "string" ? avatarUrl : null,
              }
            : member,
        ),
      );
    };
    channel.bind("profile-updated", updateMemberProfile);
    channel.bind("nickname-updated", updateMemberProfile);

    return () => {
      channel.unbind_all();
      pusher.unsubscribe(`presence-room-${roomId}`);
      pusher.disconnect();
    };
  }, [browserUserId, guestId, name, onError, onMembersChange, roomId]);

  return null;
}
