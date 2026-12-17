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

export function pickDefaultQuality<T extends QualityOptionLike>(
  qualities: readonly T[] | undefined | null,
  provider?: string,
  opts?: { hevcSupported?: boolean }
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

  const target = defaultTargetHeightForProvider(provider);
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
