// Server-verified episode ad gate (LayarDrama-style mechanics,
// owner-approved 14 Dec 2026; no Telegram free pass).
//
// Mechanics:
// - Episode 1 is always free.
// - Following episodes are grouped in blocks of 4: [2-5], [6-9],
//   [10-13], [14-17], ...
// - Entering a locked block requires opening 2 sponsor ads in
//   sequence: step 1 is always the first link below, step 2 is
//   always the second link. Each click is recorded by the server
//   (POST /api/ads/unlock with adStep 1, then 2); the server
//   enforces the exact URL per step and the 1-before-2 order.
// - Progress and unlocks live on the server (episode_ad_unlocks),
//   keyed by actor (signed-in user or signed anonymous cookie) and
//   media key (`provider:bookId`). A completed block stays unlocked
//   for 24 hours. Browser storage is NOT a source of truth anymore.
// - A single-feature movie is gated as block start 2 (the caller
//   passes gate episode 2), so films follow the same rule.

export const AD_GATE_BLOCK_SIZE = 4;
export const REQUIRED_ADS_PER_BLOCK = 2;

export const AD_GATE_LINKS: readonly [string, string] = [
  'https://affectionatestorage.com/b.3MVe0/P-3jpHv/b/mRVNJFZ/Da0T3/NwjeYNxuNbjyY/xzL-Tycu2yNTjRE/2WNyjLUF',
  'https://uplcm.com/4/12485887',
];

/** The exact sponsor URL required for a gate step (1 or 2). */
export function adGateUrlForStep(step: 1 | 2): string {
  return AD_GATE_LINKS[step - 1];
}

/** True when `url` is the exact sponsor URL required for `step`. */
export function isAdGateUrlForStep(url: string, step: 1 | 2): boolean {
  return (url || '').trim() === adGateUrlForStep(step);
}

/**
 * Block start for an episode. Episode 1 is free and returns 0.
 * Episodes 2-5 -> 2, 6-9 -> 6, 10-13 -> 10, and so on.
 */
export function adGateBlockStart(episodeNumber: number): number {
  if (!Number.isFinite(episodeNumber)) return 0;
  const ep = Math.floor(episodeNumber);
  if (ep < 2) return 0;
  return 2 + Math.floor((ep - 2) / AD_GATE_BLOCK_SIZE) * AD_GATE_BLOCK_SIZE;
}

/** Inclusive episode range covered by the block containing an episode. */
export function adGateBlockRange(
  episodeNumber: number,
  totalEpisodes = 0
): { start: number; end: number } {
  const start = adGateBlockStart(episodeNumber);
  if (start === 0) return { start: 1, end: 1 };
  const rawEnd = start + AD_GATE_BLOCK_SIZE - 1;
  const end =
    totalEpisodes > 0 && totalEpisodes >= start
      ? Math.min(rawEnd, Math.floor(totalEpisodes))
      : rawEnd;
  return { start, end };
}

/**
 * True when playing this episode requires the ad gate first.
 * `unlockedBlockStarts` holds server-verified block starts
 * (2, 6, 10, ...), not block indexes.
 */
export function needsAdGate(
  episodeNumber: number,
  unlockedBlockStarts: readonly number[],
  adsCompletedForBlock?: number
): boolean {
  const blockStart = adGateBlockStart(episodeNumber);
  if (blockStart < 2) return false;
  if (typeof adsCompletedForBlock === 'number') {
    return (
      adsCompletedForBlock < REQUIRED_ADS_PER_BLOCK ||
      !unlockedBlockStarts.includes(blockStart)
    );
  }
  return !unlockedBlockStarts.includes(blockStart);
}

// --- Server unlock status / commit ---

// The anonymous actor normally rides in an HttpOnly cookie set by
// the server. The signed token is also returned in the response so
// embedded contexts where the cookie cannot stick can present it
// back via header; it is kept in memory only, never persisted.
let memoryAdActorToken = '';

export function _resetAdGateActorTokenForTest(): void {
  memoryAdActorToken = '';
}

function clampAdsCompleted(value: unknown): 0 | 1 | 2 {
  const n = Number(value);
  if (n >= 2) return 2;
  if (n >= 1) return 1;
  return 0;
}

function rememberActorToken(data: { actorToken?: unknown }): void {
  if (typeof data.actorToken === 'string' && data.actorToken.includes('.')) {
    memoryAdActorToken = data.actorToken;
  }
}

function actorHeaders(): Record<string, string> {
  return memoryAdActorToken ? { 'X-KD-Ad-Token': memoryAdActorToken } : {};
}

export interface AdUnlockStatus {
  ok: boolean;
  mediaKey: string;
  unlockedBlocks: number[];
  blockStart: number;
  blockEnd: number;
  adsCompleted: 0 | 1 | 2;
  allowed: boolean;
  adUrls: string[];
}

export async function fetchAdUnlockStatus(
  mediaKey: string,
  episodeNumber: number
): Promise<AdUnlockStatus> {
  const cleanKey = (mediaKey || '').trim().slice(0, 160);
  const blockStart = adGateBlockStart(episodeNumber);
  const fallback: AdUnlockStatus = {
    ok: false,
    mediaKey: cleanKey,
    unlockedBlocks: [],
    blockStart,
    blockEnd: blockStart > 0 ? blockStart + AD_GATE_BLOCK_SIZE - 1 : 1,
    adsCompleted: 0,
    allowed: blockStart === 0,
    adUrls: [],
  };
  if (!cleanKey) return fallback;

  try {
    const params = new URLSearchParams({
      mediaKey: cleanKey,
      ep: String(Math.max(1, Math.floor(episodeNumber) || 1)),
    });
    const res = await fetch(`/api/ads/unlock-status?${params.toString()}`, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: actorHeaders(),
    });
    const data = (await res.json()) as Partial<AdUnlockStatus> & {
      actorToken?: string;
    };
    rememberActorToken(data);
    const resolvedBlockStart =
      typeof data.blockStart === 'number' ? data.blockStart : blockStart;
    const adsCompleted =
      resolvedBlockStart === 0 ? 0 : clampAdsCompleted(data.adsCompleted);
    return {
      ok: Boolean(data.ok),
      mediaKey: cleanKey,
      unlockedBlocks: Array.isArray(data.unlockedBlocks)
        ? data.unlockedBlocks
            .map((n) => Number(n))
            .filter((n) => Number.isInteger(n) && n >= 2)
        : [],
      blockStart: resolvedBlockStart,
      blockEnd:
        typeof data.blockEnd === 'number'
          ? data.blockEnd
          : resolvedBlockStart > 0
            ? resolvedBlockStart + AD_GATE_BLOCK_SIZE - 1
            : 1,
      adsCompleted,
      allowed:
        resolvedBlockStart === 0
          ? true
          : Boolean(data.allowed) && adsCompleted === REQUIRED_ADS_PER_BLOCK,
      adUrls: Array.isArray(data.adUrls)
        ? data.adUrls.filter(
            (u): u is string => typeof u === 'string' && u.length > 0
          )
        : [],
    };
  } catch {
    return fallback;
  }
}

export interface AdUnlockCommit extends AdUnlockStatus {
  reason?: string;
  error?: string;
}

export async function commitAdUnlockStep(input: {
  mediaKey: string;
  episodeNumber: number;
  adUrl: string;
  adStep: 1 | 2;
}): Promise<AdUnlockCommit> {
  const cleanKey = (input.mediaKey || '').trim().slice(0, 160);
  const blockStart = adGateBlockStart(input.episodeNumber);
  const fallback: AdUnlockCommit = {
    ok: false,
    mediaKey: cleanKey,
    unlockedBlocks: [],
    blockStart,
    blockEnd: blockStart > 0 ? blockStart + AD_GATE_BLOCK_SIZE - 1 : 1,
    adsCompleted: 0,
    allowed: blockStart === 0,
    adUrls: [],
  };
  if (!cleanKey || blockStart < 2) return { ...fallback, ok: blockStart === 0 };

  try {
    const res = await fetch('/api/ads/unlock', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...actorHeaders() },
      body: JSON.stringify({
        mediaKey: cleanKey,
        episodeNumber: Math.floor(input.episodeNumber),
        adUrl: input.adUrl,
        adStep: input.adStep,
      }),
    });
    const data = (await res.json()) as Partial<AdUnlockCommit> & {
      actorToken?: string;
    };
    rememberActorToken(data);
    const resolvedBlockStart =
      typeof data.blockStart === 'number' ? data.blockStart : blockStart;
    const adsCompleted = clampAdsCompleted(data.adsCompleted);
    return {
      ok: Boolean(data.ok),
      reason: data.reason,
      error: data.error,
      mediaKey: cleanKey,
      unlockedBlocks: Array.isArray(data.unlockedBlocks)
        ? data.unlockedBlocks
            .map((n) => Number(n))
            .filter((n) => Number.isInteger(n) && n >= 2)
        : [],
      blockStart: resolvedBlockStart,
      blockEnd:
        typeof data.blockEnd === 'number'
          ? data.blockEnd
          : resolvedBlockStart + AD_GATE_BLOCK_SIZE - 1,
      adsCompleted,
      allowed:
        Boolean(data.allowed) && adsCompleted === REQUIRED_ADS_PER_BLOCK,
      adUrls: Array.isArray(data.adUrls)
        ? data.adUrls.filter(
            (u): u is string => typeof u === 'string' && u.length > 0
          )
        : [],
    };
  } catch (err) {
    return {
      ...fallback,
      error: err instanceof Error ? err.message : 'Network error',
    };
  }
}
