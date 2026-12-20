// Client-side signed playback URL cache & batch pre-signer.
// Avoids synchronous /api/stream/sign round-trips when switching
// quality tiers or downgrading resolution automatically.

interface CachedSignedEntry {
  signedUrl: string;
  expiresAt: number;
}

const signedCache = new Map<string, CachedSignedEntry>();
const inFlightSingleSigns = new Map<string, Promise<string>>();
const REFRESH_BUFFER_MS = 60_000;

// Same-origin proxy form of an external media URL. Playback fallbacks
// must use this instead of the raw source URL so the browser never
// requests a source host directly (HLS XHR / CORS video would carry
// our Origin; Referer is suppressed by the no-referrer policy).
export function toSameOriginProxyUrl(rawUrl: string): string {
  if (!rawUrl || isPassthroughUrl(rawUrl)) return rawUrl;
  if (/^https?:\/\//i.test(rawUrl)) {
    return `/api/proxy?url=${encodeURIComponent(rawUrl)}`;
  }
  if (rawUrl.startsWith('//')) {
    return `/api/proxy?url=${encodeURIComponent(`https:${rawUrl}`)}`;
  }
  return rawUrl;
}

function isPassthroughUrl(rawUrl: string): boolean {
  return (
    !rawUrl ||
    rawUrl.startsWith('/api/') ||
    rawUrl.startsWith('blob:') ||
    rawUrl.startsWith('data:')
  );
}

function cacheKey(rawUrl: string, uid: string): string {
  return `${uid || 'guest'}::${rawUrl}`;
}

function storeEntry(rawUrl: string, uid: string, signedUrl: string, expiresAt?: number): void {
  if (!rawUrl || !signedUrl) return;
  if (signedCache.size >= 160) {
    const first = signedCache.keys().next().value;
    if (first) signedCache.delete(first);
  }
  signedCache.set(cacheKey(rawUrl, uid), {
    signedUrl,
    expiresAt:
      typeof expiresAt === 'number' && Number.isFinite(expiresAt)
        ? expiresAt
        : Date.now() + 30 * 60_000,
  });
}

export function getCachedSignedUrl(rawUrl: string, uid = 'guest'): string | null {
  if (!rawUrl) return null;
  if (isPassthroughUrl(rawUrl)) return rawUrl;
  const key = cacheKey(rawUrl, uid);
  const hit = signedCache.get(key);
  if (hit && hit.expiresAt - REFRESH_BUFFER_MS > Date.now()) {
    return hit.signedUrl;
  }
  if (hit) signedCache.delete(key);
  return null;
}

export async function signPlaybackUrlCached(
  rawUrl: string,
  uid = 'guest'
): Promise<string> {
  if (!rawUrl || isPassthroughUrl(rawUrl)) {
    return rawUrl;
  }

  const instant = getCachedSignedUrl(rawUrl, uid);
  if (instant) return instant;

  const key = cacheKey(rawUrl, uid);
  const existing = inFlightSingleSigns.get(key);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const resp = await fetch('/api/stream/sign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: rawUrl, uid: uid || 'guest' }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as {
          ok?: boolean;
          signedUrl?: string;
          expiresAt?: number;
        };
        if (data?.ok && data.signedUrl) {
          storeEntry(rawUrl, uid, data.signedUrl, data.expiresAt);
          return data.signedUrl;
        }
      }
    } catch {
      // Signing failed: fall back to the same-origin proxy, never to a
      // direct source-host request from the browser.
    }
    return toSameOriginProxyUrl(rawUrl);
  })();

  inFlightSingleSigns.set(key, promise);
  try {
    return await promise;
  } finally {
    inFlightSingleSigns.delete(key);
  }
}

export async function preSignPlaybackUrls(
  rawUrls: readonly (string | undefined | null)[],
  uid = 'guest'
): Promise<void> {
  const uniquePending: string[] = [];
  const seen = new Set<string>();
  for (const item of rawUrls) {
    const clean = (item || '').trim();
    if (!clean || isPassthroughUrl(clean) || seen.has(clean)) continue;
    seen.add(clean);
    if (!getCachedSignedUrl(clean, uid)) {
      uniquePending.push(clean);
    }
  }
  if (uniquePending.length === 0) return;

  try {
    const resp = await fetch('/api/stream/sign', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        urls: uniquePending.slice(0, 12),
        uid: uid || 'guest',
      }),
    });
    if (!resp.ok) return;
    const data = (await resp.json()) as {
      ok?: boolean;
      signedUrls?: Record<string, { signedUrl?: string; expiresAt?: number }>;
    };
    if (!data?.ok || !data.signedUrls) return;
    for (const [origUrl, entry] of Object.entries(data.signedUrls)) {
      if (entry?.signedUrl) {
        storeEntry(origUrl, uid, entry.signedUrl, entry.expiresAt);
      }
    }
  } catch {
    // Silent background pre-sign failure
  }
}
