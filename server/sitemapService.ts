import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import {
  getSitemapCatalogVersion,
  isMovieMarkedUnavailable,
  listMovieEpisodesAndSourcesForSitemapFromDb,
  listMoviesForSitemapFromDb,
} from './db.ts';
import {
  getCachedDramasForSitemap,
  getCachedSitemapDetailEnrichment,
  type SitemapCachedDetailEnrichment,
} from './homeCache.ts';
import { getLk21Home } from './lk21Service.ts';
import { getLookSeriesFeed } from './lookseriesService.ts';
import {
  getProviderRouteSlug,
  PROVIDER_SLUG_MAP,
} from '../src/constants/providerLogos.ts';
import { DEFAULT_SITE_ORIGIN } from '../src/i18n/helpers.ts';
import type { ProviderName } from '../src/types/drama.ts';
import { CURATED_PROGRAMMATIC_PAGES } from '../src/utils/programmaticSeo.ts';
import {
  cleanSeoDescription,
  hasStrictLegacyProviderIdSuffix,
  resolveCanonicalDramaSlug,
} from '../src/utils/seo.ts';

export const SITEMAP_V2_STATIC_PATH = '/sitemaps/v2/static.xml';
export const SITEMAP_V2_EPISODES_PREFIX = '/sitemaps/v2/episodes/';
export const SITEMAP_V2_EPISODES_MAX_URLS_PER_FILE = 10_000;
export const SITEMAP_LEGACY_MAX_URLS_PER_FILE = 1200;
export const SITEMAP_MAX_EPISODES_PER_TITLE = 500;
const SITEMAP_CACHE_SCHEMA_VERSION = 2;
const SITEMAP_MAX_XML_BYTES = 45 * 1024 * 1024; // Safety margin below Google's 50 MB uncompressed cap
const SITEMAP_MAX_CACHED_PART_XMLS = 64;
const SITEMAP_DB_FETCH_LIMIT = 500_000;
const SITEMAP_MOVIE_SOURCES_LIMIT = 1_000_000;

const SITEMAP_CACHE_TTL_MS = 10 * 60 * 1000;
const SITEMAP_COLD_CACHE_TTL_MS = 30 * 1000;
const SITEMAP_STALE_TTL_MS = 60 * 60 * 1000;
const SITEMAP_DB_TIMEOUT_MS = 12_000;
const SITEMAP_UPSTREAM_TIMEOUT_MS = 2500;
const SITEMAP_COLD_BUILD_TIMEOUT_MS = 20_000;
const SITEMAP_REFRESH_WAIT_MS = 4_000;

const LEGACY_SITEMAP_BLOCK_RE = /(?:housedrama|house-drama|kano-drama\.xyz)/i;
const LEGACY_ID_SUFFIX_SLUG_RE =
  /(?:^|-)(?:dram|book|db|ns|ar|ml|rs|sm|gs|fr|dw|fl|vg|fx|dd|ff|sr|vs|ct|md|fd|fs|ts|hs|pd|id)-\d{2,}$|-\d{5,}$/i;
const SECRET_OR_INTERNAL_URL_RE =
  /(?:^|[?&/])(token|api_key|apikey|st|sig|signature|expires|expire|x-expires|x-amz-signature|x-goog-signature|x-signature|policy|key-pair-id|sign|auth_key|hdnea|hdntl|wssecret|wstime|rk3s|auth|secret|cookie|session|verify|access_token)=|\/api\/(?:stream|proxy|mola|lk21\/proxy|lookseries\/proxy)|\/decrypt(?:$|\/|\?)|api\.molatv\.id/i;
const IMAGE_SECRET_OR_INTERNAL_URL_RE =
  /(?:^|[?&/])(token|api_key|apikey|st|auth|secret|cookie|session)=|\/api\/(?:stream|proxy|mola|lk21\/proxy|lookseries\/proxy)|api\.molatv\.id|\/embed(?:\/|$)/i;
const BOILERPLATE_VIDEO_DESC_RE =
  /^(?:Watch free .+ in vertical HD theater mode on KanoDrama\.?|Tonton gratis .+ dalam mode teater HD vertikal di KanoDrama\.?|在 KanoDrama 免费观看《.+》竖屏高清剧场版。?|Xem miễn phí .+ chất lượng HD màn hình dọc trên KanoDrama\.?|Watch .+ (?:Episode \d+ )?online(?: in HD)? on KanoDrama\.?|Watch episode now\.?|Nonton streaming .+ di MolaTV\.?|No\s+(?:description|synopsis|summary|intro)|Coming\s+soon|TBA|N\/A|-|\.{2,})$/i;

export interface SitemapImageMeta {
  loc: string;
  title: string;
  caption?: string;
}

export interface SitemapVideoMeta {
  thumbnailLoc: string;
  title: string;
  description: string;
  playerLoc?: string;
  contentLoc?: string;
  publicationDate: string;
}

export interface SitemapUrlEntry {
  loc: string;
  changefreq: string;
  priority: string;
  lastmod?: string;
  image?: SitemapImageMeta;
  video?: SitemapVideoMeta;
}

interface DynamicEpisodeOverride {
  title?: string;
  description?: string;
  lastmod?: string;
  playerLoc?: string;
  contentLoc?: string;
}

interface DynamicTitleGroup {
  kind: 'drama' | 'movie';
  title: string;
  description: string;
  detailLoc: string;
  watchBaseLoc: string;
  episodeNumbers: number[];
  contiguousMaxEpisode?: number;
  episodeOverrides?: Map<number, DynamicEpisodeOverride>;
  lastmod: string;
  priorityDetail: string;
  priorityEpisode: string;
  image?: SitemapImageMeta;
  hasRealVideoMeta: boolean;
  totalUrls: number;
}

interface SitemapCacheRecord {
  expiresAt: number;
  staleUntil: number;
  version: number;
  schemaVersion: number;
  batchSize: number;
  builtAtIso: string;
  degraded?: boolean;
  staticEntries: SitemapUrlEntry[];
  dynamicGroups: DynamicTitleGroup[];
  totalEpisodeUrls: number;
  totalEpisodeParts: number;
  legacyEntries: SitemapUrlEntry[];
  indexXml?: string;
  staticXml?: string;
  episodePartXmls: Map<number, string>;
  legacyPartXmls: Map<number, string>;
}

export interface SitemapServiceDeps {
  molatvApiBase: string;
  getMolaToken: () => string;
  resolveOrigin: (req: Request) => string;
  cleanText: (val: unknown, fallback?: string) => string;
  slugifyTitle: (title: string) => string;
  escapeXml: (val: string) => string;
  isValidSitemapSlug: (slug: string | undefined | null) => boolean;
}

const sitemapCache = new Map<string, SitemapCacheRecord>();
const sitemapBuildInFlight = new Map<string, Promise<SitemapCacheRecord>>();

export function clearSitemapServiceCache(): void {
  sitemapCache.clear();
  sitemapBuildInFlight.clear();
}

function isPrivateOrLocalHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    !h ||
    h === 'localhost' ||
    h === '127.0.0.1' ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h === '::' ||
    h.startsWith('10.') ||
    h.startsWith('127.') ||
    h.startsWith('169.254.') ||
    h.startsWith('192.168.') ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(h) ||
    /^(fc|fd|fe80)/i.test(h) ||
    h.endsWith('.local') ||
    h.endsWith('.internal')
  );
}

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

function parseSitemapTimestampMs(rawDate: unknown): number | null {
  if (rawDate === null || rawDate === undefined || rawDate === '') {
    return null;
  }
  try {
    let ms: number;
    if (rawDate instanceof Date) {
      ms = rawDate.getTime();
    } else if (typeof rawDate === 'number') {
      if (!Number.isFinite(rawDate) || rawDate <= 0) return null;
      ms = rawDate < 1e11 ? rawDate * 1000 : rawDate;
    } else {
      const s = String(rawDate).trim();
      if (!s) return null;
      if (/^\d{10,13}$/.test(s)) {
        const n = Number(s);
        ms = n < 1e11 ? n * 1000 : n;
      } else {
        ms = Date.parse(s);
      }
    }
    if (!Number.isFinite(ms)) return null;
    const year = new Date(ms).getUTCFullYear();
    if (year < 2020 || year > 2100) return null;
    return ms;
  } catch {
    return null;
  }
}

export function formatSitemapWibIso(rawDate: unknown, fallbackIso: string): string {
  const ms = parseSitemapTimestampMs(rawDate);
  if (ms === null) {
    return fallbackIso;
  }
  const wib = new Date(ms + WIB_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${wib.getUTCFullYear()}-${pad(wib.getUTCMonth() + 1)}-${pad(
    wib.getUTCDate()
  )}T${pad(wib.getUTCHours())}:${pad(wib.getUTCMinutes())}:${pad(
    wib.getUTCSeconds()
  )}+07:00`;
}

export function formatSitemapLastmod(rawDate: unknown, fallbackIso: string): string {
  const ms = parseSitemapTimestampMs(rawDate);
  if (ms === null) {
    return fallbackIso;
  }
  return new Date(ms).toISOString().split('T')[0];
}

export function sanitizeSitemapLoc(
  rawLoc: string,
  siteOrigin = DEFAULT_SITE_ORIGIN
): string | null {
  const trimmed = String(rawLoc || '').trim();
  if (!trimmed.startsWith(`${siteOrigin}/`)) return null;
  if (LEGACY_SITEMAP_BLOCK_RE.test(trimmed)) return null;
  if (/[\s#\\<>]/.test(trimmed)) return null;
  const afterOrigin = trimmed.slice(siteOrigin.length);
  if (afterOrigin.includes('//') || afterOrigin.includes('%25')) return null;

  // Validate query string: only ?ep=<int >= 2> is permitted on watch routes
  const qIndex = afterOrigin.indexOf('?');
  const pathOnly = qIndex >= 0 ? afterOrigin.slice(0, qIndex) : afterOrigin;
  const queryPart = qIndex >= 0 ? afterOrigin.slice(qIndex + 1) : '';
  if (qIndex >= 0) {
    if (!/^\/[^/]+\/watch\/[^/]+$/i.test(pathOnly)) return null;
    const epMatch = queryPart.match(/^ep=(\d+)$/);
    if (!epMatch || Number(epMatch[1]) < 2) return null;
  }

  if (
    /\/(?:detail|watch|provider|genre|tag|category)\/(?:null|undefined|unknown|none|404|error|series|watch-drama|hd-movie)(?:\/|$)/i.test(
      pathOnly
    )
  ) {
    return null;
  }

  const dramaDetailOrWatchMatch = pathOnly.match(/^\/([^/]+)\/(?:detail|watch)\/([^/]+)$/i);
  if (dramaDetailOrWatchMatch && dramaDetailOrWatchMatch[1].toLowerCase() !== 'movie') {
    const slugPart = dramaDetailOrWatchMatch[2];
    if (
      LEGACY_ID_SUFFIX_SLUG_RE.test(slugPart) ||
      hasStrictLegacyProviderIdSuffix(slugPart)
    ) {
      return null;
    }
  }

  return trimmed;
}

export function resolveGooglebotImageLoc(rawCover: string | undefined | null): string | null {
  let candidate = String(rawCover || '').trim();
  if (!candidate) return null;
  if (
    /^(?:<nil>|nil|null|undefined|n\/a|na|none|-)$/i.test(candidate) ||
    /^(?:data|blob|javascript):/i.test(candidate)
  ) {
    return null;
  }

  // Never emit placeholder posters into <image:loc>
  if (candidate === '/og-image.jpg' || candidate.endsWith('/og-image.jpg')) {
    return null;
  }

  // Reject bare /api/og without ?url=; unwrap /api/proxy?url=... or /api/og?url=... safely
  if (
    candidate.startsWith('/api/proxy') ||
    candidate.includes('/api/proxy?') ||
    candidate.startsWith('/api/og') ||
    candidate.includes('/api/og?')
  ) {
    try {
      const parsedWrapper = new URL(candidate, DEFAULT_SITE_ORIGIN);
      const inner = parsedWrapper.searchParams.get('url')?.trim() || '';
      if (!inner || inner.endsWith('/og-image.jpg') || inner === '/og-image.jpg') {
        return null;
      }
      candidate = inner;
    } catch {
      return null;
    }
  }

  if (candidate.startsWith('//')) {
    candidate = `https:${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (isPrivateOrLocalHost(parsed.hostname)) return null;
    if (LEGACY_SITEMAP_BLOCK_RE.test(parsed.hostname)) return null;
    if (IMAGE_SECRET_OR_INTERNAL_URL_RE.test(parsed.toString())) return null;
    if (/[\s<>\\"]/.test(parsed.toString())) return null;
    // Keep direct HTTPS poster URLs unproxied; only route insecure http:// posters via /api/og
    if (parsed.protocol === 'http:') {
      return `${DEFAULT_SITE_ORIGIN}/api/og?url=${encodeURIComponent(parsed.toString())}`;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function trimAtWordBoundary(rawText: string, maxLen: number): string {
  const clean = String(rawText || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  const slice = clean.slice(0, maxLen);
  const lastSpace = slice.lastIndexOf(' ');
  if (lastSpace >= Math.floor(maxLen * 0.6)) {
    return slice.slice(0, lastSpace).replace(/[.,;:!?\-—]+$/, '').trim();
  }
  return slice.trim();
}

export function isRealVideoDescription(
  rawDesc: unknown,
  title?: string
): boolean {
  const cleaned = cleanSeoDescription(rawDesc);
  if (!cleaned || cleaned.length < 8) return false;
  if (BOILERPLATE_VIDEO_DESC_RE.test(cleaned)) return false;
  if (title && cleaned.toLowerCase() === String(title).trim().toLowerCase()) {
    return false;
  }
  return true;
}

function buildEpisodeVideoTitleAndDescription(input: {
  title: string;
  episodeNumber: number;
  synopsis: string;
}): { videoTitle: string; videoDescription: string } {
  const cleanTitle = String(input.title || '').replace(/\s+/g, ' ').trim();
  const cleanSynopsis = String(input.synopsis || '').replace(/\s+/g, ' ').trim();
  const epSuffix = `Episode ${input.episodeNumber}`;
  const maxTitleBaseLen = Math.max(20, 100 - epSuffix.length - 1);
  const trimmedTitleBase =
    cleanTitle.length > maxTitleBaseLen
      ? trimAtWordBoundary(cleanTitle, maxTitleBaseLen)
      : cleanTitle;
  const videoTitle = `${trimmedTitleBase} ${epSuffix}`.trim();
  const videoDescription = trimAtWordBoundary(
    `${epSuffix} - ${cleanTitle}. ${cleanSynopsis}`,
    2048
  );
  return { videoTitle, videoDescription };
}

const DIRECT_VIDEO_PATH_RE = /\.(?:mp4|webm|m4v|mov|m3u8)$/i;
const NON_VIDEO_ASSET_OR_META_PATH_RE =
  /\.(?:jpg|jpeg|png|webp|heic|gif|svg|avif|bmp|ico|json|xml|txt|css|js|woff2?)$/i;

function isOwnOrRestrictedVideoHost(hostname: string, expectedOriginHost: string): boolean {
  const h = hostname.toLowerCase();
  return (
    h === expectedOriginHost ||
    h.endsWith(`.${expectedOriginHost}`) ||
    h === 'api.molatv.id' ||
    h.endsWith('.api.molatv.id') ||
    h === 'cdreader.com' ||
    h.endsWith('.cdreader.com')
  );
}

function normalizeComparableUrl(rawUrl: string | null | undefined): string | null {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return null;
  try {
    return new URL(trimmed).toString();
  } catch {
    return null;
  }
}

export function resolveCompliantVideoMeta(input: {
  rawEmbedOrVideoUrl?: string | null;
  rawContentUrl?: string | null;
  pageLoc?: string | null;
  thumbnailLoc?: string | null;
  title: string;
  description: string;
  publicationDate: string;
}): SitemapVideoMeta | null {
  const thumb = resolveGooglebotImageLoc(input.thumbnailLoc);
  const cleanTitle = trimAtWordBoundary(String(input.title || ''), 100);
  const cleanDesc = trimAtWordBoundary(String(input.description || ''), 2048);

  if (!thumb || !cleanTitle || !isRealVideoDescription(cleanDesc, cleanTitle)) {
    return null;
  }

  const rawPubDate = String(input.publicationDate || '').trim();
  const pubDate = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(
    rawPubDate
  )
    ? rawPubDate
    : formatSitemapWibIso(
        input.publicationDate,
        formatSitemapWibIso(Date.now(), '2026-01-01T00:00:00+07:00')
      );

  const expectedOriginHost = new URL(DEFAULT_SITE_ORIGIN).hostname.toLowerCase();
  const normalizedPageLoc = normalizeComparableUrl(input.pageLoc);

  const validateDirectContentUrl = (rawCandidate: string | null | undefined): string | null => {
    const raw = String(rawCandidate || '').trim();
    if (!raw) return null;
    if (SECRET_OR_INTERNAL_URL_RE.test(raw)) return null;
    if (LEGACY_SITEMAP_BLOCK_RE.test(raw)) return null;
    try {
      const parsed = new URL(raw);
      if (parsed.protocol !== 'https:') return null;
      if (isPrivateOrLocalHost(parsed.hostname)) return null;
      if (isOwnOrRestrictedVideoHost(parsed.hostname, expectedOriginHost)) return null;
      if (NON_VIDEO_ASSET_OR_META_PATH_RE.test(parsed.pathname)) return null;
      if (/\/api\//i.test(parsed.pathname)) return null;
      if (!DIRECT_VIDEO_PATH_RE.test(parsed.pathname)) return null;
      const normalized = parsed.toString();
      if (normalizedPageLoc && normalized === normalizedPageLoc) return null;
      return normalized;
    } catch {
      return null;
    }
  };

  const validateExternalPlayerOrDirectUrl = (
    rawCandidate: string | null | undefined
  ): { contentLoc?: string; playerLoc?: string } | null => {
    const raw = String(rawCandidate || '').trim();
    if (!raw) return null;
    if (SECRET_OR_INTERNAL_URL_RE.test(raw)) return null;
    if (LEGACY_SITEMAP_BLOCK_RE.test(raw)) return null;
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      return null;
    }
    if (parsed.protocol !== 'https:') return null;
    if (isPrivateOrLocalHost(parsed.hostname)) return null;
    if (isOwnOrRestrictedVideoHost(parsed.hostname, expectedOriginHost)) return null;
    if (NON_VIDEO_ASSET_OR_META_PATH_RE.test(parsed.pathname)) return null;
    if (/\/api\//i.test(parsed.pathname)) return null;

    const normalized = parsed.toString();
    if (normalizedPageLoc && normalized === normalizedPageLoc) return null;

    if (DIRECT_VIDEO_PATH_RE.test(parsed.pathname)) {
      return { contentLoc: normalized };
    }
    return { playerLoc: normalized };
  };

  const validContentLoc = validateDirectContentUrl(input.rawContentUrl);
  const resolvedLoc = validateExternalPlayerOrDirectUrl(input.rawEmbedOrVideoUrl);

  if (validContentLoc) {
    return {
      thumbnailLoc: thumb,
      title: cleanTitle,
      description: cleanDesc,
      contentLoc: validContentLoc,
      ...(resolvedLoc?.playerLoc ? { playerLoc: resolvedLoc.playerLoc } : {}),
      publicationDate: pubDate,
    };
  }

  if (!resolvedLoc) return null;

  return {
    thumbnailLoc: thumb,
    title: cleanTitle,
    description: cleanDesc,
    ...resolvedLoc,
    publicationDate: pubDate,
  };
}

function buildCoreStaticSitemapEntries(
  siteOrigin: string,
  extraTags: string[] = [],
  deps?: Pick<SitemapServiceDeps, 'cleanText' | 'slugifyTitle' | 'isValidSitemapSlug'>
): SitemapUrlEntry[] {
  const todayIso = new Date().toISOString().split('T')[0];
  const seenLocs = new Set<string>();
  const entries: SitemapUrlEntry[] = [];

  const pushStatic = (
    rawLoc: string,
    changefreq: string,
    priority: string,
    lastmod = todayIso
  ) => {
    const safeLoc = sanitizeSitemapLoc(rawLoc, siteOrigin);
    if (!safeLoc || seenLocs.has(safeLoc)) return;
    seenLocs.add(safeLoc);
    entries.push({ loc: safeLoc, changefreq, priority, lastmod });
  };

  // Real, canonical, indexable primary routes (excludes /account, /dashboard, /watchlist, non-existent /featured or /anime)
  pushStatic(`${siteOrigin}/`, 'hourly', '1.0', todayIso);
  pushStatic(`${siteOrigin}/movies`, 'hourly', '0.95', todayIso);
  pushStatic(`${siteOrigin}/explore`, 'hourly', '0.95', todayIso);
  pushStatic(`${siteOrigin}/providers`, 'daily', '0.95', todayIso);
  pushStatic(`${siteOrigin}/trending`, 'hourly', '0.9', todayIso);
  pushStatic(`${siteOrigin}/latest`, 'hourly', '0.9', todayIso);
  pushStatic(`${siteOrigin}/vip`, 'daily', '0.85', todayIso);
  pushStatic(`${siteOrigin}/rewards`, 'daily', '0.9', todayIso);

  // Active canonical drama provider hubs (excluding LK21 & LookSeries which 301 to /movies)
  for (const provName of Object.keys(PROVIDER_SLUG_MAP)) {
    if (provName === 'LK21' || provName === 'LookSeries') continue;
    const provSlug = getProviderRouteSlug(provName);
    if (deps && !deps.isValidSitemapSlug(provSlug)) continue;
    pushStatic(`${siteOrigin}/provider/${provSlug}`, 'daily', '0.85', todayIso);
  }

  // Curated genre landing pages
  for (const preset of CURATED_PROGRAMMATIC_PAGES) {
    if (deps && !deps.isValidSitemapSlug(preset.slug)) continue;
    pushStatic(`${siteOrigin}/genre/${preset.slug}`, 'daily', '0.85', todayIso);
  }

  // Curated topic/tag pages
  const coreTagSlugs = [
    'ceo',
    'romance',
    'billionaire',
    'revenge',
    'fantasy',
    'historical',
    'action',
    'dubbed',
  ];
  for (const slug of coreTagSlugs) {
    pushStatic(`${siteOrigin}/tag/${slug}`, 'daily', '0.8', todayIso);
  }

  if (deps) {
    for (const rawTag of extraTags) {
      const cleanTag = deps.cleanText(rawTag);
      if (!cleanTag || LEGACY_SITEMAP_BLOCK_RE.test(cleanTag)) continue;
      const slug = deps.slugifyTitle(cleanTag);
      if (slug && slug !== 'series' && deps.isValidSitemapSlug(slug)) {
        pushStatic(`${siteOrigin}/tag/${slug}`, 'daily', '0.75', todayIso);
      }
    }
  }

  return entries;
}

function getGroupLastmod(group: DynamicTitleGroup, fallbackIso: string): string {
  return group.lastmod || fallbackIso;
}

function sliceDynamicEpisodeEntries(
  groups: DynamicTitleGroup[],
  page: number,
  maxPerFile: number
): SitemapUrlEntry[] {
  const startIdx = (page - 1) * maxPerFile;
  const endIdx = startIdx + maxPerFile;
  const result: SitemapUrlEntry[] = [];
  let cursor = 0;

  for (const g of groups) {
    const groupEnd = cursor + g.totalUrls;
    if (groupEnd <= startIdx) {
      cursor = groupEnd;
      continue;
    }
    if (cursor >= endIdx) {
      break;
    }

    const localStart = Math.max(0, startIdx - cursor);
    const localEnd = Math.min(g.totalUrls, endIdx - cursor);
    const totalEpCount = Math.max(1, g.totalUrls);

    for (let i = localStart; i < localEnd; i++) {
      if (i === 0) {
        const ep1Meta = g.episodeOverrides?.get(1);
        const ep1Lastmod = ep1Meta?.lastmod || g.lastmod;
        const ep1Synopsis =
          ep1Meta?.description && isRealVideoDescription(ep1Meta.description, g.title)
            ? ep1Meta.description
            : g.description;
        let detailVideo: SitemapVideoMeta | undefined;
        if (g.hasRealVideoMeta && g.image?.loc) {
          const { videoTitle, videoDescription } =
            buildEpisodeVideoTitleAndDescription({
              title: g.title,
              episodeNumber: 1,
              synopsis: ep1Synopsis,
            });
          detailVideo =
            resolveCompliantVideoMeta({
              rawContentUrl: ep1Meta?.contentLoc,
              rawEmbedOrVideoUrl: ep1Meta?.playerLoc,
              pageLoc: g.detailLoc,
              thumbnailLoc: g.image.loc,
              title: videoTitle,
              description: videoDescription,
              publicationDate: ep1Lastmod,
            }) ?? undefined;
        }
        const ep1Caption = trimAtWordBoundary(ep1Synopsis, 2048) || g.image?.caption;
        result.push({
          loc: g.detailLoc,
          changefreq: 'weekly',
          priority: '0.6',
          lastmod: ep1Lastmod,
          image: g.image
            ? {
                loc: g.image.loc,
                title: g.image.title,
                ...(ep1Caption ? { caption: ep1Caption } : {}),
              }
            : undefined,
          video: detailVideo,
        });
      } else {
        const epNum = g.contiguousMaxEpisode ? i + 1 : g.episodeNumbers[i - 1];
        if (!epNum || epNum < 2) continue;
        const epMeta = g.episodeOverrides?.get(epNum);
        const epLastmod = epMeta?.lastmod || g.lastmod;
        const epWatchLoc = `${g.watchBaseLoc}?ep=${epNum}`;
        const epSynopsis =
          epMeta?.description && isRealVideoDescription(epMeta.description, g.title)
            ? epMeta.description
            : g.description;

        let epVideo: SitemapVideoMeta | undefined;
        if (g.hasRealVideoMeta && g.image?.loc) {
          const { videoTitle, videoDescription } =
            buildEpisodeVideoTitleAndDescription({
              title: g.title,
              episodeNumber: epNum,
              synopsis: epSynopsis,
            });
          epVideo =
            resolveCompliantVideoMeta({
              rawContentUrl: epMeta?.contentLoc,
              rawEmbedOrVideoUrl: epMeta?.playerLoc,
              pageLoc: epWatchLoc,
              thumbnailLoc: g.image.loc,
              title: videoTitle,
              description: videoDescription,
              publicationDate: epLastmod,
            }) ?? undefined;
        }

        const epCaption = trimAtWordBoundary(epSynopsis, 2048) || g.image?.caption;
        result.push({
          loc: epWatchLoc,
          changefreq: 'weekly',
          priority: '0.6',
          lastmod: epLastmod,
          image: g.image
            ? {
                loc: g.image.loc,
                title: g.image.title,
                ...(epCaption ? { caption: epCaption } : {}),
              }
            : undefined,
          video: epVideo,
        });
      }
    }

    cursor = groupEnd;
  }

  return result;
}

function buildV2IndexXmlString(
  record: Pick<SitemapCacheRecord, 'staticEntries' | 'dynamicGroups' | 'totalEpisodeParts' | 'builtAtIso'>,
  siteOrigin: string,
  escapeXml: (val: string) => string
): string {
  const todayIso = record.builtAtIso || new Date().toISOString().split('T')[0];
  let staticLastmod = todayIso;
  for (const s of record.staticEntries) {
    if (s.lastmod && s.lastmod > staticLastmod) staticLastmod = s.lastmod;
  }

  const sitemapItems: string[] = [
    `  <sitemap>\n    <loc>${escapeXml(`${siteOrigin}${SITEMAP_V2_STATIC_PATH}`)}</loc>\n    <lastmod>${escapeXml(staticLastmod.slice(0, 10))}</lastmod>\n  </sitemap>`,
  ];

  // Calculate per-part lastmod cleanly by walking group spans
  const partLastmods = new Array<string>(record.totalEpisodeParts).fill('');
  let cursor = 0;
  for (const g of record.dynamicGroups) {
    const startPart = Math.floor(cursor / SITEMAP_V2_EPISODES_MAX_URLS_PER_FILE);
    const endPart = Math.floor(
      Math.max(cursor, cursor + g.totalUrls - 1) / SITEMAP_V2_EPISODES_MAX_URLS_PER_FILE
    );
    const lm = getGroupLastmod(g, todayIso).slice(0, 10);
    for (let p = startPart; p <= endPart && p < partLastmods.length; p++) {
      if (lm > partLastmods[p]) partLastmods[p] = lm;
    }
    cursor += g.totalUrls;
  }

  for (let part = 1; part <= record.totalEpisodeParts; part++) {
    const partLastmod = (partLastmods[part - 1] || todayIso).slice(0, 10);
    const partLoc = `${siteOrigin}${SITEMAP_V2_EPISODES_PREFIX}${part}.xml`;
    sitemapItems.push(
      `  <sitemap>\n    <loc>${escapeXml(partLoc)}</loc>\n    <lastmod>${escapeXml(partLastmod)}</lastmod>\n  </sitemap>`
    );
  }

  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${sitemapItems.join('\n')}\n</sitemapindex>`;
}

function buildStaticUrlsetXmlString(
  entries: SitemapUrlEntry[],
  escapeXml: (val: string) => string
): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries
    .map(
      (entry) =>
        `  <url>\n    <loc>${escapeXml(entry.loc)}</loc>\n${
          entry.lastmod ? `    <lastmod>${escapeXml(entry.lastmod)}</lastmod>\n` : ''
        }    <changefreq>${escapeXml(entry.changefreq)}</changefreq>\n    <priority>${escapeXml(entry.priority)}</priority>\n  </url>`
    )
    .join('\n')}\n</urlset>`;
}

function buildEpisodeRichUrlsetXmlString(
  entries: SitemapUrlEntry[],
  escapeXml: (val: string) => string
): string {
  const hasImage = entries.some((e) => Boolean(e.image?.loc));
  const hasVideo = entries.some((e) =>
    Boolean(e.video && (e.video.playerLoc || e.video.contentLoc))
  );
  const namespaces = [
    'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"',
    ...(hasImage ? ['xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"'] : []),
    ...(hasVideo ? ['xmlns:video="http://www.google.com/schemas/sitemap-video/1.1"'] : []),
  ].join(' ');

  const body = entries
    .map((entry) => {
      const lines = [
        `  <url>`,
        `    <loc>${escapeXml(entry.loc)}</loc>`,
      ];
      if (entry.lastmod) {
        lines.push(`    <lastmod>${escapeXml(entry.lastmod)}</lastmod>`);
      }
      lines.push(`    <changefreq>${escapeXml(entry.changefreq)}</changefreq>`);
      lines.push(`    <priority>${escapeXml(entry.priority)}</priority>`);

      if (entry.image?.loc) {
        lines.push(`    <image:image>`);
        lines.push(`      <image:loc>${escapeXml(entry.image.loc)}</image:loc>`);
        lines.push(`      <image:title>${escapeXml(entry.image.title)}</image:title>`);
        if (entry.image.caption) {
          lines.push(`      <image:caption>${escapeXml(entry.image.caption)}</image:caption>`);
        }
        lines.push(`    </image:image>`);
      }

      if (entry.video && (entry.video.playerLoc || entry.video.contentLoc)) {
        lines.push(`    <video:video>`);
        lines.push(
          `      <video:thumbnail_loc>${escapeXml(entry.video.thumbnailLoc)}</video:thumbnail_loc>`
        );
        lines.push(`      <video:title>${escapeXml(entry.video.title)}</video:title>`);
        lines.push(
          `      <video:description>${escapeXml(entry.video.description)}</video:description>`
        );
        if (entry.video.contentLoc) {
          lines.push(
            `      <video:content_loc>${escapeXml(entry.video.contentLoc)}</video:content_loc>`
          );
        }
        if (entry.video.playerLoc) {
          lines.push(
            `      <video:player_loc allow_embed="yes">${escapeXml(entry.video.playerLoc)}</video:player_loc>`
          );
        }
        lines.push(
          `      <video:publication_date>${escapeXml(entry.video.publicationDate)}</video:publication_date>`
        );
        lines.push(`    </video:video>`);
      }

      lines.push(`  </url>`);
      return lines.join('\n');
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset ${namespaces}>\n${body}\n</urlset>`;
  if (Buffer.byteLength(xml, 'utf8') > SITEMAP_MAX_XML_BYTES && entries.length > 1) {
    // Safety trim if single chunk ever approaches 45MB
    const half = entries.slice(0, Math.floor(entries.length / 2));
    return buildEpisodeRichUrlsetXmlString(half, escapeXml);
  }
  return xml;
}

function buildLegacySitemapPartXmlString(
  partEntries: SitemapUrlEntry[],
  escapeXml: (val: string) => string
): string {
  return buildStaticUrlsetXmlString(partEntries, escapeXml);
}

async function withSitemapTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  fallbackValue: T
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise.catch(() => fallbackValue),
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallbackValue), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function registerSitemapRoutes(app: Express, deps: SitemapServiceDeps): void {
  clearSitemapServiceCache();
  const {
    molatvApiBase,
    getMolaToken,
    resolveOrigin,
    cleanText,
    slugifyTitle,
    escapeXml,
    isValidSitemapSlug,
  } = deps;

  const dramaboxV2Base = `${molatvApiBase}/dramaboxv2`;
  const netshortBase = `${molatvApiBase}/netshort`;
  const anyreelBase = `${molatvApiBase}/anyreel`;
  const meloloV2Base = `${molatvApiBase}/melolo`;

  const filterSafeLegacyEntries = (entries: SitemapUrlEntry[]): SitemapUrlEntry[] =>
    entries.filter((entry) => {
      if (LEGACY_SITEMAP_BLOCK_RE.test(entry.loc)) return false;
      const movieMatch = entry.loc.match(/\/movie\/detail\/([^/?#]+)$/i);
      if (movieMatch) {
        try {
          const decoded = decodeURIComponent(movieMatch[1]).trim().toLowerCase();
          if (!decoded || isMovieMarkedUnavailable(decoded)) return false;
        } catch {
          return false;
        }
      }
      return true;
    });

  const getCacheRecord = async (
    origin: string,
    opts: { forceRefresh?: boolean } = {}
  ): Promise<SitemapCacheRecord> => {
    const siteOrigin = DEFAULT_SITE_ORIGIN;
    const currentCatalogVersion = getSitemapCatalogVersion();
    const cached = sitemapCache.get(siteOrigin);
    const now = Date.now();

    if (
      !opts.forceRefresh &&
      cached &&
      cached.version === currentCatalogVersion &&
      cached.schemaVersion === SITEMAP_CACHE_SCHEMA_VERSION &&
      cached.batchSize === SITEMAP_V2_EPISODES_MAX_URLS_PER_FILE
    ) {
      if (now < cached.expiresAt) {
        return cached;
      }
      if (now < cached.staleUntil) {
        if (!sitemapBuildInFlight.has(siteOrigin)) {
          void getCacheRecord(origin, { forceRefresh: true }).catch(() => {});
        }
        return cached;
      }
    }

    const makeFallbackRecord = (): SitemapCacheRecord => {
      if (cached) {
        const totalEpisodeParts =
          cached.totalEpisodeUrls > 0
            ? Math.ceil(cached.totalEpisodeUrls / SITEMAP_V2_EPISODES_MAX_URLS_PER_FILE)
            : 0;
        return {
          ...cached,
          schemaVersion: SITEMAP_CACHE_SCHEMA_VERSION,
          batchSize: SITEMAP_V2_EPISODES_MAX_URLS_PER_FILE,
          totalEpisodeParts,
          legacyEntries: filterSafeLegacyEntries(cached.legacyEntries),
          indexXml: undefined,
          staticXml: undefined,
          episodePartXmls: new Map(),
          legacyPartXmls: new Map(),
        };
      }
      const todayIso = new Date().toISOString().split('T')[0];
      const staticEntries = buildCoreStaticSitemapEntries(siteOrigin, [], deps);
      return {
        expiresAt: now + SITEMAP_COLD_CACHE_TTL_MS,
        staleUntil: now + SITEMAP_STALE_TTL_MS,
        version: currentCatalogVersion,
        schemaVersion: SITEMAP_CACHE_SCHEMA_VERSION,
        batchSize: SITEMAP_V2_EPISODES_MAX_URLS_PER_FILE,
        builtAtIso: todayIso,
        degraded: true,
        staticEntries,
        dynamicGroups: [],
        totalEpisodeUrls: 0,
        totalEpisodeParts: 0,
        legacyEntries: staticEntries,
        episodePartXmls: new Map(),
        legacyPartXmls: new Map(),
      };
    };

    const waitTimeoutMs =
      cached && cached.dynamicGroups.length > 0
        ? SITEMAP_REFRESH_WAIT_MS
        : SITEMAP_COLD_BUILD_TIMEOUT_MS;

    const existingPromise = sitemapBuildInFlight.get(siteOrigin);
    if (existingPromise) {
      return withSitemapTimeout(
        existingPromise,
        waitTimeoutMs,
        makeFallbackRecord()
      );
    }

    const buildPromise = (async (): Promise<SitemapCacheRecord> => {
      const buildVersion = getSitemapCatalogVersion();
      const builtAtWibIso = formatSitemapWibIso(
        Date.now(),
        '2026-01-01T00:00:00+07:00'
      );
      const todayIso = builtAtWibIso.slice(0, 10);

      // 1) Parallel bounded fetch from catalog DB & homeCache
      const [cachedSitemap, cachedMovies, movieEpAndSrc, cachedDetailEnrichment] =
        await Promise.all([
          withSitemapTimeout(
            getCachedDramasForSitemap(SITEMAP_DB_FETCH_LIMIT),
            SITEMAP_DB_TIMEOUT_MS,
            { dramas: [], tags: [], providers: [], dbCatalogStatus: 'timeout' as const }
          ),
          withSitemapTimeout(
            listMoviesForSitemapFromDb(SITEMAP_DB_FETCH_LIMIT),
            SITEMAP_DB_TIMEOUT_MS,
            []
          ),
          withSitemapTimeout<
            Awaited<ReturnType<typeof listMovieEpisodesAndSourcesForSitemapFromDb>>
          >(
            listMovieEpisodesAndSourcesForSitemapFromDb(SITEMAP_MOVIE_SOURCES_LIMIT),
            SITEMAP_DB_TIMEOUT_MS,
            {
              episodesBySlug: new Map(),
              publicEmbedByKey: new Map(),
              publicContentByKey: new Map(),
            }
          ),
          withSitemapTimeout<SitemapCachedDetailEnrichment>(
            getCachedSitemapDetailEnrichment(),
            3500,
            {
              episodesByDrama: new Map(),
              dramaMetaByDrama: new Map(),
            }
          ),
        ]);

      const isDegraded = cachedSitemap.dbCatalogStatus === 'timeout';
      const staticEntries = buildCoreStaticSitemapEntries(
        siteOrigin,
        cachedSitemap.tags,
        deps
      );

      const seenDynamicUrls = new Set<string>();
      const seenWatchBases = new Set<string>();
      const dynamicGroups: DynamicTitleGroup[] = [];
      const legacyEntries: SitemapUrlEntry[] = [];
      const seenLegacy = new Set<string>();

      for (const s of staticEntries) {
        if (!seenLegacy.has(s.loc)) {
          seenLegacy.add(s.loc);
          legacyEntries.push({
            loc: s.loc,
            changefreq: s.changefreq,
            priority: s.priority,
            lastmod: s.lastmod,
          });
        }
      }

      const addDramaGroup = (input: {
        title: string;
        slug?: string;
        bookId: string;
        provider: ProviderName | string;
        cover?: string;
        description?: string;
        chapterCount: number;
        updatedAt?: number | string;
        priorityIndex: number;
      }) => {
        const cleanTitle = cleanText(input.title);
        const cleanSlug = resolveCanonicalDramaSlug({
          title: cleanTitle,
          slug: cleanText(input.slug),
          bookId: input.bookId,
          provider: input.provider,
        });
        const epCount = Math.min(
          SITEMAP_MAX_EPISODES_PER_TITLE,
          Math.max(0, Math.floor(Number(input.chapterCount) || 0))
        );
        const enrichedDramaMeta =
          cachedDetailEnrichment.dramaMetaByDrama.get(`${input.provider}:${input.bookId}`) ||
          cachedDetailEnrichment.dramaMetaByDrama.get(`${input.provider}:slug:${cleanSlug}`);
        const effectiveRawCover = cleanText(input.cover) || cleanText(enrichedDramaMeta?.cover);
        if (
          !cleanTitle ||
          cleanTitle.length < 2 ||
          !isValidSitemapSlug(cleanSlug) ||
          hasStrictLegacyProviderIdSuffix(cleanSlug) ||
          LEGACY_ID_SUFFIX_SLUG_RE.test(cleanSlug) ||
          epCount < 1 ||
          !effectiveRawCover
        ) {
          return;
        }
        const provSlug = getProviderRouteSlug(input.provider as ProviderName);
        if (!isValidSitemapSlug(provSlug) || provSlug === 'lk21' || provSlug === 'lookseries') {
          return;
        }

        const encodedSlug = encodeURIComponent(cleanSlug);
        const detailLoc = sanitizeSitemapLoc(
          `${siteOrigin}/${provSlug}/detail/${encodedSlug}`,
          siteOrigin
        );
        const watchBaseLoc = sanitizeSitemapLoc(
          `${siteOrigin}/${provSlug}/watch/${encodedSlug}`,
          siteOrigin
        );
        if (
          !detailLoc ||
          !watchBaseLoc ||
          seenDynamicUrls.has(detailLoc) ||
          seenWatchBases.has(watchBaseLoc)
        ) {
          return;
        }
        seenDynamicUrls.add(detailLoc);
        seenWatchBases.add(watchBaseLoc);

        const lastmod = formatSitemapWibIso(
          enrichedDramaMeta?.updatedAt || input.updatedAt,
          builtAtWibIso
        );
        const legacyDateLastmod = formatSitemapLastmod(
          enrichedDramaMeta?.updatedAt || input.updatedAt,
          todayIso
        );
        const priorityDetail = '0.6';
        const googleImageLoc = resolveGooglebotImageLoc(effectiveRawCover);
        const rawInputDesc = cleanSeoDescription(cleanText(input.description));
        const rawEnrichedDesc = cleanSeoDescription(cleanText(enrichedDramaMeta?.description));
        const fullDesc = isRealVideoDescription(rawInputDesc, cleanTitle)
          ? rawInputDesc
          : isRealVideoDescription(rawEnrichedDesc, cleanTitle)
          ? rawEnrichedDesc
          : '';
        const hasRealVideoMeta = Boolean(
          googleImageLoc && isRealVideoDescription(fullDesc, cleanTitle)
        );
        const captionDesc = trimAtWordBoundary(fullDesc, 2048);

        const cachedEpsForTitle = cachedDetailEnrichment.episodesByDrama.get(
          `${input.provider}:${input.bookId}`
        );
        let episodeOverrides: Map<number, DynamicEpisodeOverride> | undefined;
        if (cachedEpsForTitle && cachedEpsForTitle.size > 0) {
          for (const [epNum, epMeta] of cachedEpsForTitle.entries()) {
            if (epNum < 1 || epNum > epCount) continue;
            if (!epMeta.title && !epMeta.description && !epMeta.contentLoc && !epMeta.updatedAt) {
              continue;
            }
            if (!episodeOverrides) episodeOverrides = new Map();
            episodeOverrides.set(epNum, {
              title: epMeta.title,
              description: epMeta.description,
              contentLoc: epMeta.contentLoc,
              lastmod: epMeta.updatedAt
                ? formatSitemapWibIso(epMeta.updatedAt, lastmod)
                : undefined,
            });
          }
        }

        dynamicGroups.push({
          kind: 'drama',
          title: cleanTitle,
          description: fullDesc,
          detailLoc,
          watchBaseLoc,
          episodeNumbers: [],
          contiguousMaxEpisode: epCount,
          episodeOverrides,
          lastmod,
          priorityDetail,
          priorityEpisode: '0.6',
          image: googleImageLoc
            ? {
                loc: googleImageLoc,
                title: cleanTitle,
                ...(captionDesc ? { caption: captionDesc } : {}),
              }
            : undefined,
          hasRealVideoMeta,
          totalUrls: epCount,
        });

        if (!seenLegacy.has(detailLoc)) {
          seenLegacy.add(detailLoc);
          legacyEntries.push({
            loc: detailLoc,
            changefreq: 'daily',
            priority: input.priorityIndex < 150 ? '0.9' : '0.8',
            lastmod: legacyDateLastmod,
          });
        }
      };

      let validDramaIndex = 0;
      for (const item of cachedSitemap.dramas) {
        addDramaGroup({
          title: item.title,
          slug: item.slug,
          bookId: item.bookId,
          provider: item.provider,
          cover: item.cover,
          description: item.description,
          chapterCount: item.chapterCount ?? 0,
          updatedAt: item.updatedAt,
          priorityIndex: validDramaIndex,
        });
        validDramaIndex++;
      }

      const addMovieGroup = (input: {
        slug: string;
        title: string;
        cover: string;
        description?: string;
        movieType: 'movie' | 'series';
        updatedAt?: number | string;
        priorityIndex: number;
      }) => {
        const cleanTitle = cleanText(input.title);
        const cleanSlug = cleanText(input.slug).toLowerCase();
        if (
          !cleanTitle ||
          cleanTitle.length < 2 ||
          !isValidSitemapSlug(cleanSlug) ||
          isMovieMarkedUnavailable(cleanSlug) ||
          !cleanText(input.cover)
        ) {
          return;
        }
        const encodedSlug = encodeURIComponent(cleanSlug);
        const detailLoc = sanitizeSitemapLoc(
          `${siteOrigin}/movie/detail/${encodedSlug}`,
          siteOrigin
        );
        const watchBaseLoc = sanitizeSitemapLoc(
          `${siteOrigin}/movie/watch/${encodedSlug}`,
          siteOrigin
        );
        if (
          !detailLoc ||
          !watchBaseLoc ||
          seenDynamicUrls.has(detailLoc) ||
          seenWatchBases.has(watchBaseLoc)
        ) {
          return;
        }
        seenDynamicUrls.add(detailLoc);
        seenWatchBases.add(watchBaseLoc);

        const lastmod = formatSitemapWibIso(input.updatedAt, builtAtWibIso);
        const legacyDateLastmod = formatSitemapLastmod(input.updatedAt, todayIso);
        const priorityDetail = '0.6';
        const googleImageLoc = resolveGooglebotImageLoc(input.cover);
        const fullDesc = cleanSeoDescription(cleanText(input.description));
        const hasRealVideoMeta = Boolean(
          googleImageLoc && isRealVideoDescription(fullDesc, cleanTitle)
        );
        const captionDesc = trimAtWordBoundary(fullDesc, 2048);

        const dbEps = movieEpAndSrc.episodesBySlug.get(cleanSlug) || [];
        const isMultiEpisodeSeries = input.movieType === 'series' && dbEps.length > 1;
        const episodeOverrides = new Map<number, DynamicEpisodeOverride>();

        const isSafeExternalPlayerUrl = (rawCandidate?: string | null): boolean => {
          const raw = String(rawCandidate || '').trim();
          if (!raw || SECRET_OR_INTERNAL_URL_RE.test(raw) || LEGACY_SITEMAP_BLOCK_RE.test(raw)) {
            return false;
          }
          try {
            const parsed = new URL(raw);
            if (parsed.protocol !== 'https:' || isPrivateOrLocalHost(parsed.hostname)) {
              return false;
            }
            const expectedHost = new URL(siteOrigin).hostname.toLowerCase();
            if (isOwnOrRestrictedVideoHost(parsed.hostname, expectedHost)) {
              return false;
            }
            if (NON_VIDEO_ASSET_OR_META_PATH_RE.test(parsed.pathname) || /\/api\//i.test(parsed.pathname)) {
              return false;
            }
            if (DIRECT_VIDEO_PATH_RE.test(parsed.pathname)) {
              return false;
            }
            return true;
          } catch {
            return false;
          }
        };

        const ep1DbMeta = dbEps.find((ep) => ep.episodeNumber === 1);
        const ep1EmbedRaw = movieEpAndSrc.publicEmbedByKey.get(`${cleanSlug}:1`);
        const ep1ContentRaw = movieEpAndSrc.publicContentByKey?.get(`${cleanSlug}:1`);
        const ep1Lastmod = ep1DbMeta
          ? formatSitemapWibIso(ep1DbMeta.updatedAt, lastmod)
          : lastmod;
        episodeOverrides.set(1, {
          title: ep1DbMeta?.title || undefined,
          lastmod: ep1Lastmod,
          playerLoc: isSafeExternalPlayerUrl(ep1EmbedRaw) ? ep1EmbedRaw : undefined,
          contentLoc: ep1ContentRaw,
        });

        const episodeNumbers: number[] = [];
        if (isMultiEpisodeSeries) {
          for (const ep of dbEps) {
            if (ep.episodeNumber < 2 || ep.episodeNumber > SITEMAP_MAX_EPISODES_PER_TITLE) {
              continue;
            }
            const epLoc = sanitizeSitemapLoc(
              `${watchBaseLoc}?ep=${ep.episodeNumber}`,
              siteOrigin
            );
            if (!epLoc || seenDynamicUrls.has(epLoc)) continue;
            seenDynamicUrls.add(epLoc);
            const epLastmod = formatSitemapWibIso(ep.updatedAt, lastmod);
            const epEmbedRaw = movieEpAndSrc.publicEmbedByKey.get(
              `${cleanSlug}:${ep.episodeNumber}`
            );
            const epContentRaw = movieEpAndSrc.publicContentByKey?.get(
              `${cleanSlug}:${ep.episodeNumber}`
            );
            episodeNumbers.push(ep.episodeNumber);
            episodeOverrides.set(ep.episodeNumber, {
              title: ep.title || undefined,
              lastmod: epLastmod,
              playerLoc: isSafeExternalPlayerUrl(epEmbedRaw) ? epEmbedRaw : undefined,
              contentLoc: epContentRaw,
            });
          }
        }

        dynamicGroups.push({
          kind: 'movie',
          title: cleanTitle,
          description: fullDesc,
          detailLoc,
          watchBaseLoc,
          episodeNumbers,
          episodeOverrides,
          lastmod,
          priorityDetail,
          priorityEpisode: '0.6',
          image: googleImageLoc
            ? {
                loc: googleImageLoc,
                title: cleanTitle,
                ...(captionDesc ? { caption: captionDesc } : {}),
              }
            : undefined,
          hasRealVideoMeta,
          totalUrls: 1 + episodeNumbers.length,
        });

        if (!seenLegacy.has(detailLoc)) {
          seenLegacy.add(detailLoc);
          legacyEntries.push({
            loc: detailLoc,
            changefreq: 'daily',
            priority: input.priorityIndex < 50 ? '0.9' : '0.85',
            lastmod: legacyDateLastmod,
          });
        }
      };

      let validMovieIndex = 0;
      for (const m of cachedMovies) {
        addMovieGroup({
          slug: m.slug,
          title: m.title,
          cover: m.cover,
          description: m.description,
          movieType: m.movieType,
          updatedAt: m.updatedAt,
          priorityIndex: validMovieIndex,
        });
        validMovieIndex++;
      }

      // 2) Cold-boot upstream fallbacks ONLY when DB/cache are empty (bounded timeout, never leaks token)
      const coldTasks: Promise<void>[] = [];
      if (cachedMovies.length === 0) {
        coldTasks.push(
          (async () => {
            try {
              const [lkHome, lsFeed] = await withSitemapTimeout(
                Promise.all([
                  getLk21Home(getMolaToken, origin).catch(() => null),
                  getLookSeriesFeed(getMolaToken, 'foryou', 1).catch(() => null),
                ]),
                SITEMAP_UPSTREAM_TIMEOUT_MS,
                [null, null]
              );
              const flatMovies = [
                ...(lkHome?.rows || []).flatMap((r) => r.items || []),
                ...(lsFeed?.items || []),
              ];
              for (const m of flatMovies) {
                addMovieGroup({
                  slug: m.slug,
                  title: m.title,
                  cover: m.cover || m.coverHz || m.coverVt,
                  description: m.description,
                  movieType: m.type === 'series' ? 'series' : 'movie',
                  updatedAt: undefined,
                  priorityIndex: validMovieIndex++,
                });
              }
            } catch {
              // Ignore cold movie sitemap fallback errors
            }
          })()
        );
      }

      if (cachedSitemap.dramas.length === 0) {
        coldTasks.push(
          (async () => {
            try {
              const token = getMolaToken();
              if (!token) return;
              const settled = await withSitemapTimeout<
                PromiseSettledResult<globalThis.Response>[]
              >(
                Promise.allSettled([
                  fetch(
                    `${dramaboxV2Base}/ranking?page=1&lang=en&token=${token}`,
                    { signal: AbortSignal.timeout(SITEMAP_UPSTREAM_TIMEOUT_MS) }
                  ),
                  fetch(
                    `${dramaboxV2Base}/terbaru?page=1&lang=en&token=${token}`,
                    { signal: AbortSignal.timeout(SITEMAP_UPSTREAM_TIMEOUT_MS) }
                  ),
                  fetch(
                    `${netshortBase}/trending?page=1&lang=en_US&token=${token}`,
                    { signal: AbortSignal.timeout(SITEMAP_UPSTREAM_TIMEOUT_MS) }
                  ),
                  fetch(
                    `${netshortBase}/all?page=1&lang=en_US&token=${token}`,
                    { signal: AbortSignal.timeout(SITEMAP_UPSTREAM_TIMEOUT_MS) }
                  ),
                  fetch(
                    `${anyreelBase}/foryou?page=1&lang=en&token=${token}`,
                    { signal: AbortSignal.timeout(SITEMAP_UPSTREAM_TIMEOUT_MS) }
                  ),
                  fetch(
                    `${meloloV2Base}/rank?page=1&page_size=18&token=${token}`,
                    { signal: AbortSignal.timeout(SITEMAP_UPSTREAM_TIMEOUT_MS) }
                  ),
                ]),
                SITEMAP_UPSTREAM_TIMEOUT_MS + 300,
                []
              );
              const providers: ProviderName[] = [
                'DramaBoxV2',
                'DramaBoxV2',
                'NetShort',
                'NetShort',
                'AnyReel',
                'MeloLoV2',
              ];
              const processResult = async (
                r: PromiseSettledResult<globalThis.Response>,
                provider: ProviderName
              ) => {
                if (r.status !== 'fulfilled' || !r.value.ok) return;
                const json = (await r.value.json()) as Record<string, unknown>;
                const list = Array.isArray(json.books)
                  ? (json.books as Record<string, unknown>[])
                  : Array.isArray(json.data) &&
                    Array.isArray((json.data[0] as Record<string, unknown>)?.books)
                  ? ((json.data[0] as Record<string, unknown>).books as Record<
                      string,
                      unknown
                    >[])
                  : Array.isArray(json.data)
                  ? (json.data as Record<string, unknown>[])
                  : [];
                for (const item of list) {
                  addDramaGroup({
                    title: cleanText(item.bookName ?? item.title ?? item.book_name ?? item.name),
                    bookId: cleanText(
                      item.bookId ?? item.book_id ?? item.playlet_id ?? item.drama_id ?? item.id
                    ),
                    provider,
                    cover: cleanText(
                      item.cover ??
                        item.coverUrl ??
                        item.bookCover ??
                        item.book_cover ??
                        item.coverWap ??
                        item.vertical_poster_url ??
                        item.poster
                    ),
                    description: cleanText(
                      item.introduction ??
                        item.description ??
                        item.synopsis ??
                        item.intro ??
                        item.summary ??
                        item.brief ??
                        item.desc ??
                        item.abstract ??
                        item.shortPlayIntroduce ??
                        item.introduce
                    ),
                    chapterCount:
                      Number(
                        item.chapterCount ??
                          item.totalEpisodes ??
                          item.episodeCount ??
                          item.episode_count ??
                          1
                      ) || 1,
                    updatedAt: (item.publishTime ??
                      item.publishedAt ??
                      item.shelfTime ??
                      item.updateTime ??
                      item.updatedAt ??
                      item.createTime ??
                      item.createdAt) as number | string | undefined,
                    priorityIndex: validDramaIndex++,
                  });
                }
              };
              await Promise.all(
                settled.map((resItem, idx) =>
                  processResult(resItem, providers[idx] || 'DramaBoxV2')
                )
              );
            } catch {
              // Fallback safely to static entries
            }
          })()
        );
      }

      if (coldTasks.length > 0) {
        await Promise.all(coldTasks);
      }

      if (isDegraded && cached && cached.dynamicGroups.length > dynamicGroups.length) {
        const sameBatchConfig =
          cached.schemaVersion === SITEMAP_CACHE_SCHEMA_VERSION &&
          cached.batchSize === SITEMAP_V2_EPISODES_MAX_URLS_PER_FILE;
        const preservedParts =
          cached.totalEpisodeUrls > 0
            ? Math.ceil(cached.totalEpisodeUrls / SITEMAP_V2_EPISODES_MAX_URLS_PER_FILE)
            : 0;
        const preserved: SitemapCacheRecord = {
          ...cached,
          schemaVersion: SITEMAP_CACHE_SCHEMA_VERSION,
          batchSize: SITEMAP_V2_EPISODES_MAX_URLS_PER_FILE,
          totalEpisodeParts: preservedParts,
          indexXml: sameBatchConfig ? cached.indexXml : undefined,
          episodePartXmls: sameBatchConfig ? cached.episodePartXmls : new Map(),
          expiresAt: Date.now() + SITEMAP_COLD_CACHE_TTL_MS,
          staleUntil: Date.now() + SITEMAP_STALE_TTL_MS,
        };
        if (!preserved.indexXml) {
          preserved.indexXml = buildV2IndexXmlString(preserved, siteOrigin, escapeXml);
        }
        sitemapCache.set(siteOrigin, preserved);
        return preserved;
      }

      const totalEpisodeUrls = dynamicGroups.reduce((acc, g) => acc + g.totalUrls, 0);
      const totalEpisodeParts =
        totalEpisodeUrls > 0
          ? Math.ceil(totalEpisodeUrls / SITEMAP_V2_EPISODES_MAX_URLS_PER_FILE)
          : 0;

      const builtAt = Date.now();
      const ttl =
        !isDegraded && dynamicGroups.length > 0
          ? SITEMAP_CACHE_TTL_MS
          : SITEMAP_COLD_CACHE_TTL_MS;

      const record: SitemapCacheRecord = {
        expiresAt: builtAt + ttl,
        staleUntil: builtAt + SITEMAP_STALE_TTL_MS,
        version: buildVersion,
        schemaVersion: SITEMAP_CACHE_SCHEMA_VERSION,
        batchSize: SITEMAP_V2_EPISODES_MAX_URLS_PER_FILE,
        builtAtIso: todayIso,
        degraded: isDegraded,
        staticEntries,
        dynamicGroups,
        totalEpisodeUrls,
        totalEpisodeParts,
        legacyEntries,
        episodePartXmls: new Map(),
        legacyPartXmls: new Map(),
      };
      record.indexXml = buildV2IndexXmlString(record, siteOrigin, escapeXml);
      record.staticXml = buildStaticUrlsetXmlString(staticEntries, escapeXml);
      sitemapCache.set(siteOrigin, record);

      return record;
    })().finally(() => {
      sitemapBuildInFlight.delete(siteOrigin);
    });

    sitemapBuildInFlight.set(siteOrigin, buildPromise);

    return withSitemapTimeout(
      buildPromise,
      waitTimeoutMs,
      makeFallbackRecord()
    );
  };

  const sendXmlSuccess = (res: Response, xml: string, cacheControl: string) => {
    const hash = crypto
      .createHash('sha1')
      .update(xml)
      .digest('hex')
      .slice(0, 16);
    res
      .status(200)
      .setHeader('Content-Type', 'application/xml; charset=utf-8')
      .setHeader('X-Content-Type-Options', 'nosniff')
      .setHeader('Cache-Control', cacheControl)
      .setHeader(
        'ETag',
        `"sm-v${SITEMAP_CACHE_SCHEMA_VERSION}-${SITEMAP_V2_EPISODES_MAX_URLS_PER_FILE}-${hash}"`
      )
      .setHeader('Vary', 'Accept-Encoding')
      .send(xml);
  };

  const sendXml404 = (res: Response, message: string) => {
    res
      .status(404)
      .setHeader('Content-Type', 'application/xml; charset=utf-8')
      .setHeader('X-Content-Type-Options', 'nosniff')
      .setHeader('X-Robots-Tag', 'noindex, nofollow')
      .setHeader('Cache-Control', 'no-store')
      .send(`<?xml version="1.0" encoding="UTF-8"?>\n<error>${escapeXml(message)}</error>`);
  };

  const sendXml503 = (res: Response, message: string) => {
    res
      .status(503)
      .setHeader('Content-Type', 'application/xml; charset=utf-8')
      .setHeader('X-Content-Type-Options', 'nosniff')
      .setHeader('X-Robots-Tag', 'noindex, nofollow')
      .setHeader('Retry-After', '30')
      .setHeader('Cache-Control', 'no-store')
      .send(`<?xml version="1.0" encoding="UTF-8"?>\n<error>${escapeXml(message)}</error>`);
  };

  const CACHE_CONTROL_PUBLIC =
    'public, max-age=60, s-maxage=60, must-revalidate';

  const handleSitemapIndexXml = async (req: Request, res: Response) => {
    const siteOrigin = DEFAULT_SITE_ORIGIN;
    try {
      const origin = resolveOrigin(req);
      const record = await getCacheRecord(origin);
      if (record.degraded) {
        sendXml503(res, 'Sitemap temporarily unavailable while catalog loads');
        return;
      }
      const xml =
        record.indexXml || buildV2IndexXmlString(record, siteOrigin, escapeXml);
      record.indexXml = xml;
      sendXmlSuccess(res, xml, CACHE_CONTROL_PUBLIC);
    } catch {
      const stale = sitemapCache.get(siteOrigin);
      if (stale && stale.totalEpisodeParts > 0) {
        const xml =
          stale.indexXml || buildV2IndexXmlString(stale, siteOrigin, escapeXml);
        sendXmlSuccess(res, xml, CACHE_CONTROL_PUBLIC);
        return;
      }
      sendXml503(res, 'Sitemap temporarily unavailable');
    }
  };

  const handleStaticSitemapV2Xml = async (req: Request, res: Response) => {
    const siteOrigin = DEFAULT_SITE_ORIGIN;
    try {
      const origin = resolveOrigin(req);
      const record = await getCacheRecord(origin);
      const xml =
        record.staticXml ||
        buildStaticUrlsetXmlString(record.staticEntries, escapeXml);
      record.staticXml = xml;
      sendXmlSuccess(res, xml, CACHE_CONTROL_PUBLIC);
    } catch {
      const fallbackStatic = buildCoreStaticSitemapEntries(siteOrigin, [], deps);
      sendXmlSuccess(
        res,
        buildStaticUrlsetXmlString(fallbackStatic, escapeXml),
        'public, max-age=60'
      );
    }
  };

  const handleEpisodesSitemapV2Xml = async (req: Request, res: Response) => {
    const siteOrigin = DEFAULT_SITE_ORIGIN;
    const pageRaw = req.params[0] ?? req.params.page ?? '';
    if (!/^[1-9]\d*$/.test(pageRaw)) {
      sendXml404(res, 'Invalid episode sitemap page');
      return;
    }

    const page = Number(pageRaw);
    try {
      const origin = resolveOrigin(req);
      const record = await getCacheRecord(origin);
      if (record.degraded) {
        sendXml503(res, 'Episode sitemap temporarily unavailable while catalog loads');
        return;
      }
      if (record.totalEpisodeParts < 1 || page < 1 || page > record.totalEpisodeParts) {
        sendXml404(res, 'Episode sitemap page not found');
        return;
      }

      let xml = record.episodePartXmls.get(page);
      if (!xml) {
        const partEntries = sliceDynamicEpisodeEntries(
          record.dynamicGroups,
          page,
          SITEMAP_V2_EPISODES_MAX_URLS_PER_FILE
        );
        if (partEntries.length === 0) {
          sendXml404(res, 'Episode sitemap page empty');
          return;
        }
        xml = buildEpisodeRichUrlsetXmlString(partEntries, escapeXml);
        if (record.episodePartXmls.size >= SITEMAP_MAX_CACHED_PART_XMLS) {
          const oldestKey = record.episodePartXmls.keys().next().value;
          if (oldestKey !== undefined) {
            record.episodePartXmls.delete(oldestKey);
          }
        }
        record.episodePartXmls.set(page, xml);
      }

      sendXmlSuccess(res, xml, CACHE_CONTROL_PUBLIC);
    } catch {
      const stale = sitemapCache.get(siteOrigin);
      if (stale && page >= 1 && page <= stale.totalEpisodeParts) {
        const staleXml =
          stale.episodePartXmls.get(page) ||
          buildEpisodeRichUrlsetXmlString(
            sliceDynamicEpisodeEntries(
              stale.dynamicGroups,
              page,
              SITEMAP_V2_EPISODES_MAX_URLS_PER_FILE
            ),
            escapeXml
          );
        if (staleXml) {
          sendXmlSuccess(res, staleXml, CACHE_CONTROL_PUBLIC);
          return;
        }
      }
      sendXml503(res, 'Episode sitemap temporarily unavailable');
    }
  };

  // Legacy sitemap part compatibility (/sitemap-part-N.xml and /sitemaps/pages-N.xml)
  const handleLegacySitemapPartXml = async (req: Request, res: Response) => {
    const siteOrigin = DEFAULT_SITE_ORIGIN;
    const pageRaw = req.params[0] ?? req.params.page ?? '';
    if (!/^[1-9]\d*$/.test(pageRaw)) {
      sendXml404(res, 'Invalid sitemap page');
      return;
    }

    const page = Number(pageRaw);
    try {
      const origin = resolveOrigin(req);
      const record = await getCacheRecord(origin);
      const totalParts = Math.max(
        1,
        Math.ceil(record.legacyEntries.length / SITEMAP_LEGACY_MAX_URLS_PER_FILE)
      );

      if (page < 1 || page > totalParts) {
        sendXml404(res, 'Sitemap part not found');
        return;
      }

      let xml = record.legacyPartXmls.get(page);
      if (!xml) {
        const start = (page - 1) * SITEMAP_LEGACY_MAX_URLS_PER_FILE;
        const partEntries = record.legacyEntries.slice(
          start,
          start + SITEMAP_LEGACY_MAX_URLS_PER_FILE
        );
        xml = buildLegacySitemapPartXmlString(partEntries, escapeXml);
        record.legacyPartXmls.set(page, xml);
      }

      sendXmlSuccess(res, xml, CACHE_CONTROL_PUBLIC);
    } catch {
      const stale = sitemapCache.get(siteOrigin);
      const fallbackEntries = stale
        ? filterSafeLegacyEntries(stale.legacyEntries)
        : buildCoreStaticSitemapEntries(siteOrigin, [], deps);
      const totalParts = Math.max(
        1,
        Math.ceil(fallbackEntries.length / SITEMAP_LEGACY_MAX_URLS_PER_FILE)
      );
      if (page < 1 || page > totalParts) {
        sendXml404(res, 'Sitemap part not found');
        return;
      }
      const start = (page - 1) * SITEMAP_LEGACY_MAX_URLS_PER_FILE;
      const fallbackXml = buildLegacySitemapPartXmlString(
        fallbackEntries.slice(start, start + SITEMAP_LEGACY_MAX_URLS_PER_FILE),
        escapeXml
      );
      sendXmlSuccess(res, fallbackXml, 'public, max-age=60');
    }
  };

  app.get('/index.xml', handleSitemapIndexXml);
  app.get('/sitemap.xml', handleSitemapIndexXml);
  app.get('/sitemap_index.xml', handleSitemapIndexXml);
  app.get(SITEMAP_V2_STATIC_PATH, handleStaticSitemapV2Xml);
  app.get(
    /^\/sitemaps\/v2\/episodes\/([a-zA-Z0-9_-]+)\.xml$/,
    handleEpisodesSitemapV2Xml
  );
  // Keep legacy sitemap parts live & non-destructive alongside v2
  app.get(
    /^\/(?:sitemap-part-|sitemaps\/pages-)([a-zA-Z0-9_-]+)\.xml$/,
    handleLegacySitemapPartXml
  );

  app.locals.warmSitemapCache = () =>
    getCacheRecord(DEFAULT_SITE_ORIGIN).catch(() => null);
}
