import type { DramaItem } from '../types/drama';
import { isCuratedPrimaryProvider, isProviderCircuitOpen } from './providerCuration';

export interface GroupedDramaItem extends DramaItem {
  alternateSources?: DramaItem[];
}

const NOISE_TAG_REGEX =
  /(\[[^\]]+\]|\((?:sub\s*indo(?:nesia)?|dubbing(?:\s*indo(?:nesia)?)?|indo|hd|4k|full|complete|tamat|ongoing|vip|eng|en)\))/gi;

export function normalizeCrossProviderTitleKey(rawTitle: string): string {
  return String(rawTitle || '')
    .replace(NOISE_TAG_REGEX, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function scoreSourcePriority(item: DramaItem): number {
  let score = 0;
  if (!isProviderCircuitOpen(item.provider)) score += 1000;
  if (isCuratedPrimaryProvider(item.provider)) score += 250;
  if (item.cover) score += 60;
  if (item.chapterCount && item.chapterCount > 1) {
    score += Math.min(100, item.chapterCount);
  }
  if (item.synopsis && item.synopsis.length > 30) score += 30;
  if (typeof item.rating === 'number' && item.rating > 0) {
    score += item.rating * 5;
  }
  return score;
}

/**
 * Collapses duplicate titles across different providers into a single card
 * while preserving `alternateSources` so users can switch servers inside the
 * detail page or player.
 */
export function groupDramasAcrossProviders(
  items: readonly DramaItem[]
): GroupedDramaItem[] {
  if (!items || items.length === 0) return [];

  const buckets = new Map<string, DramaItem[]>();
  const orderKeys: string[] = [];

  for (const item of items) {
    if (!item || !item.title) continue;
    const normTitle = normalizeCrossProviderTitleKey(item.title);
    const key =
      normTitle.length >= 3
        ? `${item.mediaType === 'movie' ? 'm' : 'd'}:${normTitle}`
        : `${item.provider}:${item.bookId}`;

    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
      orderKeys.push(key);
    }
    const alreadySameProvider = list.some(
      (existing) =>
        existing.provider === item.provider && existing.bookId === item.bookId
    );
    if (!alreadySameProvider) {
      list.push(item);
    }
  }

  const output: GroupedDramaItem[] = [];
  for (const key of orderKeys) {
    const group = buckets.get(key);
    if (!group || group.length === 0) continue;

    if (group.length === 1) {
      output.push({ ...group[0] });
      continue;
    }

    const sorted = [...group].sort(
      (a, b) => scoreSourcePriority(b) - scoreSourcePriority(a)
    );
    const primary = sorted[0];
    const alternates = sorted.slice(1);
    output.push({
      ...primary,
      alternateSources: alternates,
    });
  }

  return output;
}
