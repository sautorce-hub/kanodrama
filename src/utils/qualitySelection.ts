// Default playback quality selection.
//
// Upstream quality labels are plain ("1080p", "720p", "540p", sometimes
// with an " (H.264)" codec suffix). The old player logic looked for an
// exact "H.264 720" label and otherwise fell back to 1080p, so most
// providers started at 1080p progressive MP4 (7-37 MB per 1-2 minute
// episode, no adaptation) and buffered on mobile networks.
//
// Default target is 720p; MeloLoV2 defaults to 540p because its
// decrypt path is slow (measured ~2s TTFB, 2.3-3.6 Mbps). Users can
// still switch up manually, including to 1080p.

export interface QualityOptionLike {
  quality: string;
  url: string;
}

export function parseQualityHeight(label: string): number | null {
  const match = String(label || '').match(/(\d{3,4})\s*p\b/i);
  if (!match) return null;
  const height = Number(match[1]);
  return Number.isFinite(height) && height > 0 ? height : null;
}

// Providers whose stream/byte path measured slow in the 2026-12-17
// playback audit start at 540p so first frames arrive sooner; users
// can still switch up manually.
const SLOW_DEFAULT_540_PROVIDERS = new Set([
  'MeloLoV2',
  'iQIYI',
  'Anichin',
  'Samehadaku',
  'iDramaV2',
]);

export function defaultTargetHeightForProvider(provider?: string): number {
  return provider && SLOW_DEFAULT_540_PROVIDERS.has(provider) ? 540 : 720;
}

export type NetworkSpeedTier = 'normal' | 'slow' | 'very-slow';

interface NetworkInformationLike {
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
  saveData?: boolean;
  addEventListener?: (type: 'change', listener: () => void) => void;
  removeEventListener?: (type: 'change', listener: () => void) => void;
}

export function getNavigatorConnection(): NetworkInformationLike | undefined {
  if (typeof navigator === 'undefined') return undefined;
  const nav = navigator as Navigator & {
    connection?: NetworkInformationLike;
    mozConnection?: NetworkInformationLike;
    webkitConnection?: NetworkInformationLike;
  };
  return nav.connection ?? nav.mozConnection ?? nav.webkitConnection;
}

/**
 * Inspects the Network Information API (when supported) to classify
 * the client connection into 'normal' | 'slow' | 'very-slow'.
 * Safely defaults to 'normal' in Node/SSR and unsupported browsers.
 */
export function detectNetworkSlowdownLevel(): NetworkSpeedTier {
  const conn = getNavigatorConnection();
  if (!conn) return 'normal';
  if (conn.saveData) return 'very-slow';

  const eff = String(conn.effectiveType || '').toLowerCase();
  const downlink =
    typeof conn.downlink === 'number' && Number.isFinite(conn.downlink)
      ? conn.downlink
      : undefined;
  const rtt =
    typeof conn.rtt === 'number' && Number.isFinite(conn.rtt)
      ? conn.rtt
      : undefined;

  if (
    eff === 'slow-2g' ||
    eff === '2g' ||
    (downlink !== undefined && downlink > 0 && downlink < 0.9) ||
    (rtt !== undefined && rtt >= 700)
  ) {
    return 'very-slow';
  }
  if (
    eff === '3g' ||
    (downlink !== undefined && downlink > 0 && downlink < 2.2) ||
    (rtt !== undefined && rtt >= 350)
  ) {
    return 'slow';
  }
  return 'normal';
}

export function getEffectiveMaxTargetHeight(
  provider?: string,
  speedTier: NetworkSpeedTier = detectNetworkSlowdownLevel()
): number {
  const providerBase = defaultTargetHeightForProvider(provider);
  if (speedTier === 'very-slow') return Math.min(providerBase, 360);
  if (speedTier === 'slow') return Math.min(providerBase, 480);
  return providerBase;
}

export function pickDefaultQuality<T extends QualityOptionLike>(
  qualities: readonly T[] | undefined | null,
  provider?: string,
  opts?: { hevcSupported?: boolean; maxTargetHeight?: number }
): T | undefined {
  let options = (qualities ?? []).filter((q) => q && q.url);
  // HEVC (bytevc1/hvc1) cannot be decoded by many Android browsers:
  // the player sits on the poster at 0:00 with no error event. When the
  // browser reports no HEVC support and an H.264 option exists, restrict
  // the default to H.264 even if that means a lower height (MeloLoV2
  // only offers H.264 at 240p; a playing 240p beats a stuck 540p).
  if (opts?.hevcSupported === false) {
    const h264Options = options.filter((q) => /h\.264/i.test(q.quality));
    if (h264Options.length > 0) options = h264Options;
  }
  if (options.length === 0) return undefined;

  const withHeight = options
    .map((option) => ({ option, height: parseQualityHeight(option.quality) }))
    .filter(
      (entry): entry is { option: T; height: number } => entry.height !== null
    );
  if (withHeight.length === 0) return options[0];

  const baseTarget = defaultTargetHeightForProvider(provider);
  const target =
    typeof opts?.maxTargetHeight === 'number' && opts.maxTargetHeight > 0
      ? Math.min(baseTarget, opts.maxTargetHeight)
      : baseTarget;
  const isH264 = (entry: { option: T }) =>
    /h\.264/i.test(entry.option.quality);

  const exact = withHeight.filter((entry) => entry.height === target);
  if (exact.length > 0) {
    return (exact.find(isH264) ?? exact[0]).option;
  }

  const below = withHeight
    .filter((entry) => entry.height < target)
    .sort((a, b) => b.height - a.height);
  if (below.length > 0) {
    const bestHeight = below[0].height;
    const atBest = below.filter((entry) => entry.height === bestHeight);
    return (atBest.find(isH264) ?? atBest[0]).option;
  }

  const above = withHeight
    .filter((entry) => entry.height > target)
    .sort((a, b) => a.height - b.height);
  const lowestHeight = above[0].height;
  const atLowest = above.filter((entry) => entry.height === lowestHeight);
  return (atLowest.find(isH264) ?? atLowest[0]).option;
}

/**
 * Picks the next lower resolution below `currentQualityOrUrl` for smooth
 * automatic downgrade when buffering or slow network conditions occur.
 */
export function findLowerQualityOption<T extends QualityOptionLike>(
  qualities: readonly T[] | undefined | null,
  currentQualityOrUrl: string,
  opts?: { hevcSupported?: boolean; excludeUrls?: ReadonlySet<string> }
): T | undefined {
  let options = (qualities ?? []).filter(
    (q) => q && q.url && !opts?.excludeUrls?.has(q.url)
  );
  if (opts?.hevcSupported === false) {
    const h264Options = options.filter((q) => /h\.264/i.test(q.quality));
    if (h264Options.length > 0) options = h264Options;
  }
  if (options.length === 0) return undefined;

  const currentMatch = (qualities ?? []).find(
    (q) =>
      q &&
      (q.url === currentQualityOrUrl || q.quality === currentQualityOrUrl)
  );
  const currentHeight =
    parseQualityHeight(currentMatch?.quality ?? currentQualityOrUrl) ?? null;

  const withHeight = options
    .map((option) => ({ option, height: parseQualityHeight(option.quality) }))
    .filter(
      (entry): entry is { option: T; height: number } => entry.height !== null
    );

  const isH264 = (entry: { option: T }) =>
    /h\.264/i.test(entry.option.quality);

  if (withHeight.length > 0 && currentHeight !== null) {
    const strictlyLower = withHeight
      .filter((entry) => entry.height < currentHeight)
      .sort((a, b) => b.height - a.height);
    if (strictlyLower.length > 0) {
      const nextHeight = strictlyLower[0].height;
      const atNext = strictlyLower.filter((e) => e.height === nextHeight);
      return (atNext.find(isH264) ?? atNext[0]).option;
    }
    return undefined;
  }

  // Fallback when labels lack numeric heights (e.g., "HD" vs "SD"):
  // try the first unexcluded option after currentMatch.
  if (currentMatch) {
    const idx = options.findIndex((o) => o.url === currentMatch.url);
    if (idx >= 0 && idx + 1 < options.length) {
      return options[idx + 1];
    }
  }
  return options.find((o) => o.url !== currentMatch?.url);
}
