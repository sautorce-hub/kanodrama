// Playback resilience helpers for the Mola gateway and media proxies.
//
// Investigation (14 Dec 2026) showed ~44% of /api/mola/*/stream
// requests not succeeding immediately (502 timeouts, 429 rate
// limits), clients retrying many parameter variants against the same
// struggling upstream, and a hard 15s abort cutting slow-but-healthy
// media downloads mid-flow. These helpers implement the server side
// of the fix: per-provider 429 cooldown, short-lived caching of
// successful stream responses, bounded stale detail payloads, and
// TTFB + idle timeouts instead of whole-body deadlines.

export const STREAM_CACHE_TTL_MS = 5 * 60 * 1000;
// Detail/episode payloads may be served stale while revalidating, but
// not forever: past this age beyond expiry they can carry expired
// signed stream URLs, so the gateway fetches fresh instead (and only
// falls back to the stale copy if the fresh fetch fails).
export const DETAIL_STALE_MAX_AGE_MS = 60 * 60 * 1000;

export function isMolaStreamPath(rawPath: string): boolean {
  const pathname = rawPath.split('?')[0].toLowerCase();
  return pathname.endsWith('/stream') || pathname.endsWith('/stream_plain');
}

export function shouldServeStaleDetail(
  expiresAt: number,
  now: number = Date.now()
): boolean {
  return now <= expiresAt + DETAIL_STALE_MAX_AGE_MS;
}

// --- Per-provider upstream 429 cooldown ---

export const UPSTREAM_COOLDOWN_BASE_MS = 20_000;
export const UPSTREAM_COOLDOWN_MAX_MS = 120_000;
const UPSTREAM_STRIKE_DECAY_MS = 5 * 60 * 1000;

interface CooldownEntry {
  until: number;
  strikes: number;
  lastStrikeAt: number;
}

export class UpstreamCooldownTracker {
  private entries = new Map<string, CooldownEntry>();

  cooldownRemainingMs(segment: string, now: number = Date.now()): number {
    const entry = this.entries.get(segment);
    if (!entry) return 0;
    return Math.max(0, entry.until - now);
  }

  noteRateLimited(segment: string, now: number = Date.now()): number {
    const prev = this.entries.get(segment);
    const strikes =
      prev && now - prev.lastStrikeAt < UPSTREAM_STRIKE_DECAY_MS
        ? prev.strikes + 1
        : 1;
    const cooldownMs = Math.min(
      UPSTREAM_COOLDOWN_BASE_MS * 2 ** (strikes - 1),
      UPSTREAM_COOLDOWN_MAX_MS
    );
    this.entries.set(segment, {
      until: now + cooldownMs,
      strikes,
      lastStrikeAt: now,
    });
    return cooldownMs;
  }

  noteSuccess(segment: string): void {
    this.entries.delete(segment);
  }

  reset(): void {
    this.entries.clear();
  }
}

// --- TTFB + idle timeout ---

export interface IdleTimeoutController {
  signal: AbortSignal;
  /** Call once response headers arrive: switches TTFB deadline to idle. */
  headersReceived: () => void;
  /** Call on every body chunk: resets the idle deadline. */
  touch: () => void;
  abort: () => void;
  dispose: () => void;
}

export function createIdleTimeoutController(
  ttfbMs: number,
  idleMs: number
): IdleTimeoutController {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let phase: 'ttfb' | 'idle' | 'done' = 'ttfb';

  const arm = (ms: number) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => controller.abort(), ms);
    if (typeof timer === 'object' && timer && 'unref' in timer) {
      (timer as { unref: () => void }).unref();
    }
  };
  arm(ttfbMs);

  return {
    signal: controller.signal,
    headersReceived() {
      if (phase === 'ttfb') {
        phase = 'idle';
        arm(idleMs);
      }
    },
    touch() {
      if (phase === 'idle') arm(idleMs);
    },
    abort() {
      controller.abort();
    },
    dispose() {
      phase = 'done';
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}

export async function readBodyWithIdleTimeout(
  body: ReadableStream<Uint8Array> | null,
  touch: () => void
): Promise<Buffer> {
  if (!body) return Buffer.alloc(0);
  const reader = body.getReader();
  const chunks: Buffer[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        touch();
        chunks.push(Buffer.from(value));
      }
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}
