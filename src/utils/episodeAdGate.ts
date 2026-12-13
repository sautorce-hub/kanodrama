// Episode ad interstitial gate logic.
//
// Mechanics (owner-approved 13 Dec 2026):
// - Episode 1 is always free.
// - Following episodes are grouped in blocks of 5: [2-6], [7-11],
//   [12-16], [17-21], ...
// - Before playing an episode whose block is not yet unlocked, an
//   interstitial with two optional ad buttons and a 10-second
//   countdown is shown. Clicking the ads is NOT required; after the
//   countdown the viewer continues and that block is unlocked.
// - Unlocked blocks are stored per drama in localStorage, so jumping
//   straight to a far episode triggers one interstitial for the
//   destination block, and going back never triggers the gate.

export const AD_GATE_BLOCK_SIZE = 5;
export const AD_GATE_COUNTDOWN_SECONDS = 10;

export const AD_GATE_LINKS: readonly string[] = [
  'https://affectionatestorage.com/b.3MVe0/P-3jpHv/b/mRVNJFZ/Da0T3/NwjeYNxuNbjyY/xzL-Tycu2yNTjRE/2WNyjLUF',
  'https://uplcm.com/4/12485887',
];

/**
 * Block index for an episode. Episode 1 is free and returns -1.
 * Episodes 2-6 -> 0, 7-11 -> 1, 12-16 -> 2, and so on.
 */
export function adGateBlockIndex(episodeNumber: number): number {
  if (!Number.isFinite(episodeNumber) || episodeNumber <= 1) return -1;
  return Math.floor((episodeNumber - 2) / AD_GATE_BLOCK_SIZE);
}

/** Inclusive episode range covered by a block index. */
export function adGateBlockRange(blockIndex: number): {
  start: number;
  end: number;
} {
  const start = 2 + blockIndex * AD_GATE_BLOCK_SIZE;
  return { start, end: start + AD_GATE_BLOCK_SIZE - 1 };
}

export function adGateStorageKey(dramaId: string): string {
  return `kd_adgate_${dramaId}`;
}

export interface AdGateStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): AdGateStorage | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Read the list of unlocked block indexes for a drama. */
export function readUnlockedBlocks(
  dramaId: string,
  storage: AdGateStorage | null = defaultStorage()
): number[] {
  if (!storage || !dramaId) return [];
  try {
    const raw = storage.getItem(adGateStorageKey(dramaId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (v): v is number =>
        typeof v === 'number' && Number.isInteger(v) && v >= 0
    );
  } catch {
    return [];
  }
}

/** Persist a block as unlocked. Returns the updated list. */
export function unlockBlock(
  dramaId: string,
  blockIndex: number,
  storage: AdGateStorage | null = defaultStorage()
): number[] {
  const current = readUnlockedBlocks(dramaId, storage);
  if (blockIndex < 0 || current.includes(blockIndex)) return current;
  const next = [...current, blockIndex].sort((a, b) => a - b);
  if (storage && dramaId) {
    try {
      storage.setItem(adGateStorageKey(dramaId), JSON.stringify(next));
    } catch {
      // Storage unavailable (private mode etc.): gate will reappear
      // next time; playback itself is never blocked permanently.
    }
  }
  return next;
}

/** True when playing this episode requires the interstitial first. */
export function needsAdGate(
  episodeNumber: number,
  unlockedBlocks: readonly number[]
): boolean {
  const block = adGateBlockIndex(episodeNumber);
  if (block < 0) return false;
  return !unlockedBlocks.includes(block);
}
