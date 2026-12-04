import {
  type DatabaseStatus,
  listCatalogForSitemapFromDb,
  listMoviesForSitemapFromDb,
  sanitizeDbErrorMessage,
  type SitemapCatalogDbRow,
  verifyDatabaseConnection,
} from './db.ts';
import {
  getGoogleIndexingStatus,
  resolveSiteOrigin,
} from './googleIndexing.ts';
import {
  getCachedDramasForSitemap,
  peekCachedHomeDataForSsr,
} from './homeCache.ts';
import {
  buildSitemapSnapshotFromCatalog,
  type SitemapValidationReport,
} from './sitemapService.ts';
import { getProviderRouteSlug } from '../src/constants/providerLogos.ts';
import { DEFAULT_SITE_ORIGIN } from '../src/i18n/helpers.ts';
import {
  cleanSynopsis,
  hasStrictLegacyProviderIdSuffix,
  resolveCanonicalDramaSlug,
} from '../src/utils/seo.ts';

const DIRTY_RAW_PATTERN_RE =
  /(?:https?:\/\/|t\.me\/|telegram|whatsapp|wa\.me|@[a-z0-9_]{3,}|molatv|wrapped by|wrapper note|debug note|third[-\s]?party\s*api|api\s*endpoint|response\s*code|http\s*status|synced\s*from|klik\s*link|click\s*link|bokepindo|indo18\+|porno|\bxxx\b|housedrama|house-drama|kano-drama\.xyz)/i;

const INVALID_POSTER_URL_RE =
  /(?:^|[?&/])(token|api_key|apikey|st|auth|secret|cookie|session)=|\/api\/(?:stream|proxy|mola|lk21\/proxy|lookseries\/proxy)|api\.molatv\.id|\/embed(?:\/|$)|\/og-image\.jpg$|^(?:data|blob|javascript):|\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?:[:/]|$)|housedrama|house-drama|kano-drama\.xyz/i;

const LEGACY_ID_SUFFIX_RE =
  /(?:^|-)(?:dram|book|db|ns|ar|ml|rs|sm|gs|fr|dw|fl|vg|fx|dd|ff|sr|vs|ct|md|fd|fs|ts|hs|pd|id)-\d{2,}$|-\d{5,}$/i;

export type AuditSourceMode = 'database' | 'cache';
export type EffectiveAuditSource = 'database' | 'cache' | 'hybrid';

export interface RunCatalogSeoAuditOptions {
  source?: AuditSourceMode;
  allowCacheFallback?: boolean;
}

export class SeoAuditDatabaseError extends Error {
  public readonly code:
    | 'DATABASE_UNAVAILABLE'
    | 'SCHEMA_UNAVAILABLE'
    | 'DATABASE_QUERY_FAILED';
  public readonly statusCode = 500;
  public readonly databaseEnabled = false;
  public readonly connectionVerified: boolean;
  public readonly schemaVerified: boolean;
  public readonly fallbackUsed = false;

  constructor(
    code:
      | 'DATABASE_UNAVAILABLE'
      | 'SCHEMA_UNAVAILABLE'
      | 'DATABASE_QUERY_FAILED',
    message: string,
    status?: Partial<DatabaseStatus>
  ) {
    super(sanitizeDbErrorMessage(message));
    this.name = 'SeoAuditDatabaseError';
    this.code = code;
    this.connectionVerified = Boolean(status?.connectionVerified);
    this.schemaVerified = Boolean(status?.schemaVerified);
  }
}

export interface MissingSitemapSample {
  title: string;
  provider: string;
  slug: string;
  reasons: string[];
}

export interface CatalogSeoAuditReport {
  generatedAtIso: string;
  origin: string;
  auditSource: EffectiveAuditSource;
  source: EffectiveAuditSource;
  databaseEnabled: boolean;
  connectionVerified: boolean;
  schemaVerified: boolean;
  cacheFallbackUsed: boolean;
  fallbackUsed: boolean;
  dataSourceVerification: {
    databaseRowsRead: number;
    databaseQueriesSucceeded: boolean;
    cacheFallbackUsed: boolean;
    sitemapGeneratedFromDatabase: boolean;
  };
  counts: {
    dbDramas: number;
    dbMovies: number;
    cachedDramas: number;
    uniqueCandidateDramas: number;
    homeCacheUniqueTitles: number;
    staticUrls: number;
    detailUrls: number;
  };
  quality: {
    rawDirtyDescriptionsDetected: number;
    dirtyAfterSanitizeCount: number;
    emptyCleanedSynopsisCount: number;
    shortCleanedSynopsisCount: number;
    duplicateTitleCount: number;
    duplicateCanonicalUrlCount: number;
    invalidOrMissingPosterCount: number;
  };
  sitemapCoverage: {
    activeStaticUrls: number;
    activeDetailUrls: number;
    missingOrFilteredDramaCandidates: number;
    exclusionBreakdown: {
      missingCover: number;
      lowEpisodeCount: number;
      legacyIdSlug: number;
      invalidTitle: number;
      legacyBrandRef: number;
      notInWarmSnapshot: number;
    };
    sampleExcluded: MissingSitemapSample[];
  };
  providerDistribution: Array<{ provider: string; count: number }>;
  sitemapValidation: SitemapValidationReport;
  googleIndexing: {
    configured: boolean;
    siteOrigin: string;
    counts: { submitted: number; queued: number; error: number; total: number };
    blocksWatchUrls: boolean;
  };
}

function isSafeHttpPoster(url: string): boolean {
  const clean = url.trim();
  if (!clean || clean.length <= 4) return false;
  if (/^(?:<nil>|nil|null|undefined|n\/a|na|none|-)$/i.test(clean)) return false;
  if (INVALID_POSTER_URL_RE.test(clean)) return false;
  return /^https?:\/\//i.test(clean) || clean.startsWith('/');
}

export async function runCatalogSeoAudit(
  originInput?: string,
  options?: RunCatalogSeoAuditOptions
): Promise<CatalogSeoAuditReport> {
  const origin = resolveSiteOrigin(originInput || DEFAULT_SITE_ORIGIN);
  const requestedSource: AuditSourceMode = options?.source ?? 'database';
  const allowCacheFallback = options?.allowCacheFallback ?? false;

  const dbStatus = await verifyDatabaseConnection({ allowSchemaCreation: false });

  let auditSource: EffectiveAuditSource = requestedSource;
  let cacheFallbackUsed = false;

  if (requestedSource === 'database' && !dbStatus.enabled) {
    if (!allowCacheFallback) {
      const errorCode =
        dbStatus.connectionVerified && !dbStatus.schemaVerified
          ? 'SCHEMA_UNAVAILABLE'
          : 'DATABASE_UNAVAILABLE';
      throw new SeoAuditDatabaseError(
        errorCode,
        dbStatus.reason || 'Database verification failed',
        dbStatus
      );
    }
    auditSource = 'cache';
    cacheFallbackUsed = true;
  }

  let dbDramas: SitemapCatalogDbRow[] = [];
  let dbMovies: Awaited<ReturnType<typeof listMoviesForSitemapFromDb>> = [];

  if (auditSource === 'database') {
    try {
      [dbDramas, dbMovies] = await Promise.all([
        listCatalogForSitemapFromDb(500_000, { strict: true }),
        listMoviesForSitemapFromDb(500_000, { strict: true }),
      ]);
    } catch (err) {
      throw new SeoAuditDatabaseError(
        'DATABASE_QUERY_FAILED',
        sanitizeDbErrorMessage(err),
        dbStatus
      );
    }
  }

  const [cachedCatalog, homeSnapshot, googleStatus] = await Promise.all([
    getCachedDramasForSitemap(500_000).catch(() => ({
      dramas: [],
      tags: [],
      providers: [],
      dbCatalogStatus: 'disabled' as const,
    })),
    peekCachedHomeDataForSsr().catch(() => null),
    getGoogleIndexingStatus(origin).catch(() => ({
      configured: false,
      clientEmailHint: null,
      siteOrigin: origin,
      counts: { submitted: 0, queued: 0, error: 0, total: 0 },
      recentLogs: [],
    })),
  ]);

  const homeUniqueKeys = new Set<string>();
  if (homeSnapshot) {
    const sections = [
      homeSnapshot.heroSpotlights,
      homeSnapshot.trendingTop,
      homeSnapshot.hotReleases,
      homeSnapshot.catalogGrid,
    ];
    for (const sec of sections) {
      if (!Array.isArray(sec)) continue;
      for (const item of sec) {
        if (!item?.bookId && !item?.title) continue;
        homeUniqueKeys.add(
          `${String(item.provider || 'DramaBoxV2')}:${String(item.bookId || item.title).toLowerCase()}`
        );
      }
    }
  }

  const mergedCandidates = new Map<
    string,
    {
      dramaId: string;
      provider: string;
      title: string;
      slug: string;
      description: string;
      cover: string;
      chapterCount: number;
      genres: string[];
      updatedAt: number;
    }
  >();

  if (auditSource === 'database') {
    for (const row of dbDramas) {
      const key = `${row.provider}:${row.dramaId}`;
      mergedCandidates.set(key, {
        dramaId: row.dramaId,
        provider: row.provider,
        title: row.title || '',
        slug: row.slug || '',
        description: row.description || '',
        cover: row.cover || '',
        chapterCount: Number(row.chapterCount) || 0,
        genres: Array.isArray(row.genres) ? row.genres : [],
        updatedAt: row.updatedAt,
      });
    }
  } else {
    for (const item of cachedCatalog.dramas) {
      const key = `${item.provider}:${item.bookId}`;
      if (!mergedCandidates.has(key)) {
        mergedCandidates.set(key, {
          dramaId: item.bookId,
          provider: item.provider,
          title: item.title || '',
          slug: item.slug || '',
          description: item.description || '',
          cover: item.cover || '',
          chapterCount: Number(item.chapterCount) || 0,
          genres: [],
          updatedAt: item.updatedAt,
        });
      }
    }
  }

  const builtSitemap =
    auditSource === 'database'
      ? buildSitemapSnapshotFromCatalog({
          siteOrigin: origin,
          dramas: dbDramas,
          movies: dbMovies,
          storeInCache: true,
          expectedDbDramaCount: dbDramas.length,
        })
      : buildSitemapSnapshotFromCatalog({
          siteOrigin: origin,
          dramas: cachedCatalog.dramas,
          movies: [],
          extraTags: cachedCatalog.tags,
          storeInCache: false,
          expectedDbDramaCount: 0,
        });

  const sitemapValidation = builtSitemap.validation;
  const activeDetailSet = new Set(builtSitemap.detailLocs);

  let rawDirtyDescriptionsDetected = 0;
  let dirtyAfterSanitizeCount = 0;
  let emptyCleanedSynopsisCount = 0;
  let shortCleanedSynopsisCount = 0;
  let invalidOrMissingPosterCount = 0;

  const titleOccurrenceCounts = new Map<string, number>();
  const canonicalUrlCounts = new Map<string, number>();
  const providerCounts = new Map<string, number>();

  let missingOrFilteredDramaCandidates = 0;
  const exclusionBreakdown = {
    missingCover: 0,
    lowEpisodeCount: 0,
    legacyIdSlug: 0,
    invalidTitle: 0,
    legacyBrandRef: 0,
    notInWarmSnapshot: 0,
  };
  const sampleExcluded: MissingSitemapSample[] = [];

  for (const item of mergedCandidates.values()) {
    const rawDesc = item.description.trim();
    if (rawDesc && DIRTY_RAW_PATTERN_RE.test(rawDesc)) {
      rawDirtyDescriptionsDetected += 1;
    }

    const cleanedDesc = cleanSynopsis(rawDesc);
    if (cleanedDesc && DIRTY_RAW_PATTERN_RE.test(cleanedDesc)) {
      dirtyAfterSanitizeCount += 1;
    }
    if (!cleanedDesc) {
      emptyCleanedSynopsisCount += 1;
    } else if (cleanedDesc.length < 60) {
      shortCleanedSynopsisCount += 1;
    }

    if (!isSafeHttpPoster(item.cover)) {
      invalidOrMissingPosterCount += 1;
    }

    const cleanTitle = cleanSynopsis(item.title) || item.title.trim();
    const normTitle = cleanTitle.toLowerCase();
    if (normTitle) {
      titleOccurrenceCounts.set(
        normTitle,
        (titleOccurrenceCounts.get(normTitle) || 0) + 1
      );
    }

    providerCounts.set(
      item.provider,
      (providerCounts.get(item.provider) || 0) + 1
    );

    const canonicalSlug = resolveCanonicalDramaSlug({
      title: cleanTitle,
      slug: item.slug,
      bookId: item.dramaId,
      provider: item.provider,
    });
    const provSlug = getProviderRouteSlug(item.provider);
    const canonicalUrl = `${origin}/${provSlug}/detail/${encodeURIComponent(canonicalSlug)}`;
    canonicalUrlCounts.set(
      canonicalUrl,
      (canonicalUrlCounts.get(canonicalUrl) || 0) + 1
    );

    const reasons: string[] = [];
    if (!item.cover.trim()) {
      exclusionBreakdown.missingCover += 1;
      reasons.push('missing_cover');
    }
    if (item.chapterCount < 1) {
      exclusionBreakdown.lowEpisodeCount += 1;
      reasons.push('chapter_count_lt_1');
    }
    if (
      hasStrictLegacyProviderIdSuffix(canonicalSlug) ||
      LEGACY_ID_SUFFIX_RE.test(canonicalSlug)
    ) {
      exclusionBreakdown.legacyIdSlug += 1;
      reasons.push('legacy_id_slug');
    }
    if (!cleanTitle || cleanTitle.length < 2) {
      exclusionBreakdown.invalidTitle += 1;
      reasons.push('invalid_title');
    }
    if (/(?:housedrama|house-drama|kano-drama\.xyz)/i.test(canonicalSlug)) {
      exclusionBreakdown.legacyBrandRef += 1;
      reasons.push('legacy_brand_ref');
    }
    if (
      reasons.length === 0 &&
      activeDetailSet.size > 0 &&
      !activeDetailSet.has(canonicalUrl)
    ) {
      exclusionBreakdown.notInWarmSnapshot += 1;
      reasons.push('not_in_warm_snapshot');
    }

    if (reasons.length > 0) {
      missingOrFilteredDramaCandidates += 1;
      if (sampleExcluded.length < 20) {
        sampleExcluded.push({
          title: cleanTitle || item.title,
          provider: item.provider,
          slug: canonicalSlug,
          reasons,
        });
      }
    }
  }

  for (const movie of dbMovies) {
    const rawDesc = (movie.description || '').trim();
    if (rawDesc && DIRTY_RAW_PATTERN_RE.test(rawDesc)) {
      rawDirtyDescriptionsDetected += 1;
    }
    const cleanedDesc = cleanSynopsis(rawDesc);
    if (cleanedDesc && DIRTY_RAW_PATTERN_RE.test(cleanedDesc)) {
      dirtyAfterSanitizeCount += 1;
    }
    if (!isSafeHttpPoster(movie.cover || '')) {
      invalidOrMissingPosterCount += 1;
    }
  }

  let duplicateTitleCount = 0;
  for (const cnt of titleOccurrenceCounts.values()) {
    if (cnt > 1) duplicateTitleCount += cnt - 1;
  }

  let duplicateCanonicalUrlCount = 0;
  for (const cnt of canonicalUrlCounts.values()) {
    if (cnt > 1) duplicateCanonicalUrlCount += cnt - 1;
  }

  const providerDistribution = Array.from(providerCounts.entries())
    .map(([provider, count]) => ({ provider, count }))
    .sort((a, b) => b.count - a.count);

  const databaseRowsRead =
    auditSource === 'database' ? dbDramas.length + dbMovies.length : 0;

  return {
    generatedAtIso: new Date().toISOString(),
    origin,
    auditSource,
    source: auditSource,
    databaseEnabled: dbStatus.enabled,
    connectionVerified: dbStatus.connectionVerified,
    schemaVerified: dbStatus.schemaVerified,
    cacheFallbackUsed,
    fallbackUsed: cacheFallbackUsed,
    dataSourceVerification: {
      databaseRowsRead,
      databaseQueriesSucceeded: auditSource === 'database',
      cacheFallbackUsed,
      sitemapGeneratedFromDatabase: auditSource === 'database',
    },
    counts: {
      dbDramas: dbDramas.length,
      dbMovies: dbMovies.length,
      cachedDramas: cachedCatalog.dramas.length,
      uniqueCandidateDramas: mergedCandidates.size,
      homeCacheUniqueTitles: homeUniqueKeys.size,
      staticUrls: builtSitemap.staticLocs.length,
      detailUrls: builtSitemap.detailLocs.length,
    },
    quality: {
      rawDirtyDescriptionsDetected,
      dirtyAfterSanitizeCount,
      emptyCleanedSynopsisCount,
      shortCleanedSynopsisCount,
      duplicateTitleCount,
      duplicateCanonicalUrlCount,
      invalidOrMissingPosterCount,
    },
    sitemapCoverage: {
      activeStaticUrls: builtSitemap.staticLocs.length,
      activeDetailUrls: builtSitemap.detailLocs.length,
      missingOrFilteredDramaCandidates,
      exclusionBreakdown,
      sampleExcluded,
    },
    providerDistribution,
    sitemapValidation,
    googleIndexing: {
      configured: googleStatus.configured,
      siteOrigin: googleStatus.siteOrigin,
      counts: googleStatus.counts,
      blocksWatchUrls: true,
    },
  };
}

