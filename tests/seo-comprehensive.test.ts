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
import { _setDbPoolForTest } from '../server/db.ts';
import { runCatalogSeoAudit } from '../server/seoAudit.ts';
import { planCatalogSeoCleanup, runCatalogSeoCleanup } from '../scripts/seo-cleanup-catalog.ts';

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
          string,
          string,
          string,
        ];
        const row = tableRows.find((r) => r.drama_id === dramaId && r.provider === provider);
        if (row) {
          row.slug = nextSlug;
          row.description = nextDesc;
          row.cover = nextCover;
          row.drama_json = JSON.parse(nextJsonStr);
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
  assert.equal(updateQueries, 2);
  assert.equal(deleteQueries, 0);

  // Verify raw backup preserved and slug disambiguated without losing rows
  assert.equal(tableRows[0].cover, 'https://cdn.public-drama.live/c101.jpg');
  assert.ok(typeof (tableRows[0].drama_json as Record<string, unknown>).rawDescriptionBackup === 'string');
  assert.doesNotMatch(tableRows[0].description, /t\.me|molatv|Wrapper/i);
  assert.equal(tableRows[1].slug, 'janji-kopi-malam-2');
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
