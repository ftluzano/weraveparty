import Image from "next/image";
import type { UserBadgeType } from "@/lib/badge-types";

const badgeAssets: Record<UserBadgeType, { src: string; label: string }> = {
  moderator: { src: "/badges/moderator.gif", label: "WeRaveParty moderator" },
  man: { src: "/badges/verified-man.gif", label: "Verified man" },
  woman: { src: "/badges/verified-woman.gif", label: "Verified woman" },
};

export function UserBadge({ badgeType }: { badgeType: UserBadgeType | null }) {
  if (!badgeType) return null;
  const badge = badgeAssets[badgeType];

  return (
    <Image
      src={badge.src}
      alt={badge.label}
      title={badge.label}
      width={18}
      height={18}
      unoptimized
      className="inline-block h-[18px] w-[18px] shrink-0 object-contain align-middle"
    />
  );
}
