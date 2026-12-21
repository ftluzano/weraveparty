const hyperbeamApiKeys = [
  process.env.HYPERBEAM_API_KEY,
  process.env.HYPERBEAM_API_KEY_2,
  process.env.HYPERBEAM_API_KEY_3,
  process.env.HYPERBEAM_API_KEY_4,
  process.env.HYPERBEAM_API_KEY_5,
];

export const HYPERBEAM_ROOMS_PER_ACCOUNT = 2;

export function getConfiguredHyperbeamKeySlots(): number[] {
  const seenKeys = new Set<string>();
  return hyperbeamApiKeys.flatMap((apiKey, index) => {
    const normalizedKey = apiKey?.trim();
    if (!normalizedKey || seenKeys.has(normalizedKey)) return [];
    seenKeys.add(normalizedKey);
    return [index + 1];
  });
}

export function getHyperbeamRoomCapacity(): number {
  return getConfiguredHyperbeamKeySlots().length * HYPERBEAM_ROOMS_PER_ACCOUNT;
}

export function getHyperbeamApiKey(keySlot: number): string | null {
  if (!Number.isInteger(keySlot) || keySlot < 1 || keySlot > hyperbeamApiKeys.length) {
    return null;
  }
  return hyperbeamApiKeys[keySlot - 1]?.trim() || null;
}

export function getHyperbeamKeySlotForCapacitySlot(capacitySlot: number): number {
  return Math.ceil(capacitySlot / HYPERBEAM_ROOMS_PER_ACCOUNT);
}
