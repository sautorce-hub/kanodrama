import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

process.env.KD_DISABLE_AUTO_LISTEN = '1';
process.env.SITE_URL = 'https://kano-drama.live';
delete process.env.DATABASE_URL;

import {
  cleanImageCaption,
  cleanSynopsis,
  classifyDuplicateTitles,
  classifyPosterUrl,
  classifySynopsis,
  detectContactInstruction,
  detectDirtyText,
  detectDuplicateOrWeakMetadata,
  detectExplicitIrrelevantText,
  detectExternalPromotion,
  detectLegacyBrand,
  detectTechnicalWrapperText,
  generateSeoSummaryId,
  generateUniqueMetaDescription,
  generateUniqueTitle,
  buildDescriptivePosterAlt,
  resolveCanonicalDramaSlug,
  resolveFactualSynopsisFallback,
} from '../src/utils/seo.ts';
import { resolveGooglebotImageLoc, buildSitemapSnapshotFromCatalog } from '../server/sitemapService.ts';
import { _setDbPoolForTest, resolveDramaBySlugFromDb } from '../server/db.ts';
import { runCatalogSeoAudit } from '../server/seoAudit.ts';
import {
  applySlugPlan,
  buildBaseSlug,
  buildDisambiguatedSlug,
  buildSlugRedirectMap,
  planCatalogSeoCleanup,
  planUniqueSlugs,
  runCatalogSeoCleanup,
  validateSlugPlan,
} from '../scripts/seo-cleanup-catalog.ts';

test('C1. Unified 6 dirty-text detectors and sanitization clean real junk while preserving Indonesian "api"', () => {
  assert.equal(detectExternalPromotion('Join Telegram https://t.me/dracin_free sekarang'), true);
  assert.equal(detectTechnicalWrapperText('Wrapper note: synced from api.molatv.id response code 200'), true);
  assert.equal(detectExplicitIrrelevantText('Koleksi bokepindo xxx nsfw gratis'), true);
  assert.equal(detectLegacyBrand('Streaming hanya di HouseDrama house-drama.com dan kano-drama.xyz'), true);
  assert.equal(detectContactInstruction('Hubungi WhatsApp wa.me/628123456789 @admin_drama klik link'), true);

  // Indonesian word "api" (fire) must NOT trigger technical_wrapper false positive
  const cleanIndonesianPlot =
    'Di tengah kobaran api gudang tua, Raka berjuang menyelamatkan adiknya dari jebakan pewaris perusahaan.';
  assert.equal(detectDirtyText(cleanIndonesianPlot).dirty, false);
  assert.equal(cleanSynopsis(cleanIndonesianPlot), cleanIndonesianPlot);

  // Dirty compound descriptions must become spotless after cleanSynopsis()
  const samples = [
    'Seorang pengacara miskin bangkit melawan pengkhianatan keluarga elit. | Join Telegram https://t.me/dramafree @admin_dramabox — Wrapper note: synced from api.molatv.id',
    'Di tengah badai salju, Putri Lin menyembuhkan sang jenderal. Rating: 4.9/5 ★ [Auto-translated] HouseDrama house-drama.com',
    'Kisah pewaris kopi malam yang menyembunyikan identitasnya. Klik link bio WA wa.me/628111222333 kano-drama.xyz',
  ];
  for (const raw of samples) {
    assert.equal(detectDirtyText(raw).dirty, true, `Expected raw dirty detection for: ${raw}`);
    const cleaned = cleanSynopsis(raw);
    assert.ok(cleaned.length > 25, `Expected plot sentence preserved for: ${raw}`);
    assert.equal(
      detectDirtyText(cleaned).dirty,
      false,
      `Expected clean output after sanitize for "${raw}", got "${cleaned}"`
    );
  }
});

test('C2. 5-class synopsis classification, factual fallback without fabrication, and 120-200 word seoSummaryId', () => {
  assert.equal(
    classifySynopsis('Pengusaha muda menyelamatkan toko roti keluarganya dari akuisisi licik pesaing lama.').category,
    'validSynopsis'
  );
  assert.equal(classifySynopsis('Kisah cinta rahasia pewaris muda.').category, 'shortSynopsis');
  assert.equal(classifySynopsis('').category, 'emptySynopsis');
  assert.equal(classifySynopsis('TBA').category, 'emptySynopsis');
  assert.equal(
    classifySynopsis('Join Telegram https://t.me/spam @bot Wrapper note: synced from molatv').category,
    'dirtySynopsis'
  );
  assert.equal(
    classifySynopsis('Watch free Secret Boss in vertical HD theater mode on KanoDrama.').category,
    'unusableSynopsis'
  );

  // Factual fallback only uses real metadata and sets needsManualReview when metadata is sparse
  const richFallback = resolveFactualSynopsisFallback({
    title: 'Pewaris Gudang Kopi',
    rawDescription: '',
    providerName: 'DramaBoxV2',
    tags: ['Romance', 'CEO'],
    episodeCount: 64,
    year: '2026',
    lang: 'id',
  });
  assert.equal(richFallback.needsManualReview, false);
  assert.match(richFallback.synopsis, /Pewaris Gudang Kopi/);
  assert.match(richFallback.synopsis, /64 episode/);
  assert.doesNotMatch(richFallback.synopsis, /★|4\.\d\/5|sub\s*indo/i);

  const sparseFallback = resolveFactualSynopsisFallback({
    title: 'Judul Misterius',
    rawDescription: '',
    lang: 'id',
  });
  assert.equal(sparseFallback.needsManualReview, true);

  // Test all 4 deterministic template variants for seoSummaryId word counts (120..200)
  for (let i = 0; i < 16; i++) {
    const summary = generateSeoSummaryId({
      title: `Secret Heir Contract Variant ${i}`,
      slug: `secret-heir-contract-variant-${i}`,
      providerName: i % 2 === 0 ? 'DramaBoxV2' : 'MeloLoV2',
      description: 'An undercover billionaire barista protects her family cafe from a hostile takeover.',
      genres: ['Romance', 'CEO', 'Revenge'],
      episodeCount: 55 + i,
      status: i % 2 === 0 ? 'Completed' : 'Ongoing',
      area: 'China',
      year: '2026',
    });
    const summaryText = summary.paragraphs.join(' ');
    const wc = summaryText.split(/\s+/).filter(Boolean).length;
    assert.ok(wc >= 120 && wc <= 200, `Variant ${i} word count ${wc} outside 120-200`);
    assert.doesNotMatch(summaryText, /wajib ditonton.*sub indo pasti|rating 4\.\d/i);
  }
});

test('C3. 6-class duplicate title classification and canonical slug collision widening 2..999', () => {
  const records = [
    { dramaId: '1', provider: 'DramaBoxV2', title: 'Secret Boss Vow', slug: 'secret-boss-vow', chapterCount: 70, description: 'Long detailed plot about an undercover CEO saving a family bakery in Jakarta.', cover: 'https://cdn.kano-drama.live/1.jpg', popularityScore: 900 },
    { dramaId: '1', provider: 'DramaBoxV2', title: 'Secret Boss Vow', slug: 'secret-boss-vow', chapterCount: 70, description: 'Short dup.', cover: '', popularityScore: 100 },
    { dramaId: '2', provider: 'NetShort', title: 'Hidden Bride', slug: 'hidden-bride', chapterCount: 60, description: 'Full romantic contract drama between two rival fashion heirs in modern Taipei.', cover: 'https://cdn.kano-drama.live/2.jpg', popularityScore: 800 },
    { dramaId: '3', provider: 'ReelShortV2', title: 'Hidden Bride', slug: 'hidden-bride', chapterCount: 60, description: 'Full romantic contract drama between two rival fashion heirs in modern Taipei.', cover: 'https://cdn.kano-drama.live/3.jpg', popularityScore: 500 },
    { dramaId: '4', provider: 'DramaBoxV2', title: 'Winter Pact', slug: 'winter-pact', chapterCount: 50, description: 'Winter Pact follows an architect rebuilding a coastal town after betrayal.', cover: 'https://cdn.kano-drama.live/4.jpg', popularityScore: 600 },
    { dramaId: '5', provider: 'DramaBoxV2', title: 'Winter Pact', slug: 'winter-pact-2', chapterCount: 50, description: 'Winter Pact follows an architect rebuilding a coastal town after betrayal.', cover: 'https://cdn.kano-drama.live/5.jpg', popularityScore: 200 },
    { dramaId: '6', provider: 'MeloLoV2', title: 'Golden Cup', slug: 'golden-cup', chapterCount: 40, description: 'A barista wins the national roasting championship.', cover: 'https://cdn.kano-drama.live/6.jpg', popularityScore: 400 },
    { dramaId: '7', provider: 'MeloLoV2', title: 'Golden Cup', slug: 'golden-cup-2', chapterCount: 82, description: 'A martial arts orphan discovers an ancient relic inside a bronze cup.', cover: 'https://cdn.kano-drama.live/7.jpg', popularityScore: 300 },
    { dramaId: '8', provider: 'DramaBoxV2', title: 'Midnight Promise (Sub Indo)', slug: 'midnight-promise-sub-indo', chapterCount: 45, description: 'Midnight Promise version.', cover: 'https://cdn.kano-drama.live/8.jpg' },
    { dramaId: '9', provider: 'DramaBoxV2', title: 'Midnight Promise', slug: 'midnight-promise', chapterCount: 45, description: 'Midnight Promise original.', cover: 'https://cdn.kano-drama.live/9.jpg' },
    { dramaId: '10', provider: 'NetShort', title: 'Empress of the Northern Jade Palace', slug: 'empress-northern-jade-palace', chapterCount: 65, description: 'Historical drama.', cover: 'https://cdn.kano-drama.live/10.jpg' },
    { dramaId: '11', provider: 'NetShort', title: 'Empress of Northern Jade Palace Returns', slug: 'empress-northern-jade-palace-returns', chapterCount: 66, description: 'Similar title historical drama.', cover: 'https://cdn.kano-drama.live/11.jpg' },
  ];

  const report = classifyDuplicateTitles(records, 'https://kano-drama.live');
  assert.ok(report.totalGroups >= 6);
  assert.ok(report.byCategory.identical_duplicate >= 1);
  assert.ok(report.byCategory.same_drama_diff_provider >= 1);
  assert.ok(report.byCategory.same_drama_diff_slug >= 1);
  assert.ok(report.byCategory.distinct_same_title >= 1);
  assert.ok(report.byCategory.title_variant >= 1);
  assert.ok(report.byCategory.similar_title >= 1);
  for (const grp of report.groups) {
    assert.ok(grp.duplicateGroupId.startsWith('dup-grp-'));
    assert.ok(grp.keptUrl.startsWith('https://kano-drama.live/'));
    assert.equal(grp.selectionReason, 'highest_metadata_poster_episode_popularity_score');
  }

  // Collision suffix range supports -2 through -999 without hashing
  assert.equal(
    resolveCanonicalDramaSlug({
      title: 'Midnight Vow',
      slug: 'midnight-vow-145',
      bookId: 'b145',
      provider: 'DramaBoxV2',
    }),
    'midnight-vow-145'
  );
  assert.equal(
    resolveCanonicalDramaSlug({
      title: 'Midnight Vow',
      slug: 'midnight-vow-999',
      bookId: 'b999',
      provider: 'DramaBoxV2',
    }),
    'midnight-vow-999'
  );
});

test('C4. All 10 poster URL categories, sitemap omission, clean captions, and disambiguated metadata', () => {
  const nowSec = 1796350000;
  assert.equal(classifyPosterUrl('https://cdn.public-drama.live/posters/a.jpg', { nowEpochSec: nowSec }), 'valid');
  assert.equal(classifyPosterUrl('', { nowEpochSec: nowSec }), 'missing');
  assert.equal(classifyPosterUrl('/og-image.jpg', { nowEpochSec: nowSec }), 'missing');
  assert.equal(classifyPosterUrl('not a valid url :::', { nowEpochSec: nowSec }), 'malformed');
  assert.equal(classifyPosterUrl('https://cdn.example.com/a.jpg?token=abc', { nowEpochSec: nowSec }), 'tokenized');
  assert.equal(classifyPosterUrl('/api/proxy?url=https%3A%2F%2Fcdn.example.com%2Fa.jpg', { nowEpochSec: nowSec }), 'api_proxy');
  assert.equal(classifyPosterUrl('https://cdn.example.com/embed/poster', { nowEpochSec: nowSec }), 'embed');
  assert.equal(classifyPosterUrl('https://cdn.example.com/a.jpg?x-expires=1700000000', { nowEpochSec: nowSec }), 'expired');
  assert.equal(classifyPosterUrl('https://house-drama.web.id/cover.jpg', { nowEpochSec: nowSec }), 'blocked');
  assert.equal(classifyPosterUrl('https://cdn.example.com/404.jpg', { nowEpochSec: nowSec }), 'inaccessible');
  assert.equal(classifyPosterUrl('https://cdn.example.com/shared.jpg', { duplicateCount: 3, nowEpochSec: nowSec }), 'duplicate_poster');

  // resolveGooglebotImageLoc unwraps clean proxy CDN URLs and rejects expired/tokenized/blocked
  assert.equal(
    resolveGooglebotImageLoc('/api/proxy?url=https%3A%2F%2Fcdn.public-drama.live%2Fp.jpg'),
    'https://cdn.public-drama.live/p.jpg'
  );
  assert.equal(resolveGooglebotImageLoc('https://cdn.example.com/p.jpg?x-expires=1600000000'), null);
  assert.equal(resolveGooglebotImageLoc('https://cdn.example.com/p.jpg?token=secret'), null);
  assert.equal(resolveGooglebotImageLoc('https://house-drama.web.id/p.jpg'), null);

  // Caption & alt enrichment
  const altWithGenres = buildDescriptivePosterAlt('Kopi Malam', {
    providerName: 'DramaBoxV2',
    genres: ['Romance', 'CEO'],
  });
  assert.ok(altWithGenres.includes('Romance, CEO'));
  const capFallback = cleanImageCaption('', 'Kopi Malam', 'DramaBoxV2', false);
  assert.equal(capFallback, 'Poster drama pendek Kopi Malam (DramaBox V2) di KanoDrama');

  // Unique title/description disambiguators & weak metadata detector
  const t1 = generateUniqueTitle(
    { title: 'Secret Pact', provider: 'DramaBoxV2', chapterCount: 40 },
    'id'
  );
  const t2 = generateUniqueTitle(
    {
      title: 'Secret Pact',
      provider: 'DramaBoxV2',
      chapterCount: 40,
      disambiguator: 'Eps 40 • DramaBox V2 #2',
    },
    'id'
  );
  assert.notEqual(t1, t2);
  const d1 = generateUniqueMetaDescription(
    {
      title: 'Secret Pact',
      provider: 'DramaBoxV2',
      description: '',
      chapterCount: 40,
      disambiguator: 'DramaBox V2',
    },
    'id'
  );
  assert.ok(d1.includes('DramaBox V2'));
  const metaAudit = detectDuplicateOrWeakMetadata([
    { url: 'https://kano-drama.live/a', title: 'Short', description: 'Too short' },
    { url: 'https://kano-drama.live/b', title: 'Duplicate SEO Title Long Enough', description: 'Identical SEO description that is over fifty characters long.' },
    { url: 'https://kano-drama.live/c', title: 'Duplicate SEO Title Long Enough', description: 'Identical SEO description that is over fifty characters long.' },
  ]);
  assert.deepEqual(metaAudit.weakTitles, ['https://kano-drama.live/a']);
  assert.deepEqual(metaAudit.weakDescriptions, ['https://kano-drama.live/a']);
  assert.equal(metaAudit.duplicateTitles.length, 1);
  assert.equal(metaAudit.duplicateDescriptions.length, 1);
});

test('C5. Frontend components enforce explicit poster width/height & single Home <h1>', () => {
  const dramaCardSrc = fs.readFileSync(path.resolve('src/components/DramaCard.tsx'), 'utf8');
  const heroSrc = fs.readFileSync(path.resolve('src/components/HeroSpotlight.tsx'), 'utf8');
  const detailSrc = fs.readFileSync(path.resolve('src/components/DramaDetailPage.tsx'), 'utf8');

  assert.match(dramaCardSrc, /width=\{360\}/);
  assert.match(dramaCardSrc, /height=\{540\}/);
  assert.match(detailSrc, /width=\{360\}/);
  assert.match(detailSrc, /height=\{540\}/);
  assert.match(heroSrc, /width=\{360\}/);
  assert.match(heroSrc, /height=\{540\}/);
  assert.match(heroSrc, /idx === 0 \? \(/);
  assert.match(heroSrc, /<h1\b/);
  assert.match(heroSrc, /<h2\b/);
});

test('C6. Safe cleanup CLI (--dry-run vs --apply) fixes dirty descriptions, canonical duplicates, proxy covers, and improves mock DB SEO audit', async (t) => {
  const tableRows = [
    {
      drama_id: 'c101',
      provider: 'DramaBoxV2',
      slug: 'janji-kopi-malam',
      title: 'Janji Kopi Malam',
      description: 'Seorang barista berbakat berjuang menyelamatkan kedai kopinya dari pengambilalihan konglomerat. | Join Telegram https://t.me/spamchannel @promo_bot Wrapper note: synced from api.molatv.id',
      cover: '/api/proxy?url=https%3A%2F%2Fcdn.public-drama.live%2Fc101.jpg',
      chapter_count: 64,
      genres: ['Romance', 'CEO'],
      popularity_score: 500,
      drama_json: { bookId: 'c101', title: 'Janji Kopi Malam' },
      updated_at: new Date('2026-12-03T08:00:00Z'),
    },
    {
      drama_id: 'c102',
      provider: 'DramaBoxV2',
      slug: 'janji-kopi-malam',
      title: 'Janji Kopi Malam',
      description: 'TBA',
      cover: 'https://cdn.public-drama.live/c102.jpg',
      chapter_count: 42,
      genres: ['Drama'],
      popularity_score: 200,
      drama_json: { bookId: 'c102', title: 'Janji Kopi Malam' },
      updated_at: new Date('2026-12-03T07:00:00Z'),
    },
  ];

  let updateQueries = 0;
  let deleteQueries = 0;

  const mockPool = {
    query: async (sql: string, params: unknown[] = []) => {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      if (/^SELECT\s+1/i.test(normalized)) {
        return { rows: [{ ok: 1 }], rowCount: 1 };
      }
      if (/DELETE\s+FROM/i.test(normalized)) {
        deleteQueries += 1;
        return { rows: [], rowCount: 0 };
      }
      if (/UPDATE\s+drama_catalog/i.test(normalized)) {
        updateQueries += 1;
        const [dramaId, provider, nextSlug, nextDesc, nextCover, nextJsonStr] = params as [
          string,
          string,
          string,
          string | undefined,
          string | undefined,
          string | undefined,
        ];
        const row = tableRows.find((r) => r.drama_id === dramaId && r.provider === provider);
        if (row) {
          row.slug = nextSlug;
          if (typeof nextDesc === 'string') row.description = nextDesc;
          if (typeof nextCover === 'string') row.cover = nextCover;
          if (typeof nextJsonStr === 'string') row.drama_json = JSON.parse(nextJsonStr);
        }
        return { rows: [], rowCount: 1 };
      }
      if (normalized.includes('FROM drama_catalog')) {
        if (normalized.includes('LIMIT 0')) return { rows: [], rowCount: 0 };
        return { rows: tableRows.map((r) => ({ ...r })), rowCount: tableRows.length };
      }
      if (normalized.includes('FROM movies')) {
        if (normalized.includes('LIMIT 0')) return { rows: [], rowCount: 0 };
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  _setDbPoolForTest(mockPool as never);
  t.after(() => _setDbPoolForTest(null));

  // Before cleanup audit shows dirty + canonical duplicate + proxy poster
  const auditBefore = await runCatalogSeoAudit('https://kano-drama.live', {
    source: 'database',
    allowCacheFallback: false,
  });
  assert.equal(auditBefore.quality.rawDirtyDescriptionsDetected, 1);
  assert.equal(auditBefore.quality.duplicateCanonicalUrlCount, 1);
  assert.equal(auditBefore.posterClassification.api_proxy, 1);
  assert.ok(auditBefore.unresolvedIssues.length >= 2);
  assert.ok(auditBefore.priorityRecommendations.length >= 2);

  // 1. Default dry-run performs ZERO writes or deletions
  const dryRes = await runCatalogSeoCleanup({ apply: false });
  assert.equal(dryRes.mode, 'dry-run');
  assert.equal(dryRes.appliedUpdatesCount, 0);
  assert.equal(dryRes.deletionsPlanned, 0);
  assert.equal(updateQueries, 0);
  assert.equal(deleteQueries, 0);
  assert.equal(dryRes.metrics.after.duplicateCanonicalUrls, 0);
  assert.equal(dryRes.metrics.after.proxyCoversUnwrapped, 1);
  assert.equal(dryRes.metrics.after.slugsDisambiguated, 1);

  // 2. Explicit apply updates safely via parameterized UPDATEs (0 deletes)
  const applyRes = await runCatalogSeoCleanup({ apply: true });
  assert.equal(applyRes.mode, 'apply');
  assert.equal(applyRes.appliedUpdatesCount, 2);
  assert.ok(updateQueries >= 2);
  assert.equal(deleteQueries, 0);

  // Verify raw backup preserved and slug disambiguated deterministically without losing rows
  assert.equal(tableRows[0].cover, 'https://cdn.public-drama.live/c101.jpg');
  assert.ok(typeof (tableRows[0].drama_json as Record<string, unknown>).rawDescriptionBackup === 'string');
  assert.doesNotMatch(tableRows[0].description, /t\.me|molatv|Wrapper/i);
  assert.equal(tableRows[1].slug, 'janji-kopi-malam-dramaboxv2-c102');
  const sumText = String((tableRows[1].drama_json as Record<string, unknown>).seoSummaryId || '');
  const sumWords = sumText.split(/\s+/).filter(Boolean).length;
  assert.ok(sumWords >= 120 && sumWords <= 200, `Expected 120-200 words for seoSummaryId, got ${sumWords}`);

  // After cleanup audit confirms 0 dirty descriptions and 0 duplicate canonical URLs
  const auditAfter = await runCatalogSeoAudit('https://kano-drama.live', {
    source: 'database',
    allowCacheFallback: false,
  });
  assert.equal(auditAfter.quality.rawDirtyDescriptionsDetected, 0);
  assert.equal(auditAfter.quality.dirtyAfterSanitizeCount, 0);
  assert.equal(auditAfter.quality.duplicateCanonicalUrlCount, 0);
  assert.equal(auditAfter.posterClassification.valid, 2);
});

test('C7. Sitemap snapshot and audit CLI fail closed on missing DB without leaking secrets', () => {
  const snap = buildSitemapSnapshotFromCatalog({
    siteOrigin: 'https://kano-drama.live',
    dramas: [
      {
        dramaId: 's1',
        provider: 'DramaBoxV2',
        title: 'Clean Drama',
        slug: 'clean-drama',
        cover: 'https://cdn.public-drama.live/s1.jpg',
        description: 'A sincere drama story.',
        chapterCount: 20,
      },
      {
        dramaId: 's2',
        provider: 'DramaBoxV2',
        title: 'Expired Image Drama',
        slug: 'expired-image-drama',
        cover: 'https://cdn.example.com/s2.jpg?x-expires=1600000000',
        description: 'A sincere second drama story.',
        chapterCount: 20,
      },
    ],
    storeInCache: false,
  });
  assert.equal(snap.detailLocs.length, 2);
  assert.equal(snap.validation.invalidImagesOmitted, 1);
  assert.equal(snap.validation.valid, true);

  // CLI audit script fails cleanly with exit code 1 when DATABASE_URL is absent
  const cliAudit = spawnSync(
    process.execPath,
    ['--import', 'tsx', 'scripts/seo-audit-report.ts'],
    {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: '' },
      encoding: 'utf8',
    }
  );
  assert.equal(cliAudit.status, 1);
  assert.doesNotMatch(`${cliAudit.stdout}\n${cliAudit.stderr}`, /postgresql:\/\/|postgres:\/\//i);
});

test('C8. Two-phase transactional slug cleanup handles swaps, cross-provider identical titles, excluded-row reservations, redirects, and idempotency', async (t) => {
  type MockRow = {
    drama_id: string;
    provider: string;
    slug: string;
    title: string;
    description: string;
    cover: string;
    chapter_count: number;
    genres: string[];
    popularity_score: number;
    drama_json: Record<string, unknown>;
    updated_at: Date;
  };

  let tableRows: MockRow[] = [
    // Excluded blank-title & LK21 rows holding slugs globally in drama_catalog_slug_key
    {
      drama_id: 'lk1',
      provider: 'LK21',
      slug: 'takdir-senja',
      title: 'Takdir Senja',
      description: 'Film aksi LK21.',
      cover: 'https://cdn.public-drama.live/lk1.jpg',
      chapter_count: 1,
      genres: ['Action'],
      popularity_score: 50,
      drama_json: { title: 'Takdir Senja' },
      updated_at: new Date('2026-12-03T01:00:00Z'),
    },
    {
      drama_id: 'blank1',
      provider: 'DramaBoxV2',
      slug: 'misteri-kota',
      title: '',
      description: '',
      cover: '',
      chapter_count: 10,
      genres: [],
      popularity_score: 10,
      drama_json: {},
      updated_at: new Date('2026-12-03T01:00:00Z'),
    },
    // Swap pair A & B: A currently holds B's title slug, B currently holds A's title slug
    {
      drama_id: 'swapA',
      provider: 'DramaBoxV2',
      slug: 'swap-beta',
      title: 'Swap Alpha',
      description: 'Cerita pertama tentang perjuangan arsitek muda membangun kembali jembatan desa terpencil.',
      cover: 'https://cdn.public-drama.live/swapa.jpg',
      chapter_count: 50,
      genres: ['Drama'],
      popularity_score: 800,
      drama_json: { bookId: 'swapA', title: 'Swap Alpha', seoSummaryId: 'ringkasan '.repeat(25) },
      updated_at: new Date('2026-12-03T02:00:00Z'),
    },
    {
      drama_id: 'swapB',
      provider: 'DramaBoxV2',
      slug: 'swap-alpha',
      title: 'Swap Beta',
      description: 'Cerita kedua mengenai detektif swasta yang mengungkap rahasia besar perusahaan pelayaran.',
      cover: 'https://cdn.public-drama.live/swapb.jpg',
      chapter_count: 45,
      genres: ['Mystery'],
      popularity_score: 700,
      drama_json: { bookId: 'swapB', title: 'Swap Beta', seoSummaryId: 'ringkasan '.repeat(25) },
      updated_at: new Date('2026-12-03T02:00:00Z'),
    },
    // Excluded-slug collision: title "Takdir Senja" cannot claim 'takdir-senja' because LK21 holds it
    {
      drama_id: 'd-ts1',
      provider: 'DramaBoxV2',
      slug: 'takdir-senja-dram-4429',
      title: 'Takdir Senja',
      description: 'Drama romantis tentang pertemuan kembali dua sahabat masa kecil di stasiun kereta.',
      cover: 'https://cdn.public-drama.live/ts1.jpg',
      chapter_count: 60,
      genres: ['Romance'],
      popularity_score: 650,
      drama_json: { bookId: 'd-ts1', title: 'Takdir Senja', seoSummaryId: 'ringkasan '.repeat(25) },
      updated_at: new Date('2026-12-03T03:00:00Z'),
    },
    // Same title across 3 providers (DramaBoxV2 keeps base, iQIYI and NetShort disambiguated)
    {
      drama_id: '410001',
      provider: 'DramaBoxV2',
      slug: 'janji-rembulan',
      title: 'Janji Rembulan',
      description: 'Kisah pewaris muda yang menyamar menjadi kurir demi menemukan surat wasiat ayahnya.',
      cover: 'https://cdn.public-drama.live/jr1.jpg',
      chapter_count: 72,
      genres: ['Romance', 'Family'],
      popularity_score: 950,
      drama_json: { bookId: '410001', title: 'Janji Rembulan', seoSummaryId: 'ringkasan '.repeat(25) },
      updated_at: new Date('2026-12-03T04:00:00Z'),
    },
    {
      drama_id: '420002',
      provider: 'iQIYI',
      slug: 'janji-rembulan-iqiy-0002',
      title: 'Janji Rembulan',
      description: 'Pendekar istana memburu dalang pengkhianatan klan utara di balik gerbang kota kuno.',
      cover: 'https://cdn.public-drama.live/jr2.jpg',
      chapter_count: 38,
      genres: ['Action', 'Historical'],
      popularity_score: 600,
      drama_json: { externalId: 'iq420002', title: 'Janji Rembulan', seoSummaryId: 'ringkasan '.repeat(25) },
      updated_at: new Date('2026-12-03T04:00:00Z'),
    },
    {
      drama_id: '430003',
      provider: 'NetShort',
      slug: 'janji-rembulan-nets-0003',
      title: 'Janji Rembulan',
      description: 'Seorang koki pastry membuka toko kecil yang menyatukan dua keluarga yang bermusuhan.',
      cover: 'https://cdn.public-drama.live/jr3.jpg',
      chapter_count: 55,
      genres: ['Romance'],
      popularity_score: 500,
      drama_json: { bookId: 'ns430003', title: 'Janji Rembulan', seoSummaryId: 'ringkasan '.repeat(25) },
      updated_at: new Date('2026-12-03T04:00:00Z'),
    },
  ];

  let snapshotBeforeTx: MockRow[] | null = null;
  let txCommits = 0;
  let txRollbacks = 0;

  const assertUniqueConstraint = (rowsToCheck: MockRow[]) => {
    const seenSlugs = new Set<string>();
    for (const r of rowsToCheck) {
      if (seenSlugs.has(r.slug)) {
        throw new Error('duplicate key value violates unique constraint "drama_catalog_slug_key"');
      }
      seenSlugs.add(r.slug);
    }
  };

  const runSql = async (sql: string, params: unknown[] = []) => {
    const normalized = sql.replace(/\s+/g, ' ').trim();
    if (/^BEGIN$/i.test(normalized)) {
      snapshotBeforeTx = tableRows.map((r) => ({
        ...r,
        drama_json: structuredClone(r.drama_json),
      }));
      return { rows: [], rowCount: 0 };
    }
    if (/^COMMIT$/i.test(normalized)) {
      assertUniqueConstraint(tableRows);
      snapshotBeforeTx = null;
      txCommits += 1;
      return { rows: [], rowCount: 0 };
    }
    if (/^ROLLBACK$/i.test(normalized)) {
      if (snapshotBeforeTx) {
        tableRows = snapshotBeforeTx;
        snapshotBeforeTx = null;
      }
      txRollbacks += 1;
      return { rows: [], rowCount: 0 };
    }
    if (/^SELECT\s+1/i.test(normalized)) {
      return { rows: [{ ok: 1 }], rowCount: 1 };
    }
    if (/UPDATE\s+drama_catalog/i.test(normalized)) {
      const [dramaId, provider, nextSlug, nextDesc, nextCover, nextJsonStr] = params as [
        string,
        string,
        string,
        string | undefined,
        string | undefined,
        string | undefined,
      ];
      // Simulate real PostgreSQL immediate UNIQUE check on drama_catalog_slug_key
      const conflictRow = tableRows.find(
        (r) => r.slug === nextSlug && !(r.drama_id === dramaId && r.provider === provider)
      );
      if (conflictRow) {
        throw new Error('duplicate key value violates unique constraint "drama_catalog_slug_key"');
      }
      const target = tableRows.find((r) => r.drama_id === dramaId && r.provider === provider);
      if (target) {
        target.slug = nextSlug;
        if (typeof nextDesc === 'string') target.description = nextDesc;
        if (typeof nextCover === 'string') target.cover = nextCover;
        if (typeof nextJsonStr === 'string') target.drama_json = JSON.parse(nextJsonStr);
      }
      return { rows: [], rowCount: 1 };
    }
    if (normalized.includes("COALESCE(drama_json->'previousSlugs'")) {
      const candidates = (params[0] as string[]) || [];
      const provFilter = typeof params[1] === 'string' ? params[1].toLowerCase() : '';
      const matched = tableRows.filter((r) => {
        if (['LK21', 'LOOKSERIES'].includes(r.provider.toUpperCase()) || !r.title.trim()) return false;
        const prev = Array.isArray(r.drama_json?.previousSlugs)
          ? (r.drama_json.previousSlugs as string[])
          : [];
        return prev.some((p) => candidates.includes(String(p).toLowerCase()));
      });
      matched.sort((a, b) => {
        if (provFilter) {
          const ap = a.provider.toLowerCase() === provFilter ? 0 : 1;
          const bp = b.provider.toLowerCase() === provFilter ? 0 : 1;
          if (ap !== bp) return ap - bp;
        }
        return b.popularity_score - a.popularity_score;
      });
      return { rows: matched.slice(0, 1).map((r) => ({ ...r })), rowCount: Math.min(1, matched.length) };
    }
    if (normalized.includes('WHERE (LOWER(slug) = ANY($1::text[]) OR drama_id = $2)')) {
      const candidates = (params[0] as string[]) || [];
      const rawId = String(params[1] || '');
      const matched = tableRows.filter(
        (r) =>
          !['LK21', 'LOOKSERIES'].includes(r.provider.toUpperCase()) &&
          r.title.trim().length > 0 &&
          (candidates.includes(r.slug.toLowerCase()) || r.drama_id === rawId)
      );
      return { rows: matched.slice(0, 1).map((r) => ({ ...r })), rowCount: Math.min(1, matched.length) };
    }
    if (normalized.includes('FROM drama_catalog')) {
      if (normalized.includes('LIMIT 0')) return { rows: [], rowCount: 0 };
      if (normalized.includes("UPPER(provider) NOT IN ('LK21', 'LOOKSERIES')")) {
        const filtered = tableRows.filter(
          (r) => !['LK21', 'LOOKSERIES'].includes(r.provider.toUpperCase()) && r.title.trim().length > 0
        );
        return { rows: filtered.map((r) => ({ ...r })), rowCount: filtered.length };
      }
      return { rows: tableRows.map((r) => ({ ...r })), rowCount: tableRows.length };
    }
    if (normalized.includes('FROM movies')) {
      return { rows: [], rowCount: 0 };
    }
    return { rows: [], rowCount: 0 };
  };

  const mockPool = {
    query: runSql,
    connect: async () => ({
      query: runSql,
      release: () => {},
    }),
  };

  _setDbPoolForTest(mockPool as never);
  t.after(() => _setDbPoolForTest(null));

  // Verify helper functions produce valid deterministic slugs
  assert.equal(buildBaseSlug({ dramaId: 'x', provider: 'DramaBoxV2', slug: '', title: 'API Secret', chapterCount: 1, dramaJson: {} }), 'api-secret');
  const dis = buildDisambiguatedSlug(
    { dramaId: '420002', provider: 'iQIYI', slug: '', title: 'Janji Rembulan', chapterCount: 38, dramaJson: { externalId: 'iq420002' } },
    new Set(['janji-rembulan'])
  );
  assert.equal(dis, 'janji-rembulan-iqiyi-iq420002');

  // Dry-run validates zero conflicts across swaps + excluded rows + multi-provider duplicates
  const dryRes = await runCatalogSeoCleanup({ apply: false });
  assert.equal(dryRes.validation.valid, true);
  assert.equal(dryRes.validation.conflicts.length, 0);
  assert.equal(dryRes.metrics.after.duplicateCanonicalUrls, 0);
  assert.ok(dryRes.redirectMappings.some((m) => m.oldSlug === 'takdir-senja-dram-4429'));
  assert.equal(txCommits, 0);

  // Apply executes two-phase staging inside single transaction without duplicate key failure
  const applyRes = await runCatalogSeoCleanup({ apply: true });
  assert.equal(applyRes.mode, 'apply');
  assert.equal(txCommits, 1);
  assert.equal(txRollbacks, 0);
  assert.equal(applyRes.appliedUpdatesCount, dryRes.plannedUpdatesCount);

  // LK21 and blank-title excluded rows kept their exact slugs untouched
  assert.equal(tableRows.find((r) => r.drama_id === 'lk1')?.slug, 'takdir-senja');
  assert.equal(tableRows.find((r) => r.drama_id === 'blank1')?.slug, 'misteri-kota');

  // DramaBoxV2 "Takdir Senja" did NOT collide with LK21's reserved 'takdir-senja'
  const tsDrama = tableRows.find((r) => r.drama_id === 'd-ts1');
  assert.equal(tsDrama?.slug, 'takdir-senja-dramaboxv2-dts1');

  // Same-title dramas across providers stay distinct and canonical
  assert.equal(tableRows.find((r) => r.drama_id === '410001')?.slug, 'janji-rembulan');
  assert.equal(tableRows.find((r) => r.drama_id === '420002')?.slug, 'janji-rembulan-iqiyi-iq420002');
  assert.equal(tableRows.find((r) => r.drama_id === '430003')?.slug, 'janji-rembulan-netshort-ns430003');

  // No staging temp slugs left behind
  for (const r of tableRows) {
    assert.ok(!r.slug.startsWith('__cleanup_tmp_'), `Unexpected temp slug remaining: ${r.slug}`);
  }

  // Swapped rows resolved cleanly without collision (or preserved validly)
  const allFinalSlugs = new Set(tableRows.map((r) => r.slug));
  assert.equal(allFinalSlugs.size, tableRows.length);

  // Audit confirms 0 duplicate canonical URLs after apply
  const auditAfter = await runCatalogSeoAudit('https://kano-drama.live', {
    source: 'database',
    allowCacheFallback: false,
  });
  assert.equal(auditAfter.quality.duplicateCanonicalUrlCount, 0);

  // Old slug resolves via drama_json.previousSlugs for automatic 301 redirect continuity
  const redirectHit = await resolveDramaBySlugFromDb('takdir-senja-dram-4429', 'DramaBoxV2');
  assert.ok(redirectHit);
  assert.equal(redirectHit?.slug, 'takdir-senja-dramaboxv2-dts1');

  const iqiyiRedirectHit = await resolveDramaBySlugFromDb('janji-rembulan-iqiy-0002', 'iQIYI');
  assert.ok(iqiyiRedirectHit);
  assert.equal(iqiyiRedirectHit?.slug, 'janji-rembulan-iqiyi-iq420002');

  // Idempotency: running cleanup a 2nd time plans & applies 0 slug changes
  const secondRun = await runCatalogSeoCleanup({ apply: true });
  assert.equal(secondRun.metrics.after.slugsDisambiguated, 0);
  assert.equal(secondRun.redirectMappings.length, 0);
  assert.equal(secondRun.plannedUpdatesCount, 0);
});

test('C9. Preflight validation rejects invalid plans and transactional rollback restores DB completely on Phase 2 error', async () => {
  const sampleRows = [
    {
      dramaId: 'r1',
      provider: 'DramaBoxV2',
      slug: 'old-a',
      title: 'Kisah Pertama',
      description: 'Kisah pertama yang cukup panjang untuk validasi SEO dan katalog drama Indonesia.',
      cover: 'https://cdn.public-drama.live/r1.jpg',
      chapterCount: 30,
      genres: ['Drama'],
      popularityScore: 100,
      dramaJson: { bookId: 'r1', seoSummaryId: 'ringkasan '.repeat(25) },
    },
    {
      dramaId: 'r2',
      provider: 'DramaBoxV2',
      slug: 'old-b',
      title: 'Kisah Kedua',
      description: 'Kisah kedua yang cukup panjang untuk validasi SEO dan katalog drama Indonesia.',
      cover: 'https://cdn.public-drama.live/r2.jpg',
      chapterCount: 30,
      genres: ['Drama'],
      popularityScore: 90,
      dramaJson: { bookId: 'r2', seoSummaryId: 'ringkasan '.repeat(25) },
    },
  ];

  // Validate conflict detection on broken target slug
  const validPlan = planCatalogSeoCleanup(sampleRows);
  const brokenPlan = structuredClone(validPlan);
  brokenPlan.updates = [
    {
      ...brokenPlan.updates[0],
      after: { ...brokenPlan.updates[0].after, slug: '__cleanup_tmp_bad' },
    },
  ];
  const brokenValidation = validateSlugPlan(brokenPlan);
  assert.equal(brokenValidation.valid, false);
  assert.ok(brokenValidation.conflicts.some((c) => c.reason === 'temporary_slug_not_allowed_in_final_plan'));

  // Test planUniqueSlugs reserves external occupied slugs
  const { assignedSlugs } = planUniqueSlugs(sampleRows, {
    reservedOccupiedSlugs: [{ dramaId: 'ext', provider: 'LK21', slug: 'kisah-pertama' }],
  });
  assert.notEqual(assignedSlugs.get(0), 'kisah-pertama');
  assert.equal(assignedSlugs.get(0), 'kisah-pertama-dramaboxv2-r1');

  // Test full rollback when an error triggers mid-Phase 2 after Phase 1 staging writes
  let dbState = sampleRows.map((r) => ({ ...r }));
  let snapshot: typeof dbState | null = null;
  let rollbacks = 0;
  let phase2Count = 0;

  const rollbackMockPool = {
    query: async () => ({ rows: [] }),
    connect: async () => ({
      query: async (sql: string, params: unknown[] = []) => {
        const norm = sql.replace(/\s+/g, ' ').trim();
        if (/^BEGIN$/i.test(norm)) {
          snapshot = dbState.map((r) => ({ ...r }));
          return { rows: [] };
        }
        if (/^ROLLBACK$/i.test(norm)) {
          if (snapshot) {
            dbState = snapshot;
            snapshot = null;
          }
          rollbacks += 1;
          return { rows: [] };
        }
        if (/^COMMIT$/i.test(norm)) {
          snapshot = null;
          return { rows: [] };
        }
        if (/UPDATE\s+drama_catalog/i.test(norm)) {
          const [dramaId, , slug] = params as [string, string, string];
          if (!String(slug).startsWith('__cleanup_tmp_')) {
            phase2Count += 1;
            if (phase2Count === 2) {
              throw new Error('simulated failure mid phase 2');
            }
          }
          const target = dbState.find((r) => r.dramaId === dramaId);
          if (target) target.slug = slug;
          return { rows: [] };
        }
        return { rows: [] };
      },
      release: () => {},
    }),
  };

  const fullPlan = planCatalogSeoCleanup(sampleRows);
  assert.ok(fullPlan.updates.length === 2);
  assert.ok(buildSlugRedirectMap(fullPlan).length === 2);

  await assert.rejects(
    () => applySlugPlan(fullPlan, rollbackMockPool as never),
    /Cleanup apply aborted: simulated failure mid phase 2/
  );
  assert.equal(rollbacks, 1);
  // Zero temporary staging slugs and zero partial updates survived rollback
  assert.equal(dbState[0].slug, 'old-a');
  assert.equal(dbState[1].slug, 'old-b');
});
