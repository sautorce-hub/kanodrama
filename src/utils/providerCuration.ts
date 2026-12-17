import type { ProviderName } from '../types/drama';

/**
 * Curated top-performing primary drama providers surfaced first on Home,
 * Explore, and Provider Hub so new visitors aren't overwhelmed by 72+ options.
 */
export const CURATED_PRIMARY_PROVIDERS: readonly ProviderName[] = [
  'DramaBoxV2',
  'NetShort',
  'MeloLoV2',
  'AnyReel',
  'ReelShortV2',
  'ShortMaxV2',
  'GoodShort',
  'FreeReels',
  'DramaWave',
  'FlickReels',
  'WeTV',
  'Vigloo',
];

const CURATED_SET = new Set<string>(CURATED_PRIMARY_PROVIDERS);

export function isCuratedPrimaryProvider(provider: string): boolean {
  return CURATED_SET.has(provider);
}

interface ClientCircuitEntry {
  consecutiveErrors: number;
  openUntil: number;
  lastLatencyMs: number;
}

const CLIENT_CIRCUIT_THRESHOLD = 3;
const CLIENT_CIRCUIT_TTL_MS = 3 * 60 * 1000;
const clientCircuitMap = new Map<string, ClientCircuitEntry>();
const serverDegradedSet = new Set<string>();
let lastServerHealthSyncAt = 0;

export function reportProviderOutcome(
  provider: string,
  ok: boolean,
  latencyMs = 0,
  errorMsg?: string
): void {
  if (!provider) return;
  const now = Date.now();
  const prev = clientCircuitMap.get(provider) ?? {
    consecutiveErrors: 0,
    openUntil: 0,
    lastLatencyMs: 0,
  };

  if (ok) {
    clientCircuitMap.set(provider, {
      consecutiveErrors: 0,
      openUntil: 0,
      lastLatencyMs: latencyMs > 0 ? Math.round(latencyMs) : prev.lastLatencyMs,
    });
    serverDegradedSet.delete(provider);
  } else {
    const nextErr = prev.consecutiveErrors + 1;
    clientCircuitMap.set(provider, {
      consecutiveErrors: nextErr,
      openUntil:
        nextErr >= CLIENT_CIRCUIT_THRESHOLD ? now + CLIENT_CIRCUIT_TTL_MS : 0,
      lastLatencyMs: prev.lastLatencyMs,
    });
  }

  // Fire-and-forget telemetry to backend health ring buffer in browser
  if (typeof window !== 'undefined' && typeof fetch === 'function') {
    void fetch('/api/provider-health/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider,
        ok,
        latencyMs: Math.round(latencyMs),
        error: errorMsg?.slice(0, 120),
      }),
      keepalive: true,
    }).catch(() => {});
  }
}

export function isProviderCircuitOpen(provider: string): boolean {
  if (!provider) return false;
  if (serverDegradedSet.has(provider)) return true;
  const entry = clientCircuitMap.get(provider);
  if (!entry) return false;
  if (entry.openUntil > Date.now()) return true;
  if (entry.openUntil > 0) {
    clientCircuitMap.delete(provider);
  }
  return false;
}

export function getDegradedProviderSet(): Set<string> {
  const now = Date.now();
  const out = new Set<string>(serverDegradedSet);
  for (const [prov, entry] of clientCircuitMap.entries()) {
    if (entry.openUntil > now) {
      out.add(prov);
    }
  }
  return out;
}

export async function refreshServerProviderHealth(
  force = false
): Promise<Set<string>> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return getDegradedProviderSet();
  }
  const now = Date.now();
  if (!force && now - lastServerHealthSyncAt < 45_000) {
    return getDegradedProviderSet();
  }
  lastServerHealthSyncAt = now;
  try {
    const res = await fetch('/api/provider-health/status');
    if (res.ok) {
      const data = (await res.json()) as { degradedProviders?: string[] };
      serverDegradedSet.clear();
      for (const p of data.degradedProviders || []) {
        if (typeof p === 'string' && p) {
          serverDegradedSet.add(p);
        }
      }
    }
  } catch {
    // Non-fatal
  }
  return getDegradedProviderSet();
}

export function partitionProviders<T extends string>(
  allProviders: readonly T[],
  degradedSet: ReadonlySet<string> = getDegradedProviderSet()
): {
  curatedActive: T[];
  secondaryActive: T[];
  degraded: T[];
} {
  const curatedActive: T[] = [];
  const secondaryActive: T[] = [];
  const degraded: T[] = [];

  for (const p of allProviders) {
    if (degradedSet.has(p)) {
      degraded.push(p);
    } else if (CURATED_SET.has(p)) {
      curatedActive.push(p);
    } else {
      secondaryActive.push(p);
    }
  }

  return { curatedActive, secondaryActive, degraded };
}
