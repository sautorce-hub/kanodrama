import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { config as loadEnv } from 'dotenv';
import { getProviderRouteSlug } from '../src/constants/providerLogos.ts';
import { DEFAULT_SITE_ORIGIN } from '../src/i18n/helpers.ts';
import {
  cleanSynopsis,
  classifyDuplicateTitles,
  classifyPosterUrl,
  classifySynopsis,
  detectDirtyText,
  generateSeoSummaryId,
  isPredominantlyEnglishDramaMetadata,
  resolveCanonicalDramaSlug,
  resolveFactualSynopsisFallback,
  slugifyDramaTitle,
} from '../src/utils/seo.ts';
import { resolveGooglebotImageLoc } from '../server/sitemapService.ts';

export interface DramaCleanupInputRow {
  dramaId: string;
  provider: string;
  slug: string;
  title: string;
  description: string;
  cover: string;
  chapterCount: number;
  genres: string[];
  popularityScore: number;
  dramaJson: Record<string, unknown>;
}

export interface PlannedDramaUpdate {
  dramaId: string;
  provider: string;
  title: string;
  changedFields: string[];
  before: {
    slug: string;
    canonicalUrl: string;
    descriptionLength: number;
    wasDirty: boolean;
    cover: string;
    posterCategory: string;
  };
  after: {
    slug: string;
    canonicalUrl: string;
    description: string;
    cover: string;
    posterCategory: string;
    seoSummaryIdWordCount: number;
    needsManualReview: boolean;
    duplicateGroupId?: string;
    primaryCanonicalUrl?: string;
  };
  nextDramaJson: Record<string, unknown>;
}

export interface CatalogCleanupPlan {
  origin: string;
  scannedRows: number;
  plannedUpdatesCount: number;
  deletionsPlanned: 0;
  metrics: {
    before: {
      rawDirtyDescriptions: number;
      dirtyAfterSanitize: number;
      emptyCleanedDescriptions: number;
      shortCleanedDescriptions: number;
      duplicateCanonicalUrls: number;
      proxyOrInvalidPosters: number;
    };
    after: {
      dirtyDescriptionsRemaining: number;
      duplicateCanonicalUrls: number;
      seoSummariesAddedOrUpdated: number;
      needsManualReviewCount: number;
      proxyCoversUnwrapped: number;
      slugsDisambiguated: number;
    };
  };
  updates: PlannedDramaUpdate[];
}

export interface RunCatalogSeoCleanupOptions {
  apply?: boolean;
  limit?: number;
  origin?: string;
  verbose?: boolean;
}

export interface RunCatalogSeoCleanupResult extends CatalogCleanupPlan {
  mode: 'dry-run' | 'apply';
  appliedUpdatesCount: number;
  databaseEnabled: boolean;
  connectionVerified: boolean;
  schemaVerified: boolean;
}

export function loadCleanupEnvironment(): void {
  const cwdEnv = path.resolve(process.cwd(), '.env');
  if (fs.existsSync(cwdEnv)) {
    loadEnv({ path: cwdEnv, override: false });
  }
  const prodEnvPath = '/home/ubuntu/kanodrama/.env';
  if (!(process.env.DATABASE_URL || '').trim() && fs.existsSync(prodEnvPath)) {
    loadEnv({ path: prodEnvPath, override: false });
  }
}

export function planCatalogSeoCleanup(
  rows: DramaCleanupInputRow[],
  options?: { origin?: string; limit?: number }
): CatalogCleanupPlan {
  const origin = (options?.origin || DEFAULT_SITE_ORIGIN).replace(/\/+$/, '');
  const limit =
    typeof options?.limit === 'number' && options.limit > 0
      ? Math.floor(options.limit)
      : rows.length;

  let rawDirtyDescriptions = 0;
  let dirtyAfterSanitize = 0;
  let emptyCleanedDescriptions = 0;
  let shortCleanedDescriptions = 0;
  let proxyOrInvalidPosters = 0;

  const beforeCanonicalCounts = new Map<string, number>();
  const duplicateInput = rows.map((row) => {
    const cleanTitle = cleanSynopsis(row.title) || row.title.trim();
    const resolvedSlug = resolveCanonicalDramaSlug({
      title: cleanTitle,
      slug: row.slug,
      bookId: row.dramaId,
      provider: row.provider,
    });
    const provSlug = getProviderRouteSlug(row.provider);
    const canonicalUrl = `${origin}/${provSlug}/detail/${encodeURIComponent(resolvedSlug)}`;
    beforeCanonicalCounts.set(canonicalUrl, (beforeCanonicalCounts.get(canonicalUrl) || 0) + 1);
    return {
      dramaId: row.dramaId,
      provider: row.provider,
      title: cleanTitle || row.title,
      slug: resolvedSlug,
      canonicalUrl,
      chapterCount: row.chapterCount,
      description: row.description,
      cover: row.cover,
      popularityScore: row.popularityScore,
    };
  });

  let beforeDupCanonical = 0;
  for (const cnt of beforeCanonicalCounts.values()) {
    if (cnt > 1) beforeDupCanonical += cnt - 1;
  }

  const dupReport = classifyDuplicateTitles(duplicateInput, origin);
  const dupLookup = new Map<
    string,
    { duplicateGroupId: string; primaryCanonicalUrl: string; isAlias: boolean }
  >();
  for (const grp of dupReport.groups) {
    const pKey = `${grp.primaryRecord.provider}:${grp.primaryRecord.dramaId}`;
    dupLookup.set(pKey, {
      duplicateGroupId: grp.duplicateGroupId,
      primaryCanonicalUrl: grp.keptUrl,
      isAlias: false,
    });
    for (const alias of grp.aliasRecords) {
      const aKey = `${alias.provider}:${alias.dramaId}`;
      if (!dupLookup.has(aKey)) {
        dupLookup.set(aKey, {
          duplicateGroupId: grp.duplicateGroupId,
          primaryCanonicalUrl: grp.keptUrl,
          isAlias: true,
        });
      }
    }
  }

  // Sort by popularity desc so primary entries keep cleanest base slugs first
  const orderedIndices = rows
    .map((_, idx) => idx)
    .sort((a, b) => (rows[b].popularityScore || 0) - (rows[a].popularityScore || 0));

  const claimedSlugs = new Set<string>();
  const claimedUrls = new Set<string>();
  const assignedSlugs = new Map<number, string>();

  for (const idx of orderedIndices) {
    const row = rows[idx];
    const cleanTitle = cleanSynopsis(row.title) || row.title.trim();
    const provSlug = getProviderRouteSlug(row.provider);
    const baseFromTitle = slugifyDramaTitle(cleanTitle);
    const preferredSlug = resolveCanonicalDramaSlug({
      title: cleanTitle,
      slug: row.slug,
      bookId: row.dramaId,
      provider: row.provider,
    });
    const baseCandidate =
      baseFromTitle && baseFromTitle !== 'series' ? baseFromTitle : preferredSlug;

    let chosenSlug = preferredSlug;
    let chosenUrl = `${origin}/${provSlug}/detail/${encodeURIComponent(chosenSlug)}`;

    if (claimedSlugs.has(chosenSlug.toLowerCase()) || claimedUrls.has(chosenUrl)) {
      let resolved = '';
      for (let num = 2; num <= 999; num += 1) {
        const numbered = `${baseCandidate.slice(0, 74)}-${num}`;
        const urlCandidate = `${origin}/${provSlug}/detail/${encodeURIComponent(numbered)}`;
        if (!claimedSlugs.has(numbered.toLowerCase()) && !claimedUrls.has(urlCandidate)) {
          resolved = numbered;
          chosenUrl = urlCandidate;
          break;
        }
      }
      if (!resolved) {
        const suffix =
          row.dramaId.toLowerCase().replace(/[^a-z0-9]/g, '').slice(-6) || String(idx + 2);
        resolved = `${baseCandidate.slice(0, 70)}-${suffix}`;
        chosenUrl = `${origin}/${provSlug}/detail/${encodeURIComponent(resolved)}`;
      }
      chosenSlug = resolved;
    }

    claimedSlugs.add(chosenSlug.toLowerCase());
    claimedUrls.add(chosenUrl);
    assignedSlugs.set(idx, chosenSlug);
  }

  const updates: PlannedDramaUpdate[] = [];
  let afterDirtyRemaining = 0;
  let seoSummariesAddedOrUpdated = 0;
  let needsManualReviewCount = 0;
  let proxyCoversUnwrapped = 0;
  let slugsDisambiguated = 0;
  const afterCanonicalUrls = new Set<string>();
  let afterDupCanonical = 0;

  for (let idx = 0; idx < rows.length; idx++) {
    const row = rows[idx];
    const rawDesc = (row.description || '').trim();
    const rawDirty = rawDesc ? detectDirtyText(rawDesc).dirty : false;
    if (rawDirty) rawDirtyDescriptions += 1;

    const synClass = classifySynopsis(rawDesc);
    const cleanedDesc = synClass.cleaned;
    const afterDirty = cleanedDesc ? detectDirtyText(cleanedDesc).dirty : false;
    if (afterDirty) {
      dirtyAfterSanitize += 1;
      afterDirtyRemaining += 1;
    }
    if (!cleanedDesc) {
      emptyCleanedDescriptions += 1;
    } else if (cleanedDesc.length < 60) {
      shortCleanedDescriptions += 1;
    }

    const cleanTitle = cleanSynopsis(row.title) || row.title.trim();
    const provSlug = getProviderRouteSlug(row.provider);
    const currentSlug = resolveCanonicalDramaSlug({
      title: cleanTitle,
      slug: row.slug,
      bookId: row.dramaId,
      provider: row.provider,
    });
    const currentCanonicalUrl = `${origin}/${provSlug}/detail/${encodeURIComponent(currentSlug)}`;
    const targetSlug = assignedSlugs.get(idx) || currentSlug;
    const targetCanonicalUrl = `${origin}/${provSlug}/detail/${encodeURIComponent(targetSlug)}`;

    if (afterCanonicalUrls.has(targetCanonicalUrl)) {
      afterDupCanonical += 1;
    }
    afterCanonicalUrls.add(targetCanonicalUrl);

    const posterBeforeCat = classifyPosterUrl(row.cover || '');
    if (posterBeforeCat !== 'valid' && posterBeforeCat !== 'duplicate_poster') {
      proxyOrInvalidPosters += 1;
    }

    let nextCover = (row.cover || '').trim();
    let posterAfterCat = posterBeforeCat;
    if (posterBeforeCat === 'api_proxy') {
      const unwrapped = resolveGooglebotImageLoc(nextCover);
      if (unwrapped && classifyPosterUrl(unwrapped) === 'valid') {
        nextCover = unwrapped;
        posterAfterCat = 'valid';
      }
    }

    const fallbackCheck = resolveFactualSynopsisFallback({
      title: cleanTitle,
      rawDescription: rawDesc,
      providerName: row.provider,
      tags: row.genres,
      episodeCount: row.chapterCount,
      lang: 'id',
    });

    const existingJson =
      row.dramaJson && typeof row.dramaJson === 'object' ? { ...row.dramaJson } : {};
    const existingSeoSummary =
      typeof existingJson.seoSummaryId === 'string' ? existingJson.seoSummaryId.trim() : '';
    const needsIdSummary =
      synClass.category !== 'validSynopsis' ||
      isPredominantlyEnglishDramaMetadata({
        title: cleanTitle,
        description: cleanedDesc,
        tags: row.genres,
      }) ||
      !existingSeoSummary;

    let nextSeoSummary = existingSeoSummary;
    if (needsIdSummary && cleanTitle) {
      const summaryObj = generateSeoSummaryId({
        title: cleanTitle,
        slug: targetSlug,
        providerName: row.provider,
        description: cleanedDesc,
        genres: row.genres,
        episodeCount: Math.max(1, row.chapterCount || 1),
        isMovie: false,
      });
      nextSeoSummary = summaryObj.paragraphs.join('\n\n').trim();
    }
    const seoSummaryIdWordCount = nextSeoSummary
      ? nextSeoSummary.split(/\s+/).filter(Boolean).length
      : 0;
    const needsManualReview = fallbackCheck.needsManualReview && synClass.needsManualReview;
    if (needsManualReview) needsManualReviewCount += 1;

    const dupInfo = dupLookup.get(`${row.provider}:${row.dramaId}`);

    const changedFields: string[] = [];
    const slugChanged = targetSlug !== (row.slug || '').trim().toLowerCase();
    const descChanged =
      cleanedDesc !== rawDesc && (rawDirty || cleanedDesc.length > 0 || rawDesc.length > 0);
    const coverChanged = nextCover !== (row.cover || '').trim();
    const summaryChanged = Boolean(nextSeoSummary && nextSeoSummary !== existingSeoSummary);

    if (slugChanged) changedFields.push('slug');
    if (descChanged) changedFields.push('description');
    if (coverChanged) changedFields.push('cover');
    if (summaryChanged) changedFields.push('seoSummaryId');
    if (existingJson.posterStatus !== posterAfterCat) {
      changedFields.push('posterStatus');
    }
    if (dupInfo && existingJson.duplicateGroupId !== dupInfo.duplicateGroupId) {
      changedFields.push('duplicateGroupId');
    }

    if (changedFields.length > 0 && updates.length < limit) {
      if (slugChanged) slugsDisambiguated += 1;
      if (coverChanged) proxyCoversUnwrapped += 1;
      if (summaryChanged) seoSummariesAddedOrUpdated += 1;
      const nextJson: Record<string, unknown> = {
        ...existingJson,
        slug: targetSlug,
        description: cleanedDesc,
        cover: nextCover,
        posterStatus: posterAfterCat,
        synopsisNeedsReview: needsManualReview,
      };
      if (
        rawDesc &&
        cleanedDesc !== rawDesc &&
        typeof existingJson.rawDescriptionBackup !== 'string'
      ) {
        nextJson.rawDescriptionBackup = rawDesc;
      }
      if (nextSeoSummary) {
        nextJson.seoSummaryId = nextSeoSummary;
      }
      if (dupInfo) {
        nextJson.duplicateGroupId = dupInfo.duplicateGroupId;
        if (dupInfo.isAlias && dupInfo.primaryCanonicalUrl !== targetCanonicalUrl) {
          nextJson.primaryCanonicalUrl = dupInfo.primaryCanonicalUrl;
        }
      }

      updates.push({
        dramaId: row.dramaId,
        provider: row.provider,
        title: cleanTitle || row.title,
        changedFields,
        before: {
          slug: row.slug,
          canonicalUrl: currentCanonicalUrl,
          descriptionLength: rawDesc.length,
          wasDirty: rawDirty,
          cover: row.cover,
          posterCategory: posterBeforeCat,
        },
        after: {
          slug: targetSlug,
          canonicalUrl: targetCanonicalUrl,
          description: cleanedDesc,
          cover: nextCover,
          posterCategory: posterAfterCat,
          seoSummaryIdWordCount,
          needsManualReview,
          ...(dupInfo ? { duplicateGroupId: dupInfo.duplicateGroupId } : {}),
          ...(dupInfo && dupInfo.isAlias && dupInfo.primaryCanonicalUrl !== targetCanonicalUrl
            ? { primaryCanonicalUrl: dupInfo.primaryCanonicalUrl }
            : {}),
        },
        nextDramaJson: nextJson,
      });
    }
  }

  return {
    origin,
    scannedRows: rows.length,
    plannedUpdatesCount: updates.length,
    deletionsPlanned: 0,
    metrics: {
      before: {
        rawDirtyDescriptions,
        dirtyAfterSanitize,
        emptyCleanedDescriptions,
        shortCleanedDescriptions,
        duplicateCanonicalUrls: beforeDupCanonical,
        proxyOrInvalidPosters,
      },
      after: {
        dirtyDescriptionsRemaining: afterDirtyRemaining,
        duplicateCanonicalUrls: afterDupCanonical,
        seoSummariesAddedOrUpdated,
        needsManualReviewCount,
        proxyCoversUnwrapped,
        slugsDisambiguated,
      },
    },
    updates,
  };
}

export async function runCatalogSeoCleanup(
  options: RunCatalogSeoCleanupOptions = {}
): Promise<RunCatalogSeoCleanupResult> {
  loadCleanupEnvironment();
  const apply = Boolean(options.apply);
  const {
    bumpSitemapCatalogVersion,
    getDatabasePool,
    sanitizeDbErrorMessage,
    verifyDatabaseConnection,
  } = await import('../server/db.ts');
  const { resolveSiteOrigin } = await import('../server/googleIndexing.ts');

  const origin = resolveSiteOrigin(options.origin);
  const dbStatus = await verifyDatabaseConnection({ allowSchemaCreation: false });
  if (!dbStatus.enabled) {
    throw new Error(
      `Database verification failed: ${sanitizeDbErrorMessage(dbStatus.reason || 'Database unavailable')}`
    );
  }

  const activePool = getDatabasePool();
  if (!activePool) {
    throw new Error('Database pool is unavailable.');
  }

  const selectRes = await activePool.query<{
    drama_id: string;
    provider: string;
    slug: string;
    title: string;
    description: string | null;
    cover: string | null;
    chapter_count: number | null;
    genres: string[] | null;
    popularity_score: number | null;
    drama_json: Record<string, unknown> | null;
  }>(
    `SELECT drama_id, provider, slug, title, description, cover, chapter_count, genres, popularity_score, drama_json
     FROM drama_catalog
     WHERE UPPER(provider) NOT IN ('LK21', 'LOOKSERIES')
       AND COALESCE(TRIM(title), '') <> ''
     ORDER BY popularity_score DESC, updated_at DESC`
  );

  const rows: DramaCleanupInputRow[] = (selectRes.rows || []).map((r) => ({
    dramaId: String(r.drama_id || ''),
    provider: String(r.provider || 'DramaBoxV2'),
    slug: String(r.slug || ''),
    title: String(r.title || ''),
    description: String(r.description || ''),
    cover: String(r.cover || ''),
    chapterCount: Number(r.chapter_count) || 0,
    genres: Array.isArray(r.genres) ? r.genres : [],
    popularityScore: Number(r.popularity_score) || 0,
    dramaJson:
      r.drama_json && typeof r.drama_json === 'object' ? r.drama_json : {},
  }));

  const plan = planCatalogSeoCleanup(rows, { origin, limit: options.limit });
  let appliedUpdatesCount = 0;

  if (apply && plan.updates.length > 0) {
    const hasConnect = typeof (activePool as { connect?: unknown }).connect === 'function';
    const client = hasConnect
      ? await (activePool as unknown as {
          connect: () => Promise<{
            query: (sql: string, params?: unknown[]) => Promise<unknown>;
            release: () => void;
          }>;
        }).connect()
      : null;

    const runQuery = client
      ? client.query.bind(client)
      : activePool.query.bind(activePool);

    try {
      if (client) await runQuery('BEGIN');
      for (const u of plan.updates) {
        await runQuery(
          `UPDATE drama_catalog
           SET slug = $3,
               description = $4,
               cover = $5,
               drama_json = $6::jsonb,
               updated_at = NOW()
           WHERE drama_id = $1 AND provider = $2`,
          [
            u.dramaId,
            u.provider,
            u.after.slug.slice(0, 110),
            u.after.description.slice(0, 1200),
            u.after.cover.slice(0, 1000),
            JSON.stringify(u.nextDramaJson),
          ]
        );
        appliedUpdatesCount += 1;
      }
      if (client) await runQuery('COMMIT');
      if (appliedUpdatesCount > 0) {
        bumpSitemapCatalogVersion();
      }
    } catch (err) {
      if (client) {
        await runQuery('ROLLBACK').catch(() => {});
      }
      throw new Error(`Cleanup apply aborted: ${sanitizeDbErrorMessage(err)}`);
    } finally {
      if (client && typeof client.release === 'function') {
        client.release();
      }
    }
  }

  return {
    ...plan,
    mode: apply ? 'apply' : 'dry-run',
    appliedUpdatesCount,
    databaseEnabled: dbStatus.enabled,
    connectionVerified: dbStatus.connectionVerified,
    schemaVerified: dbStatus.schemaVerified,
  };
}

function parseCliLimit(args: string[]): number | undefined {
  const idx = args.indexOf('--limit');
  if (idx !== -1 && args[idx + 1]) {
    const parsed = Number(args[idx + 1]);
    if (Number.isFinite(parsed) && parsed > 0) return Math.floor(parsed);
  }
  const eqArg = args.find((a) => a.startsWith('--limit='));
  if (eqArg) {
    const parsed = Number(eqArg.split('=')[1]);
    if (Number.isFinite(parsed) && parsed > 0) return Math.floor(parsed);
  }
  return undefined;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const asJson = args.includes('--json');
  const limit = parseCliLimit(args);

  loadCleanupEnvironment();
  const [{ getDatabasePool, sanitizeDbErrorMessage }] = await Promise.all([
    import('../server/db.ts'),
  ]);

  try {
    const result = await runCatalogSeoCleanup({ apply, limit });
    if (asJson) {
      console.log(
        JSON.stringify(
          {
            ...result,
            updates: result.updates.slice(0, 10),
          },
          null,
          2
        )
      );
    } else {
      console.log(`=== KanoDrama Safe Catalog SEO Cleanup (${result.mode.toUpperCase()}) ===`);
      console.log(`Origin             : ${result.origin}`);
      console.log(`Database verified  : ${result.databaseEnabled} (conn=${result.connectionVerified}, schema=${result.schemaVerified})`);
      console.log(`Scanned rows       : ${result.scannedRows}`);
      console.log(`Planned updates    : ${result.plannedUpdatesCount}`);
      console.log(`Applied updates    : ${result.appliedUpdatesCount}`);
      console.log(`Deletions planned  : ${result.deletionsPlanned} (non-destructive)`);
      console.log(`Before metrics     : ${JSON.stringify(result.metrics.before)}`);
      console.log(`After metrics      : ${JSON.stringify(result.metrics.after)}`);
      if (result.updates.length > 0) {
        console.log('Sample changes (max 10):');
        for (const u of result.updates.slice(0, 10)) {
          console.log(
            ` - [${u.provider}:${u.dramaId}] fields=[${u.changedFields.join(',')}] slug: ${u.before.slug} -> ${u.after.slug}`
          );
        }
      }
    }
  } catch (err) {
    console.error(`[seo-cleanup-catalog] FAILED: ${sanitizeDbErrorMessage(err)}`);
    process.exitCode = 1;
  } finally {
    const activePool = getDatabasePool();
    if (activePool && typeof activePool.end === 'function') {
      await activePool.end().catch(() => {});
    }
  }
}

const isEntrypoint =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  main()
    .then(() => process.exit(process.exitCode || 0))
    .catch((err) => {
      console.error(
        '[seo-cleanup-catalog] Unexpected error:',
        err instanceof Error ? err.message : String(err)
      );
      process.exit(1);
    });
}
