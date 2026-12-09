/**
 * Verified alternate-language pairs for the same story.
 *
 * Hreflang must NEVER be derived from title similarity. The duplicate
 * classifier in src/utils/seo.ts (`classifyDuplicateTitles`) only groups
 * listings by similar titles for audit purposes; its output is not
 * verification that two listings are the same story in different
 * languages, and it must stay audit-only.
 *
 * A pair is verified only when a curator has confirmed, from a reliable
 * source, that the listings are the same story — for example the same
 * upstream/external ID in the provider catalogue, or a provider
 * catalogue record that links the two listings. Title similarity alone
 * is never sufficient, however similar the titles look.
 *
 * Verified pairs live in `server/verified-alternate-pairs.json`, an
 * explicit, reviewable, curated list:
 *
 *   [
 *     {
 *       "provider": "DramaBoxV2",
 *       "alternates": [
 *         { "bookId": "upstream-en-id", "language": "en",
 *           "url": "https://kano-drama.live/dramaboxv2/detail/english-slug" },
 *         { "bookId": "upstream-id-id", "language": "id",
 *           "url": "https://kano-drama.live/dramaboxv2/detail/indonesian-slug" }
 *         }
 *       ]
 *     }
 *   ]
 *
 * Until that file contains a verified entry, no hreflang is emitted
 * anywhere: `resolveVerifiedAlternates` returns an empty array and the
 * SSR head and sitemap tracker behave exactly as they did before.
 * This file is the seam where a database-backed source can be plugged
 * in later (for example a `verifiedAlternateBookIds` field merged from
 * `drama_json`): callers pass pairs explicitly, so the source of the
 * pairs can change without changing the call sites.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const VERIFIED_ALTERNATE_LANGUAGES = [
  'en',
  'id',
  'cn',
  'vi',
  'es',
  'ko',
  'ja',
  'th',
  'ms',
  'tl',
] as const;

export type VerifiedAlternateLanguage =
  (typeof VERIFIED_ALTERNATE_LANGUAGES)[number];

export interface VerifiedAlternateEntry {
  bookId: string;
  language: VerifiedAlternateLanguage;
  url: string;
}

export interface VerifiedAlternatePair {
  provider: string;
  alternates: VerifiedAlternateEntry[];
}

export interface ResolvedAlternate extends VerifiedAlternateEntry {
  isSelf: boolean;
}

export const VERIFIED_ALTERNATE_PAIRS_FILE = 'verified-alternate-pairs.json';

function isVerifiedAlternateLanguage(
  value: unknown
): value is VerifiedAlternateLanguage {
  return (
    typeof value === 'string' &&
    (VERIFIED_ALTERNATE_LANGUAGES as readonly string[]).includes(value)
  );
}

function normalizeUrlForComparison(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

/**
 * Validate and normalise an unknown value into verified pairs.
 * Malformed groups and entries are dropped silently: an unverified
 * or malformed pair must never produce hreflang or sitemap
 * consolidation.
 */
export function normalizeVerifiedAlternatePairs(
  input: unknown,
  siteOrigin = 'https://kano-drama.live'
): VerifiedAlternatePair[] {
  if (!Array.isArray(input)) return [];
  const origin = siteOrigin.trim().replace(/\/+$/, '');
  const pairs: VerifiedAlternatePair[] = [];
  for (const rawGroup of input) {
    if (!rawGroup || typeof rawGroup !== 'object') continue;
    const provider = String(
      (rawGroup as Record<string, unknown>).provider ?? ''
    ).trim();
    const rawAlternates = (rawGroup as Record<string, unknown>).alternates;
    if (!provider || !Array.isArray(rawAlternates)) continue;
    const alternates: VerifiedAlternateEntry[] = [];
    const seenBookIds = new Set<string>();
    const seenLanguages = new Set<string>();
    const seenUrls = new Set<string>();
    for (const rawEntry of rawAlternates) {
      if (!rawEntry || typeof rawEntry !== 'object') continue;
      const entry = rawEntry as Record<string, unknown>;
      const bookId = String(entry.bookId ?? '').trim();
      const url = String(entry.url ?? '').trim();
      if (!bookId || !isVerifiedAlternateLanguage(entry.language)) continue;
      if (seenBookIds.has(bookId) || seenLanguages.has(entry.language)) continue;
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        continue;
      }
      if (parsed.protocol !== 'https:') continue;
      if (normalizeUrlForComparison(parsed.href) === origin) continue;
      if (!parsed.href.startsWith(`${origin}/`)) continue;
      if (!parsed.pathname.includes('/detail/')) continue;
      const normalisedUrl = normalizeUrlForComparison(parsed.href);
      if (seenUrls.has(normalisedUrl)) continue;
      seenBookIds.add(bookId);
      seenLanguages.add(entry.language);
      seenUrls.add(normalisedUrl);
      alternates.push({ bookId, language: entry.language, url: normalisedUrl });
    }
    if (alternates.length < 2) continue;
    pairs.push({ provider, alternates });
  }
  return pairs;
}

function resolvePairsFilePath(explicitPath?: string): string | null {
  if (explicitPath) return explicitPath;
  const fromEnv = process.env.KD_VERIFIED_ALTERNATE_PAIRS_PATH?.trim();
  if (fromEnv) return fromEnv;
  try {
    const cwdPath = path.join(
      process.cwd(),
      'server',
      VERIFIED_ALTERNATE_PAIRS_FILE
    );
    if (fs.existsSync(cwdPath)) return cwdPath;
  } catch {
    // Fall through to the file-relative path.
  }
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    return path.join(here, VERIFIED_ALTERNATE_PAIRS_FILE);
  } catch {
    return null;
  }
}

/** Read and validate the curated pairs file. Missing or invalid files mean "no verified pairs". */
export function loadVerifiedAlternatePairsFromFile(
  explicitPath?: string,
  siteOrigin = 'https://kano-drama.live'
): VerifiedAlternatePair[] {
  const filePath = resolvePairsFilePath(explicitPath);
  if (!filePath) return [];
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    return normalizeVerifiedAlternatePairs(JSON.parse(raw), siteOrigin);
  } catch {
    return [];
  }
}

let cachedPairs: VerifiedAlternatePair[] | null = null;

/** Cached file-backed pairs used by the server runtime. Tests should pass pairs explicitly instead. */
export function getVerifiedAlternatePairs(
  siteOrigin = 'https://kano-drama.live'
): VerifiedAlternatePair[] {
  if (cachedPairs === null) {
    cachedPairs = loadVerifiedAlternatePairsFromFile(undefined, siteOrigin);
  }
  return cachedPairs;
}

/** Test-only reset for the cached file-backed pairs. */
export function resetVerifiedAlternatePairsCacheForTest(): void {
  cachedPairs = null;
}

function findVerifiedAlternateGroup(
  provider: string,
  bookId: string,
  pairs: VerifiedAlternatePair[],
  siteOrigin = 'https://kano-drama.live'
): { group: VerifiedAlternatePair; index: number } | null {
  const cleanProvider = provider.trim().toLowerCase();
  const cleanBookId = bookId.trim();
  if (!cleanProvider || !cleanBookId) return null;
  // Always validate, even for explicitly supplied pairs: a malformed
  // or single-entry group must never resolve, however it was passed in.
  const validated = normalizeVerifiedAlternatePairs(pairs, siteOrigin);
  for (let index = 0; index < validated.length; index++) {
    const group = validated[index];
    if (group.provider.trim().toLowerCase() !== cleanProvider) continue;
    if (group.alternates.some((entry) => entry.bookId === cleanBookId)) {
      return { group, index };
    }
  }
  return null;
}

/**
 * Stable group key for a listing that belongs to a verified pair, or
 * null when it belongs to no verified pair. The key is only ever
 * derived from the curated pairs file / explicit pairs argument —
 * never from title similarity.
 */
export function getVerifiedAlternateGroupKey(
  provider: string,
  bookId: string,
  pairs?: VerifiedAlternatePair[],
  siteOrigin = 'https://kano-drama.live'
): string | null {
  const resolved = pairs ?? getVerifiedAlternatePairs(siteOrigin);
  const found = findVerifiedAlternateGroup(provider, bookId, resolved, siteOrigin);
  if (!found) return null;
  return `${found.group.provider.trim().toLowerCase()}:verified-group-${found.index}`;
}

/**
 * All alternates for a listing, including itself, when (and only when)
 * it belongs to a verified pair. Returns [] for every unmapped
 * listing, including title-similar listings that are not in a
 * verified pair.
 */
export function resolveVerifiedAlternates(
  provider: string,
  bookId: string,
  currentUrl: string,
  pairs?: VerifiedAlternatePair[],
  siteOrigin = 'https://kano-drama.live'
): ResolvedAlternate[] {
  const resolved = pairs ?? getVerifiedAlternatePairs(siteOrigin);
  const found = findVerifiedAlternateGroup(provider, bookId, resolved, siteOrigin);
  if (!found) return [];
  const current = normalizeUrlForComparison(currentUrl);
  return found.group.alternates.map((entry) => ({
    ...entry,
    isSelf: normalizeUrlForComparison(entry.url) === current,
  }));
}

function escapeHtmlAttrValue(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Hreflang link tags for a verified group, including the self link
 * and an x-default pointing at the current (canonical) URL. Returns
 * '' when there are no verified alternates.
 */
export function buildVerifiedHreflangLinksHtml(
  currentUrl: string,
  alternates: ResolvedAlternate[]
): string {
  if (alternates.length < 2) return '';
  const links = alternates.map(
    (entry) =>
      `<link rel="alternate" hreflang="${escapeHtmlAttrValue(entry.language)}" href="${escapeHtmlAttrValue(entry.url)}" />`
  );
  links.push(
    `<link rel="alternate" hreflang="x-default" href="${escapeHtmlAttrValue(currentUrl)}" />`
  );
  return links.join('\n    ');
}
