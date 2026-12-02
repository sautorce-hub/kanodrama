import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import type { AddressInfo } from 'node:net';

process.env.KD_DISABLE_AUTO_LISTEN = '1';
process.env.ADMIN_PAYOUT_SECRET = 'test-admin-secret-seo-audit';
process.env.STREAM_SIGNING_SECRET = 'test-signing-secret-seo-audit';
process.env.SITE_URL = 'https://kano-drama.live';
delete process.env.DATABASE_URL;
process.env.MOLA_API_TOKEN = 'test-mola-token-seo-audit';

import { createServerApp } from '../server';
import {
  _setDbPoolForTest,
  isMovieMarkedUnavailable,
  markMovieAvailability,
  resolveDramaBySlugFromDb,
  upsertDramaCatalogBatchInDb,
} from '../server/db';
import {
  clearHomeCatalogCache,
  isCacheableMolaDetailOrEpisodePath,
} from '../server/homeCache';
import { getLk21Detail } from '../server/lk21Service';
import { resolveCompliantVideoMeta } from '../server/sitemapService';
import {
  formatCanonicalDate,
  formatCanonicalTime,
  getCanonicalTimeZone,
} from '../src/i18n/helpers';
import { resolveProgrammaticLanding } from '../src/utils/programmaticSeo';
import {
  buildDramaSeoMetadata,
  generateMetadata,
  generateSitemapXml,
  getDramaPath,
  getWatchPath,
  resolveCanonicalDramaSlug,
} from '../src/utils/seo';

async function withTestServer<T>(
  upstreamHandler: (url: string) => Response | Promise<Response>,
  run: (baseUrl: string) => Promise<T>
): Promise<T> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    if (url.startsWith('http://127.0.0.1:') || url.startsWith('http://localhost:')) {
      return originalFetch(input, init);
    }
    if (url.startsWith('https://api.molatv.id/')) {
      return upstreamHandler(url);
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  const { app } = await createServerApp({ enableVite: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve())
  );
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    await clearHomeCatalogCache({ includeApiFeedCache: true });
    return await run(baseUrl);
  } finally {
    await clearHomeCatalogCache({ includeApiFeedCache: true });
    await new Promise<void>((resolve) => server.close(() => resolve()));
    globalThis.fetch = originalFetch;
  }
}

function extractTagContent(html: string, regex: RegExp): string {
  const match = html.match(regex);
  return (match?.[1] || '').trim();
}

test('1. Broken 404 /movie/detail/... slugs are blocked from feeds, details, and /sitemap-part-1.xml', async () => {
  const kurokoSlug = 'kuroko-no-basket-saikou-no-present-desu-2015';
  const mariahSlug = 'mariah-carey-presente-mon-plus-beau-cadeau-de-noel-2017';
  const validSlug = 'valid-action-feature-2025';

  markMovieAvailability(kurokoSlug, true);
  markMovieAvailability(mariahSlug, true);
  markMovieAvailability(validSlug, true);

  await withTestServer(
    (url) => {
      if (url.includes('/api/lk21/detail')) {
        if (url.includes(kurokoSlug)) {
          return new Response(JSON.stringify({ error: 'Not found' }), {
            status: 404,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes(mariahSlug)) {
          return new Response(
            JSON.stringify({
              slug: mariahSlug,
              title: 'Movie Title',
              poster: '',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes(validSlug)) {
          return new Response(
            JSON.stringify({
              slug: validSlug,
              title: 'Valid Action Feature (2025)',
              poster: 'https://img.kano-drama.live/valid-action-2025.jpg',
              synopsis: 'An action-packed feature film verified 200 OK.',
              type: 'movie',
              rating: '8.1',
              providers: [{ name: 'VIP Stream', url: 'https://embed.kano-drama.live/v1' }],
              recommendations: [
                {
                  slug: kurokoSlug,
                  title: 'Kuroko Broken Recommendation',
                  poster: 'https://img.kano-drama.live/kuroko.jpg',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
      }

      if (url.includes('/api/lk21/episodes')) {
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/api/lk21/')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                slug: kurokoSlug,
                title: 'Kuroko Broken Feed Item',
                poster: 'https://img.kano-drama.live/kuroko.jpg',
              },
              {
                slug: validSlug,
                title: 'Valid Action Feature (2025)',
                poster: 'https://img.kano-drama.live/valid-action-2025.jpg',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
    async (base) => {
      // 1a. Both broken 404 & placeholder details return null/404 and get marked unavailable
      const kurokoRes = await fetch(`${base}/movie/detail/${kurokoSlug}`);
      assert.equal(kurokoRes.status, 404);
      assert.match(kurokoRes.headers.get('x-robots-tag') || '', /noindex/i);
      assert.equal(isMovieMarkedUnavailable(kurokoSlug), true);

      const mariahDetail = await getLk21Detail(() => 'test-token', mariahSlug, base);
      assert.equal(mariahDetail, null);
      assert.equal(isMovieMarkedUnavailable(mariahSlug), true);

      // 1b. Valid film still resolves 200 OK and filters out broken recommendations
      const validRes = await fetch(`${base}/movie/detail/${validSlug}`, {
        headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
      });
      assert.equal(validRes.status, 200);
      const validHtml = await validRes.text();
      assert.doesNotMatch(validHtml, new RegExp(kurokoSlug));
      assert.doesNotMatch(validHtml, /HouseDrama|house-drama/i);

      // 1c. LK21 feeds exclude unavailable 404 movies
      const latestRes = await fetch(`${base}/api/lk21/latest?page=1`);
      assert.equal(latestRes.status, 200);
      const latestJson = (await latestRes.json()) as {
        items?: Array<{ slug: string }>;
      };
      assert.ok(latestJson.items?.some((item) => item.slug === validSlug));
      assert.equal(
        latestJson.items?.some((item) => item.slug === kurokoSlug || item.slug === mariahSlug),
        false
      );

      // 1d. Sitemap excludes marked-unavailable / 404 movie slugs and old brand
      const sitemapRes = await fetch(`${base}/sitemap-part-1.xml`);
      assert.equal(sitemapRes.status, 200);
      const sitemapXml = await sitemapRes.text();
      assert.doesNotMatch(sitemapXml, new RegExp(kurokoSlug));
      assert.doesNotMatch(sitemapXml, new RegExp(mariahSlug));
      assert.doesNotMatch(sitemapXml, /HouseDrama|house-drama/i);
    }
  );
});

test('2. /genre/* and /tag/* have unique title, meta description, h1, intro, and self-referencing canonicals', async () => {
  for (const lang of ['id', 'en'] as const) {
    for (const slug of ['ceo', 'romance', 'hidden-heir']) {
      const genreCfg = resolveProgrammaticLanding(slug, 'genre', undefined, lang);
      const tagCfg = resolveProgrammaticLanding(slug, 'tag', undefined, lang);

      assert.notEqual(
        genreCfg.title,
        tagCfg.title,
        `${lang}:${slug} genre and tag titles must differ`
      );
      assert.notEqual(
        genreCfg.description,
        tagCfg.description,
        `${lang}:${slug} genre and tag descriptions must differ`
      );
      assert.notEqual(
        genreCfg.h1,
        tagCfg.h1,
        `${lang}:${slug} genre and tag h1 must differ`
      );
      assert.notEqual(
        genreCfg.intro,
        tagCfg.intro,
        `${lang}:${slug} genre and tag intro must differ`
      );
      assert.equal(genreCfg.canonicalPath, `/genre/${slug}`);
      assert.equal(tagCfg.canonicalPath, `/tag/${slug}`);
      assert.ok(genreCfg.relatedSlugs.every((item) => item.path.startsWith('/genre/')));
      assert.ok(tagCfg.relatedSlugs.every((item) => item.path.startsWith('/tag/')));
    }
  }

  await withTestServer(
    () =>
      new Response(
        JSON.stringify({
          data: {
            list: [
              {
                bookId: 'seo-ceo-1',
                bookName: 'Billionaire CEO Secret Contract',
                coverWap: 'https://img.kano-drama.live/seo-ceo-1.jpg',
                introduction: 'A CEO contract romance hit.',
                chapterCount: 60,
                tags: ['CEO', 'Romance'],
              },
              {
                bookId: 'seo-ceo-2',
                bookName: 'After the Vow Romance',
                coverWap: 'https://img.kano-drama.live/seo-ceo-2.jpg',
                introduction: 'Romantic drama full season.',
                chapterCount: 45,
                tags: ['Romance', 'Marriage'],
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      ),
    async (base) => {
      // Warm home catalog so SSR landing has sample titles
      await fetch(`${base}/api/home?lang=id&provider=All`);

      const [genreRes, tagRes] = await Promise.all([
        fetch(`${base}/genre/ceo?lang=id`, {
          headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
        }),
        fetch(`${base}/tag/ceo?lang=id`, {
          headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
        }),
      ]);

      assert.equal(genreRes.status, 200);
      assert.equal(tagRes.status, 200);
      const genreHtml = await genreRes.text();
      const tagHtml = await tagRes.text();

      const genreTitle = extractTagContent(genreHtml, /<title>([^<]+)<\/title>/i);
      const tagTitle = extractTagContent(tagHtml, /<title>([^<]+)<\/title>/i);
      const genreDesc = extractTagContent(
        genreHtml,
        /<meta\s+name="description"\s+content="([^"]+)"/i
      );
      const tagDesc = extractTagContent(
        tagHtml,
        /<meta\s+name="description"\s+content="([^"]+)"/i
      );
      const genreCanonical = extractTagContent(
        genreHtml,
        /<link\s+rel="canonical"\s+href="([^"]+)"/i
      );
      const tagCanonical = extractTagContent(
        tagHtml,
        /<link\s+rel="canonical"\s+href="([^"]+)"/i
      );

      assert.ok(genreTitle.length > 10 && tagTitle.length > 10);
      assert.notEqual(genreTitle, tagTitle);
      assert.ok(genreDesc.length > 20 && tagDesc.length > 20);
      assert.notEqual(genreDesc, tagDesc);
      assert.equal(genreCanonical, 'https://kano-drama.live/genre/ceo');
      assert.equal(tagCanonical, 'https://kano-drama.live/tag/ceo');
      assert.doesNotMatch(genreHtml, /HouseDrama|house-drama/i);
      assert.doesNotMatch(tagHtml, /HouseDrama|house-drama/i);

      // /api/seo/landing differentiates genre vs tag too
      const [apiGenreRes, apiTagRes] = await Promise.all([
        fetch(`${base}/api/seo/landing?basePath=genre&slug=ceo&lang=id`),
        fetch(`${base}/api/seo/landing?basePath=tag&slug=ceo&lang=id`),
      ]);
      assert.equal(apiGenreRes.status, 200);
      assert.equal(apiTagRes.status, 200);
      const apiGenre = (await apiGenreRes.json()) as {
        landing: { title: string; description: string; h1: string };
      };
      const apiTag = (await apiTagRes.json()) as {
        landing: { title: string; description: string; h1: string };
      };
      assert.notEqual(apiGenre.landing.title, apiTag.landing.title);
      assert.notEqual(apiGenre.landing.description, apiTag.landing.description);
      assert.notEqual(apiGenre.landing.h1, apiTag.landing.h1);
    }
  );
});

test('3. Detail API & /dramaboxv2/detail/* SSR use caching and fast timeout fallback without blocking', async () => {
  assert.equal(isCacheableMolaDetailOrEpisodePath('dramaboxv2/detail'), true);
  assert.equal(isCacheableMolaDetailOrEpisodePath('dramaboxv2/allepisode'), true);
  assert.equal(isCacheableMolaDetailOrEpisodePath('dramaboxv2/stream'), false);

  let detailUpstreamCalls = 0;
  let stallUpstreamDetail = false;

  await withTestServer(
    async (url) => {
      if (url.includes('/dramaboxv2/detail')) {
        detailUpstreamCalls += 1;
        if (stallUpstreamDetail) {
          await new Promise((resolve) => setTimeout(resolve, 3500));
        }
        return new Response(
          JSON.stringify({
            data: {
              bookId: 'fast-db-101',
              bookName: 'Fast Cached CEO Drama',
              coverWap: 'https://img.kano-drama.live/fast-db-101.jpg',
              introduction: 'Fast SSR detail cached payload.',
              chapterCount: 24,
              tags: ['CEO', 'Romance'],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/dramaboxv2/allepisode')) {
        return new Response(
          JSON.stringify({
            data: [
              { chapterIndex: 0, chapterId: 'ep-fast-1', title: 'Episode 1' },
              { chapterIndex: 1, chapterId: 'ep-fast-2', title: 'Episode 2' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/dramaboxv2/')) {
        return new Response(
          JSON.stringify({
            data: {
              list: [
                {
                  bookId: 'fast-db-101',
                  bookName: 'Fast Cached CEO Drama',
                  coverWap: 'https://img.kano-drama.live/fast-db-101.jpg',
                  introduction: 'Cached from home feed.',
                  chapterCount: 24,
                  tags: ['CEO', 'Romance'],
                },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ data: { list: [] } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
    async (base) => {
      // 3a. Proxy /api/mola/dramaboxv2/detail caches repeated requests
      const firstApiRes = await fetch(
        `${base}/api/mola/dramaboxv2/detail?book_id=fast-db-101`
      );
      assert.equal(firstApiRes.status, 200);
      const callsAfterMiss = detailUpstreamCalls;
      assert.ok(callsAfterMiss >= 1);

      const secondApiRes = await fetch(
        `${base}/api/mola/dramaboxv2/detail?book_id=fast-db-101`
      );
      assert.equal(secondApiRes.status, 200);
      assert.equal(secondApiRes.headers.get('x-mola-cache'), 'HIT');
      assert.equal(detailUpstreamCalls, callsAfterMiss);

      // 3b. Warm home cache, then stall upstream detail (3.5s) -> SSR /dramaboxv2/detail/* falls back quickly
      await fetch(`${base}/api/home?lang=id&provider=All`);
      stallUpstreamDetail = true;
      const t0 = Date.now();
      const ssrSlowRes = await fetch(
        `${base}/dramaboxv2/detail/fast-cached-ceo-drama-fast-db-101`,
        {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
          },
        }
      );
      const elapsedMs = Date.now() - t0;
      assert.equal(ssrSlowRes.status, 200);
      assert.ok(
        elapsedMs < 2000,
        `SSR detail page should fast-fallback below 2000ms, took ${elapsedMs}ms`
      );
      const ssrHtml = await ssrSlowRes.text();
      assert.match(ssrHtml, /Fast Cached CEO Drama/i);
      assert.match(
        ssrHtml,
        /<link\s+rel="canonical"\s+href="https:\/\/kano-drama\.live\/dramaboxv2\/detail\/[^"]+"/i
      );
      assert.doesNotMatch(ssrHtml, /HouseDrama|house-drama/i);
    }
  );
});

test('4. Brand naming and WIB/UTC timezone formatting remain compliant', () => {
  assert.equal(getCanonicalTimeZone('id'), 'Asia/Jakarta');
  assert.equal(getCanonicalTimeZone('en'), 'UTC');
  assert.equal(getCanonicalTimeZone('vi'), 'UTC');

  const sampleDate = '2026-11-28T10:00:00.000Z';
  assert.match(formatCanonicalTime(sampleDate, 'id'), /\bWIB\b/);
  assert.match(formatCanonicalTime(sampleDate, 'en'), /\bUTC\b/);
  assert.match(formatCanonicalTime(sampleDate, 'ja'), /\bUTC\b/);
  assert.match(formatCanonicalDate(sampleDate, 'id'), /\bWIB\b/);
  assert.match(formatCanonicalDate(sampleDate, 'en'), /\bUTC\b/);
});

test('5. Clean canonical drama slugs omit ID suffixes across links, metadata, sitemaps, and return 301 from legacy ID-suffixed URLs', async () => {
  const sampleTitle = "The Mafia Boss's Unexpected Bride";
  const expectedCleanSlug = 'the-mafia-boss-s-unexpected-bride';

  assert.equal(
    resolveCanonicalDramaSlug({
      title: sampleTitle,
      slug: `${expectedCleanSlug}-dram-4429`,
      bookId: '4429',
      provider: 'DramaBoxV2',
    }),
    expectedCleanSlug
  );
  assert.equal(
    getDramaPath('4429', sampleTitle, 'DramaBoxV2', `${expectedCleanSlug}-dram-4429`),
    `/dramaboxv2/detail/${expectedCleanSlug}`
  );
  assert.equal(
    getWatchPath('4429', sampleTitle, 'DramaBoxV2', `${expectedCleanSlug}-dram-4429`, 3),
    `/dramaboxv2/watch/${expectedCleanSlug}?ep=3`
  );

  const sampleDrama = {
    bookId: '4429',
    title: sampleTitle,
    slug: `${expectedCleanSlug}-dram-4429`,
    cover: 'https://img.kano-drama.live/mafia-bride.jpg',
    description: 'An unexpected contract marriage with a powerful mafia boss.',
    chapterCount: 55,
    tags: ['Romance', 'CEO'],
    isVip: false,
    provider: 'DramaBoxV2' as const,
  };
  const seoMeta = buildDramaSeoMetadata(sampleDrama, 'https://kano-drama.live', 'en');
  assert.equal(
    seoMeta.canonicalUrl,
    `https://kano-drama.live/dramaboxv2/detail/${expectedCleanSlug}`
  );

  const xml = generateSitemapXml([sampleDrama], 'https://kano-drama.live');
  assert.ok(xml.includes(`https://kano-drama.live/dramaboxv2/detail/${expectedCleanSlug}</loc>`));
  assert.doesNotMatch(xml, /-dram-4429/);

  await withTestServer(
    async (url) => {
      if (url.includes('/dramaboxv2/allepisode')) {
        return new Response(
          JSON.stringify({
            data: [
              { chapterIndex: 0, chapterId: 'ep-mb-1', title: 'Episode 1' },
              { chapterIndex: 1, chapterId: 'ep-mb-2', title: 'Episode 2' },
              { chapterIndex: 2, chapterId: 'ep-mb-3', title: 'Episode 3' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/dramaboxv2/detail')) {
        if (!url.includes('4429')) {
          return new Response(JSON.stringify({ error: 'Not found' }), {
            status: 404,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            data: {
              bookId: '4429',
              bookName: sampleTitle,
              coverWap: 'https://img.kano-drama.live/mafia-bride.jpg',
              introduction: 'An unexpected contract marriage with a powerful mafia boss.',
              chapterCount: 55,
              tags: ['Romance', 'CEO'],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/dramaboxv2/search')) {
        if (url.includes('unknown')) {
          return new Response(JSON.stringify({ data: { list: [] } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      }

      if (url.includes('/dramaboxv2/')) {
        return new Response(
          JSON.stringify({
            data: {
              list: [
                {
                  bookId: '4429',
                  bookName: sampleTitle,
                  slug: `${expectedCleanSlug}-dram-4429`,
                  coverWap: 'https://img.kano-drama.live/mafia-bride.jpg',
                  introduction: 'An unexpected contract marriage with a powerful mafia boss.',
                  chapterCount: 55,
                  tags: ['Romance', 'CEO'],
                },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ data: { list: [] } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
    async (base) => {
      // Warm home catalog & sitemap
      await fetch(`${base}/api/home?lang=en&provider=All`);

      // 5a. Legacy ID-suffixed detail URL returns 301 Permanent Redirect to clean URL
      const legacyDetailRes = await fetch(
        `${base}/dramaboxv2/detail/${expectedCleanSlug}-dram-4429`,
        {
          redirect: 'manual',
          headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
        }
      );
      assert.equal(legacyDetailRes.status, 301);
      assert.equal(
        legacyDetailRes.headers.get('location'),
        `/dramaboxv2/detail/${expectedCleanSlug}`
      );

      // 5b. Legacy ID-suffixed watch URL returns 301 Permanent Redirect to clean watch URL preserving ?ep=
      const legacyWatchRes = await fetch(
        `${base}/dramaboxv2/watch/${expectedCleanSlug}-dram-4429?ep=3`,
        {
          redirect: 'manual',
          headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
        }
      );
      assert.equal(legacyWatchRes.status, 301);
      assert.equal(
        legacyWatchRes.headers.get('location'),
        `/dramaboxv2/watch/${expectedCleanSlug}?ep=3`
      );

      // 5c. Even an uncached legacy -dram-9999 URL redirects 301 to clean slug
      const uncachedLegacyRes = await fetch(
        `${base}/dramaboxv2/detail/unknown-legacy-title-dram-9999`,
        { redirect: 'manual' }
      );
      assert.equal(uncachedLegacyRes.status, 301);
      assert.equal(
        uncachedLegacyRes.headers.get('location'),
        '/dramaboxv2/detail/unknown-legacy-title'
      );

      // 5d. Clean detail and watch pages render 200 OK with clean canonical & og:url (no ID suffix)
      const cleanDetailRes = await fetch(
        `${base}/dramaboxv2/detail/${expectedCleanSlug}`,
        {
          headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
        }
      );
      assert.equal(cleanDetailRes.status, 200);
      const cleanDetailHtml = await cleanDetailRes.text();
      assert.equal(
        extractTagContent(cleanDetailHtml, /<link\s+rel="canonical"\s+href="([^"]+)"/i),
        `https://kano-drama.live/dramaboxv2/detail/${expectedCleanSlug}`
      );
      assert.equal(
        extractTagContent(cleanDetailHtml, /<meta\s+property="og:url"\s+content="([^"]+)"/i),
        `https://kano-drama.live/dramaboxv2/detail/${expectedCleanSlug}`
      );
      assert.doesNotMatch(cleanDetailHtml, /-dram-4429/);

      const cleanWatchRes = await fetch(
        `${base}/dramaboxv2/watch/${expectedCleanSlug}?ep=3`,
        {
          headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
        }
      );
      assert.equal(cleanWatchRes.status, 200);
      const cleanWatchHtml = await cleanWatchRes.text();
      assert.equal(
        extractTagContent(cleanWatchHtml, /<link\s+rel="canonical"\s+href="([^"]+)"/i),
        `https://kano-drama.live/dramaboxv2/watch/${expectedCleanSlug}?ep=3`
      );
      assert.equal(
        extractTagContent(cleanWatchHtml, /<meta\s+property="og:url"\s+content="([^"]+)"/i),
        `https://kano-drama.live/dramaboxv2/watch/${expectedCleanSlug}?ep=3`
      );
      assert.doesNotMatch(cleanWatchHtml, /-dram-4429/);

      // Ep 1 watch page canonicalizes to the drama detail URL (preventing Ep 1 duplicate indexing)
      const ep1WatchRes = await fetch(
        `${base}/dramaboxv2/watch/${expectedCleanSlug}`,
        {
          headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
        }
      );
      assert.equal(ep1WatchRes.status, 200);
      const ep1WatchHtml = await ep1WatchRes.text();
      assert.equal(
        extractTagContent(ep1WatchHtml, /<link\s+rel="canonical"\s+href="([^"]+)"/i),
        `https://kano-drama.live/dramaboxv2/detail/${expectedCleanSlug}`
      );

      // 5e. /sitemaps/v2/episodes/1.xml and legacy /sitemap-part-1.xml emit clean slug without ID suffix
      const [sitemapRes, v2Ep1Res] = await Promise.all([
        fetch(`${base}/sitemap-part-1.xml`),
        fetch(`${base}/sitemaps/v2/episodes/1.xml`),
      ]);
      assert.equal(sitemapRes.status, 200);
      assert.equal(v2Ep1Res.status, 200);
      const sitemapXml = await sitemapRes.text();
      const v2Ep1Xml = await v2Ep1Res.text();
      assert.ok(
        sitemapXml.includes(
          `https://kano-drama.live/dramaboxv2/detail/${expectedCleanSlug}</loc>`
        )
      );
      assert.ok(
        v2Ep1Xml.includes(
          `https://kano-drama.live/dramaboxv2/detail/${expectedCleanSlug}</loc>`
        )
      );
      assert.ok(
        v2Ep1Xml.includes(
          `https://kano-drama.live/dramaboxv2/watch/${expectedCleanSlug}?ep=3</loc>`
        )
      );
      assert.doesNotMatch(sitemapXml, /-dram-4429/);
      assert.doesNotMatch(v2Ep1Xml, /-dram-4429/);
    }
  );
});

test('6. Genuine identical-title collision gets -2 only on conflict while legacy -dram-XXXX DB slugs self-heal', async (t) => {
  type CatalogRow = {
    drama_id: string;
    provider: string;
    slug: string;
    title: string;
    description: string;
    cover: string;
    chapter_count: number;
    genres: string[];
    status: string;
    popularity_score: number;
    rating: number;
    play_count: string | null;
    is_vip: boolean;
    drama_json: Record<string, unknown>;
  };

  const rows = new Map<string, CatalogRow>([
    [
      'DramaBoxV2:4429',
      {
        drama_id: '4429',
        provider: 'DramaBoxV2',
        slug: 'the-mafia-boss-s-unexpected-bride-dram-4429',
        title: "The Mafia Boss's Unexpected Bride",
        description: 'Legacy stored row.',
        cover: 'https://img.kano-drama.live/4429.jpg',
        chapter_count: 40,
        genres: ['Romance'],
        status: 'Completed',
        popularity_score: 900000,
        rating: 4.8,
        play_count: '900K',
        is_vip: false,
        drama_json: {
          bookId: '4429',
          provider: 'DramaBoxV2',
          title: "The Mafia Boss's Unexpected Bride",
          slug: 'the-mafia-boss-s-unexpected-bride-dram-4429',
          cover: 'https://img.kano-drama.live/4429.jpg',
          description: 'Legacy stored row.',
          chapterCount: 40,
          tags: ['Romance'],
        },
      },
    ],
  ]);

  const mockPool: any = {
    query: async (sql: string, params: any[] = []) => {
      if (/CREATE TABLE|CREATE INDEX|ALTER TABLE|SELECT 1/i.test(sql)) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }
      if (sql.includes('SELECT chapter_count, slug FROM drama_catalog')) {
        const key = `${params[1]}:${params[0]}`;
        const hit = rows.get(key);
        return {
          rows: hit ? [{ chapter_count: hit.chapter_count, slug: hit.slug }] : [],
          rowCount: hit ? 1 : 0,
        };
      }
      if (sql.includes('SELECT drama_id, provider FROM drama_catalog WHERE LOWER(slug) = $1')) {
        const target = String(params[0] || '').toLowerCase();
        const hit = Array.from(rows.values()).find((r) => r.slug.toLowerCase() === target);
        return {
          rows: hit ? [{ drama_id: hit.drama_id, provider: hit.provider }] : [],
          rowCount: hit ? 1 : 0,
        };
      }
      if (sql.includes('INSERT INTO drama_catalog')) {
        const [
          dramaId,
          provider,
          slug,
          title,
          description,
          cover,
          chapterCount,
          genres,
          status,
          popularityScore,
          rating,
          playCount,
          isVip,
          dramaJsonStr,
        ] = params;
        const key = `${provider}:${dramaId}`;
        const prev = rows.get(key);
        const parsedJson = JSON.parse(String(dramaJsonStr)) as Record<string, unknown>;
        parsedJson.slug = slug;
        rows.set(key, {
          drama_id: dramaId,
          provider,
          slug,
          title,
          description,
          cover,
          chapter_count: Math.max(prev?.chapter_count || 0, Number(chapterCount) || 1),
          genres,
          status,
          popularity_score: Math.max(prev?.popularity_score || 0, Number(popularityScore) || 0),
          rating: Number(rating) || 4.8,
          play_count: playCount,
          is_vip: Boolean(isVip),
          drama_json: parsedJson,
        });
        return {
          rows: [{ slug, chapter_count: chapterCount, was_inserted: !prev }],
          rowCount: 1,
        };
      }
      if (sql.includes('WHERE (LOWER(slug) = ANY($1::text[]) OR drama_id = $2)')) {
        const candidates = (params[0] as string[]).map((s) => s.toLowerCase());
        const rawId = String(params[1] || '');
        const hit = Array.from(rows.values()).find(
          (r) => candidates.includes(r.slug.toLowerCase()) || r.drama_id === rawId
        );
        return { rows: hit ? [hit] : [], rowCount: hit ? 1 : 0 };
      }
      return { rows: [], rowCount: 0 };
    },
    connect: async () => ({
      query: async (sql: string, params?: any[]) => mockPool.query(sql, params),
      release: () => {},
    }),
  };

  _setDbPoolForTest(mockPool);
  t.after(() => {
    _setDbPoolForTest(null);
  });

  await upsertDramaCatalogBatchInDb([
    {
      dramaId: '4429',
      provider: 'DramaBoxV2',
      slug: 'the-mafia-boss-s-unexpected-bride',
      title: "The Mafia Boss's Unexpected Bride",
      description: 'Original DramaBoxV2 hit.',
      cover: 'https://img.kano-drama.live/4429.jpg',
      chapterCount: 50,
      genres: ['Romance'],
      status: 'Completed',
      popularityScore: 950000,
      rating: 4.9,
      isVip: false,
      dramaJson: {
        bookId: '4429',
        provider: 'DramaBoxV2',
        title: "The Mafia Boss's Unexpected Bride",
        cover: 'https://img.kano-drama.live/4429.jpg',
        description: 'Original DramaBoxV2 hit.',
        chapterCount: 50,
        tags: ['Romance'],
      },
    },
    {
      dramaId: '9981',
      provider: 'NetShort',
      slug: 'the-mafia-boss-s-unexpected-bride',
      title: "The Mafia Boss's Unexpected Bride",
      description: 'Second distinct drama sharing identical title.',
      cover: 'https://img.kano-drama.live/9981.jpg',
      chapterCount: 30,
      genres: ['Romance'],
      status: 'Completed',
      popularityScore: 700000,
      rating: 4.7,
      isVip: false,
      dramaJson: {
        bookId: '9981',
        provider: 'NetShort',
        title: "The Mafia Boss's Unexpected Bride",
        cover: 'https://img.kano-drama.live/9981.jpg',
        description: 'Second distinct drama sharing identical title.',
        chapterCount: 30,
        tags: ['Romance'],
      },
    },
  ]);

  assert.equal(
    rows.get('DramaBoxV2:4429')?.slug,
    'the-mafia-boss-s-unexpected-bride'
  );
  assert.equal(
    rows.get('NetShort:9981')?.slug,
    'the-mafia-boss-s-unexpected-bride-2'
  );

  const resolvedFromLegacy = await resolveDramaBySlugFromDb(
    'the-mafia-boss-s-unexpected-bride-dram-4429',
    'DramaBoxV2'
  );
  assert.equal(resolvedFromLegacy?.dramaId, '4429');
  assert.equal(resolvedFromLegacy?.slug, 'the-mafia-boss-s-unexpected-bride');
});

test('7. Drama detail title-first SEO, OpenGraph/Twitter tags, and /genre vs /tag keyword differentiation', async () => {
  const idDetail = generateMetadata({
    page: 'drama',
    lang: 'id',
    pathname: '/dramaboxv2/detail/pewaris-kopi-malam',
    title: 'Pewaris Kopi Malam',
    description:
      'Pewaris muda menyamar sebagai barista demi mengungkap pengkhianatan keluarga.',
    providerName: 'DramaBoxV2',
    episodeCount: 68,
    tags: ['Romance', 'CEO'],
    image: 'https://img.kano-drama.live/pewaris-kopi.jpg',
  });
  assert.ok(idDetail.title.startsWith('Pewaris Kopi Malam'));
  assert.match(idDetail.title, /\(68 (?:Ep|Episode)\)/);
  assert.match(idDetail.title, /Romance/);
  assert.match(idDetail.title, /Drama Pendek Sub Indo/i);
  assert.ok(!idDetail.title.includes('...'));
  assert.ok(idDetail.description.startsWith('Pewaris Kopi Malam'));
  assert.match(idDetail.description, /68 (?:Ep|Episode)/i);
  assert.match(idDetail.description, /Romance/i);
  assert.match(idDetail.description, /drama pendek/i);
  assert.ok(idDetail.description.length <= 160);
  assert.match(idDetail.keywords, /Pewaris Kopi Malam Sub Indo/i);
  assert.match(idDetail.keywords, /Drama Pendek Romance Sub Indo/i);
  assert.equal(
    idDetail.canonicalUrl,
    'https://kano-drama.live/dramaboxv2/detail/pewaris-kopi-malam'
  );
  assert.equal(idDetail.openGraph.url, idDetail.canonicalUrl);
  assert.ok(idDetail.openGraph.image.includes('pewaris-kopi.jpg'));

  const enDetail = buildDramaSeoMetadata(
    {
      bookId: '4429',
      title: "The Mafia Boss's Unexpected Bride",
      slug: 'the-mafia-boss-s-unexpected-bride',
      cover: 'https://img.kano-drama.live/mafia-bride.jpg',
      description: 'An unexpected contract marriage with a powerful mafia boss.',
      chapterCount: 55,
      tags: ['Romance', 'CEO'],
      isVip: false,
      provider: 'DramaBoxV2',
    },
    'https://kano-drama.live',
    'en'
  );
  assert.ok(enDetail.title.startsWith("The Mafia Boss's Unexpected Bride"));
  assert.match(enDetail.title, /\(55 Eps\)/);
  assert.match(enDetail.title, /Short Drama/i);
  assert.ok(!enDetail.title.includes('...'));
  assert.ok(enDetail.description.startsWith("The Mafia Boss's Unexpected Bride"));
  assert.match(enDetail.description, /55 (?:Eps|Episodes)/i);
  assert.match(enDetail.description, /Romance/i);
  assert.match(enDetail.description, /short drama/i);
  assert.ok(enDetail.description.length <= 160);
  assert.match(enDetail.keywords, /Short Drama/i);

  // /genre/* vs /tag/* differentiation across ID & EN
  for (const lang of ['id', 'en'] as const) {
    const g = resolveProgrammaticLanding('ceo', 'genre', undefined, lang);
    const tg = resolveProgrammaticLanding('ceo', 'tag', undefined, lang);
    assert.notEqual(g.keywords, tg.keywords);
    assert.notEqual(g.title, tg.title);
    assert.notEqual(g.description, tg.description);
    assert.notEqual(g.h1, tg.h1);
    assert.notEqual(g.intro, tg.intro);
    assert.ok(!g.description.endsWith('...') || g.description.length <= 160);
    assert.ok(!tg.description.endsWith('...') || tg.description.length <= 160);
    if (lang === 'id') {
      assert.doesNotMatch(tg.intro, /\bacross\b/i);
      assert.doesNotMatch(g.h1, /\bBest CEO Vertical\b/i);
      assert.match(g.keywords, /genre CEO/i);
      assert.match(tg.keywords, /trope|topik/i);
    } else {
      assert.match(g.keywords, /genre/i);
      assert.match(tg.keywords, /trope|tag/i);
    }
  }

  // Full SSR detail & programmatic HTML check
  await withTestServer(
    (url) => {
      if (url.includes('/dramaboxv2/detail')) {
        return new Response(
          JSON.stringify({
            data: {
              bookId: '8821',
              bookName: 'Rahasia Pewaris Restoran',
              coverWap: 'https://img.kano-drama.live/rahasia-pewaris.jpg',
              introduction: 'Koki jenius menyembunyikan identitas aslinya dari keluarga.',
              chapterCount: 48,
              tags: ['Romance', 'Family'],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/dramaboxv2/allepisode')) {
        return new Response(
          JSON.stringify({
            data: [{ chapterIndex: 0, chapterId: 'ep-rp-1', title: 'Episode 1' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/dramaboxv2/')) {
        return new Response(
          JSON.stringify({
            data: {
              list: [
                {
                  bookId: '8821',
                  bookName: 'Rahasia Pewaris Restoran',
                  coverWap: 'https://img.kano-drama.live/rahasia-pewaris.jpg',
                  introduction: 'Koki jenius menyembunyikan identitas aslinya dari keluarga.',
                  chapterCount: 48,
                  tags: ['Romance', 'Family'],
                },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ data: { list: [] } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
    async (base) => {
      await fetch(`${base}/api/home?lang=id&provider=All`);
      const [detailRes, genreRes, tagRes] = await Promise.all([
        fetch(`${base}/dramaboxv2/detail/rahasia-pewaris-restoran?lang=id`, {
          headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
        }),
        fetch(`${base}/genre/romance?lang=id`, {
          headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
        }),
        fetch(`${base}/tag/romance?lang=id`, {
          headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
        }),
      ]);

      assert.equal(detailRes.status, 200);
      const detailHtml = await detailRes.text();
      const ssrTitle = extractTagContent(detailHtml, /<title>([^<]+)<\/title>/i);
      const ssrDesc = extractTagContent(
        detailHtml,
        /<meta\s+name="description"\s+content="([^"]+)"/i
      );
      const ssrKeywords = extractTagContent(
        detailHtml,
        /<meta\s+name="keywords"\s+content="([^"]+)"/i
      );
      const ssrOgImage = extractTagContent(
        detailHtml,
        /<meta\s+property="og:image"\s+content="([^"]+)"/i
      );
      const ssrOgUrl = extractTagContent(
        detailHtml,
        /<meta\s+property="og:url"\s+content="([^"]+)"/i
      );
      const ssrCanonical = extractTagContent(
        detailHtml,
        /<link\s+rel="canonical"\s+href="([^"]+)"/i
      );

      assert.ok(ssrTitle.startsWith('Rahasia Pewaris Restoran'));
      assert.match(ssrTitle, /48 (?:Ep|Episode)/i);
      assert.match(ssrTitle, /Drama Pendek Sub Indo/i);
      assert.ok(ssrDesc.startsWith('Rahasia Pewaris Restoran'));
      assert.match(ssrKeywords, /Sub Indo/i);
      assert.equal(
        ssrCanonical,
        'https://kano-drama.live/dramaboxv2/detail/rahasia-pewaris-restoran'
      );
      assert.equal(ssrOgUrl, ssrCanonical);
      assert.ok(ssrOgImage.includes('rahasia-pewaris.jpg'));
      assert.doesNotMatch(detailHtml, /HouseDrama|house-drama/i);

      const genreHtml = await genreRes.text();
      const tagHtml = await tagRes.text();
      assert.match(
        genreHtml,
        /<meta\s+name="twitter:url"\s+content="https:\/\/kano-drama\.live\/genre\/romance"/i
      );
      assert.match(
        tagHtml,
        /<meta\s+name="twitter:url"\s+content="https:\/\/kano-drama\.live\/tag\/romance"/i
      );
      const genreKeywords = extractTagContent(
        genreHtml,
        /<meta\s+name="keywords"\s+content="([^"]+)"/i
      );
      const tagKeywords = extractTagContent(
        tagHtml,
        /<meta\s+name="keywords"\s+content="([^"]+)"/i
      );
      assert.notEqual(genreKeywords, tagKeywords);
      assert.doesNotMatch(genreHtml, /HouseDrama|house-drama/i);
      assert.doesNotMatch(tagHtml, /HouseDrama|house-drama/i);
    }
  );
});

test('8. Mixed ID+EN keywords & meta on Drama Detail, Home, /genre/* vs /tag/*, and WIB/UTC timezone rules', () => {
  // Compact title gets full bilingual detail keywords under 74 chars without ellipsis
  const compactId = generateMetadata({
    page: 'drama',
    lang: 'id',
    pathname: '/dramaboxv2/detail/kopi-malam',
    title: 'Kopi Malam',
    description: 'Barista muda memikat CEO dingin.',
    providerName: 'DramaBoxV2',
    episodeCount: 40,
    tags: ['Romance', 'CEO'],
    image: 'https://img.kano-drama.live/kopi-malam.jpg',
  });
  assert.ok(compactId.title.startsWith('Kopi Malam'));
  assert.ok(compactId.title.length <= 74);
  assert.ok(!compactId.title.includes('...'));
  assert.match(compactId.title, /Drama Pendek Sub Indo|Full Episode/i);
  assert.match(compactId.description, /nonton online full episode HD di KanoDrama/i);
  assert.ok(compactId.description.length <= 160);
  assert.match(compactId.keywords, /Nonton Kopi Malam Online/i);
  assert.match(compactId.keywords, /Short Drama Sub Indo/i);
  assert.match(compactId.keywords, /Watch Short Drama Online/i);
  assert.match(compactId.keywords, /Drama Pendek Romance Sub Indo/i);
  assert.equal(compactId.twitter.card, 'summary_large_image');
  assert.equal(compactId.twitter.title, compactId.title);
  assert.equal(compactId.twitter.description, compactId.description);
  assert.ok(compactId.twitter.image.includes('kopi-malam.jpg'));

  const compactEn = generateMetadata({
    page: 'drama',
    lang: 'en',
    pathname: '/dramaboxv2/detail/hidden-wife',
    title: 'Hidden Wife',
    description: 'A secret bride enters a billionaire household.',
    providerName: 'DramaBoxV2',
    episodeCount: 52,
    tags: ['Romance'],
    image: 'https://img.kano-drama.live/hidden-wife.jpg',
  });
  assert.ok(compactEn.title.startsWith('Hidden Wife'));
  assert.ok(compactEn.title.length <= 74);
  assert.ok(!compactEn.title.includes('...'));
  assert.match(compactEn.title, /Short Drama/i);
  assert.match(compactEn.description, /Watch full episodes online HD on KanoDrama/i);
  assert.ok(compactEn.description.length <= 160);
  assert.match(compactEn.keywords, /Watch Hidden Wife Online/i);
  assert.match(compactEn.keywords, /Drama Pendek Sub Indo/i);
  assert.match(compactEn.keywords, /Short Drama Full Episode/i);
  assert.equal(compactEn.openGraph.url, 'https://kano-drama.live/dramaboxv2/detail/hidden-wife');

  // Home mixed ID+EN keywords
  const homeId = generateMetadata({ page: 'home', lang: 'id', pathname: '/' });
  const homeEn = generateMetadata({ page: 'home', lang: 'en', pathname: '/' });
  assert.match(homeId.keywords, /Short Drama Sub Indo/i);
  assert.match(homeId.keywords, /Nonton Online Full Episode/i);
  assert.match(homeEn.keywords, /Drama Pendek Sub Indo/i);
  assert.match(homeEn.keywords, /Watch Short Drama Online/i);

  // /genre/* vs /tag/* mixed ID+EN differentiation
  const genreId = resolveProgrammaticLanding('romance', 'genre', undefined, 'id');
  const tagId = resolveProgrammaticLanding('romance', 'tag', undefined, 'id');
  assert.match(genreId.keywords, /katalog utama genre Romance/i);
  assert.match(genreId.keywords, /nonton online drama pendek genre Romance/i);
  assert.match(genreId.keywords, /short drama Romance full episode/i);
  assert.match(tagId.keywords, /tag #Romance/i);
  assert.match(tagId.keywords, /nonton online trope Romance full episode/i);
  assert.match(tagId.keywords, /Romance short drama trope playlist/i);
  assert.notEqual(genreId.title, tagId.title);
  assert.notEqual(genreId.description, tagId.description);

  const genreEn = resolveProgrammaticLanding('revenge', 'genre', undefined, 'en');
  const tagEn = resolveProgrammaticLanding('revenge', 'tag', undefined, 'en');
  assert.match(genreEn.keywords, /Revenge genre directory/i);
  assert.match(genreEn.keywords, /drama pendek genre Revenge sub Indo/i);
  assert.match(tagEn.keywords, /#Revenge tag/i);
  assert.match(tagEn.keywords, /tema drama pendek Revenge sub Indo/i);
  assert.notEqual(genreEn.title, tagEn.title);
  assert.notEqual(genreEn.description, tagEn.description);

  // Canonical timezone check (WIB for id, UTC for en and others)
  const sampleDate = new Date('2026-11-28T10:30:00Z');
  assert.equal(getCanonicalTimeZone('id'), 'Asia/Jakarta');
  assert.equal(getCanonicalTimeZone('en'), 'UTC');
  assert.equal(getCanonicalTimeZone('ja'), 'UTC');
  assert.match(formatCanonicalTime(sampleDate, 'id'), /WIB$/);
  assert.match(formatCanonicalTime(sampleDate, 'en'), /UTC$/);
  assert.match(formatCanonicalTime(sampleDate, 'ja'), /UTC$/);
  assert.match(formatCanonicalDate(sampleDate, 'id'), /2026/);

  // Fallback description (no synopsis) + invalid poster safeguard
  const fallbackId = buildDramaSeoMetadata(
    {
      bookId: '9912',
      title: 'Pewaris Kopi Malam',
      slug: 'pewaris-kopi-malam',
      cover: 'null',
      description: '',
      chapterCount: 68,
      tags: ['Romance'],
      isVip: false,
      provider: 'DramaBoxV2',
    },
    'https://kano-drama.live',
    'id'
  );
  assert.match(fallbackId.description, /^Pewaris Kopi Malam \(68 Episode, Romance\) — Nonton drama pendek.*full episode online.*tanpa iklan/);
  assert.equal(fallbackId.image, 'https://kano-drama.live/og-image.jpg');
});

test('9. Sitemap /sitemap.xml, /sitemaps/v2/static.xml, and /sitemaps/v2/episodes/1.xml respond quickly with valid XML, image metadata, clean canonical URLs, robots rules, and XML 404s', async () => {
  await withTestServer(
    (url) => {
      if (url.includes('/api/dramaboxv2/ranking')) {
        return new Response(
          JSON.stringify({
            books: [
              {
                bookId: '7771',
                bookName: 'Cinta Espresso Tengah Malam',
                cover: 'https://img.kano-drama.live/7771.jpg',
                chapterCount: 55,
              },
              {
                bookId: '7772',
                bookName: 'Cinta Espresso Tengah Malam',
                cover: 'https://img.kano-drama.live/7772.jpg',
                chapterCount: 55,
              },
              {
                bookId: '7773',
                bookName: 'Invalid Legacy HouseDrama',
                cover: 'https://img.kano-drama.live/7773.jpg',
                chapterCount: 20,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/lk21/') || url.includes('/api/lookseries/')) {
        // Simulate upstream 500 error so sitemap must stay fast and resilient
        return new Response(JSON.stringify({ error: 'Upstream unavailable' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
    async (base) => {
      const startMs = Date.now();
      const [indexRes, aliasRes, staticRes, ep1Res, part1Res, pages1Res, robotsRes] =
        await Promise.all([
          fetch(`${base}/sitemap.xml`),
          fetch(`${base}/sitemap_index.xml`),
          fetch(`${base}/sitemaps/v2/static.xml`),
          fetch(`${base}/sitemaps/v2/episodes/1.xml`),
          fetch(`${base}/sitemap-part-1.xml`),
          fetch(`${base}/sitemaps/pages-1.xml`),
          fetch(`${base}/robots.txt`),
        ]);
      const elapsedMs = Date.now() - startMs;
      assert.ok(elapsedMs < 5000, `Sitemap cold response took too long: ${elapsedMs}ms`);

      for (const r of [indexRes, aliasRes, staticRes, ep1Res, part1Res, pages1Res]) {
        assert.equal(r.status, 200);
        assert.match(r.headers.get('content-type') || '', /^application\/xml;\s*charset=utf-8$/i);
        assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
        assert.match(r.headers.get('cache-control') || '', /public,\s*max-age=/i);
      }

      const robotsTxt = await robotsRes.text();
      assert.match(robotsTxt, /Allow:\s*\/sitemaps\//);
      assert.match(robotsTxt, /Sitemap:\s*https:\/\/kano-drama\.live\/sitemap\.xml/);

      const indexXml = await indexRes.text();
      assert.ok(indexXml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
      assert.match(indexXml, /<sitemapindex\s+xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
      assert.match(indexXml, /<loc>https:\/\/kano-drama\.live\/sitemaps\/v2\/static\.xml<\/loc>/);
      assert.match(indexXml, /<loc>https:\/\/kano-drama\.live\/sitemaps\/v2\/episodes\/1\.xml<\/loc>/);
      assert.match(indexXml, /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);
      assert.doesNotMatch(indexXml, /<html|<!doctype/i);

      const staticXml = await staticRes.text();
      assert.ok(staticXml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
      assert.match(staticXml, /<urlset\s+xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
      assert.doesNotMatch(staticXml, /<html|<!doctype/i);
      assert.doesNotMatch(staticXml, /HouseDrama|house-drama|kano-drama\.xyz/i);
      assert.doesNotMatch(staticXml, /\/(?:featured|anime|account|dashboard|watchlist)<\/loc>/i);
      assert.doesNotMatch(staticXml, /\/tag\/series<\/loc>/i);
      assert.ok(staticXml.includes('<loc>https://kano-drama.live/</loc>'));
      assert.ok(staticXml.includes('<loc>https://kano-drama.live/explore</loc>'));
      assert.ok(staticXml.includes('<loc>https://kano-drama.live/movies</loc>'));
      assert.ok(staticXml.includes('<loc>https://kano-drama.live/rewards</loc>'));

      const staticLocs = Array.from(staticXml.matchAll(/<loc>([^<]+)<\/loc>/g)).map((m) => m[1]);
      assert.ok(staticLocs.length >= 20, `Expected core static sitemap entries, got ${staticLocs.length}`);
      assert.equal(new Set(staticLocs).size, staticLocs.length, 'Static sitemap <loc> entries must be unique');
      for (const loc of staticLocs) {
        assert.ok(loc.startsWith('https://kano-drama.live/'), `Unexpected origin in static loc: ${loc}`);
        assert.doesNotMatch(loc, /\s|\?|#/);
      }

      const ep1Xml = await ep1Res.text();
      assert.ok(ep1Xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
      assert.match(ep1Xml, /xmlns:image="http:\/\/www\.google\.com\/schemas\/sitemap-image\/1\.1"/);
      assert.ok(ep1Xml.includes('<image:image>'));
      assert.ok(ep1Xml.includes('<image:loc>https://img.kano-drama.live/7771.jpg</image:loc>'));
      assert.doesNotMatch(ep1Xml, /\/api\/proxy|og-image\.jpg|test-mola-token-seo-audit/i);
      assert.doesNotMatch(ep1Xml, /HouseDrama|house-drama|kano-drama\.xyz/i);
      assert.doesNotMatch(ep1Xml, /-dram-\d+<\/loc>/i);

      const ep1Locs = Array.from(ep1Xml.matchAll(/<loc>([^<]+)<\/loc>/g)).map((m) => m[1]);
      assert.equal(new Set(ep1Locs).size, ep1Locs.length, 'Episode sitemap <loc> entries must be unique');
      assert.ok(
        ep1Locs.includes('https://kano-drama.live/dramaboxv2/detail/cinta-espresso-tengah-malam')
      );
      assert.ok(
        ep1Locs.includes('https://kano-drama.live/dramaboxv2/watch/cinta-espresso-tengah-malam?ep=2')
      );
      assert.equal(
        ep1Locs.includes('https://kano-drama.live/dramaboxv2/watch/cinta-espresso-tengah-malam?ep=1'),
        false,
        'Ep 1 must stay canonicalized to /detail/ and not duplicated as ?ep=1'
      );

      // Legacy compatibility endpoint still works non-destructively
      const part1Xml = await part1Res.text();
      assert.match(part1Xml, /<urlset\s+xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);

      // Second hit should be served immediately from pre-rendered XML cache
      const warmStart = Date.now();
      const warmEp1Res = await fetch(`${base}/sitemaps/v2/episodes/1.xml`);
      assert.equal(warmEp1Res.status, 200);
      assert.ok(Date.now() - warmStart < 500, 'Cached sitemap response should be fast');

      // Invalid sitemap pages must return 404 XML (not HTML) + noindex
      for (const badPath of [
        '/sitemaps/v2/episodes/0.xml',
        '/sitemaps/v2/episodes/999.xml',
        '/sitemaps/v2/episodes/abc.xml',
        '/sitemap-part-0.xml',
        '/sitemap-part-999.xml',
        '/sitemap-part-abc.xml',
      ]) {
        const badRes = await fetch(`${base}${badPath}`);
        assert.equal(badRes.status, 404, `${badPath} should return 404`);
        assert.match(badRes.headers.get('content-type') || '', /^application\/xml;\s*charset=utf-8$/i);
        assert.match(badRes.headers.get('x-robots-tag') || '', /noindex/i);
        const badXml = await badRes.text();
        assert.ok(badXml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
        assert.doesNotMatch(badXml, /<html|<!doctype/i);
      }
    }
  );
});

test('10. Multi-part V2 episode sitemaps paginate large DB catalogs (<= 10,000 URLs & < 45 MB each), emit verified video metadata without token leaks, and reflect live catalog updates', async (t) => {
  const totalMockDramas = 2650;
  const mockCatalogRows = Array.from({ length: totalMockDramas }, (_, idx) => {
    const n = idx + 1;
    return {
      slug: `secret-coffee-contract-${n}`,
      drama_id: String(10000 + n),
      provider: 'DramaBoxV2',
      title: `Secret Coffee Contract ${n}`,
      description: `Episode summary for Secret Coffee Contract ${n}.`,
      cover: `https://img.kano-drama.live/poster-${n}.jpg`,
      chapter_count: 50,
      genres: ['Romance'],
      updated_at: new Date('2026-11-28T05:00:00Z'),
    };
  });
  // Inject a legacy ID-suffixed row that normalizes cleanly
  mockCatalogRows.push({
    slug: 'forbidden-bride-dram-4429',
    drama_id: '4429',
    provider: 'DramaBoxV2',
    title: 'Forbidden Bride',
    description: 'Clean drama after ID strip.',
    cover: 'https://img.kano-drama.live/4429.jpg',
    chapter_count: 42,
    genres: ['Romance'],
    updated_at: new Date('2026-11-28T05:00:00Z'),
  });

  const mockMoviesRows = [
    {
      slug: 'midnight-agent-chronicles-2026',
      title: 'Midnight Agent Chronicles',
      cover: 'https://img.kano-drama.live/movie-agent.jpg',
      synopsis: 'Public embed movie series for video sitemap validation.',
      description: 'Public embed movie series for video sitemap validation.',
      movie_type: 'series',
      updated_at: new Date('2026-11-29T10:00:00Z'),
    },
  ];
  const mockMovieEpisodeRows = [
    {
      slug: 'midnight-agent-chronicles-2026',
      episode_number: 1,
      title: 'Pilot Operation',
      updated_at: new Date('2026-11-29T10:00:00Z'),
    },
    {
      slug: 'midnight-agent-chronicles-2026',
      episode_number: 2,
      title: 'Harbor Extraction',
      updated_at: new Date('2026-11-29T11:00:00Z'),
    },
  ];
  const mockMovieSourceRows = [
    // Valid public player URL -> allowed in <video:video>
    {
      slug: 'midnight-agent-chronicles-2026',
      episode_number: 1,
      embed_url: 'https://player.vimeo.com/video/123456789',
    },
    // Tokenized/secret URL -> MUST NEVER appear in sitemap XML
    {
      slug: 'midnight-agent-chronicles-2026',
      episode_number: 2,
      embed_url: 'https://kano-drama.live/api/stream?st=signed-secret-token&token=supersecret',
    },
  ];

  const mockPool: any = {
    query: async (sql: string) => {
      if (/CREATE TABLE|CREATE INDEX|ALTER TABLE|SELECT 1/i.test(sql)) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }
      if (sql.includes('FROM drama_catalog')) {
        return { rows: mockCatalogRows, rowCount: mockCatalogRows.length };
      }
      if (sql.includes('FROM movie_episodes')) {
        return { rows: mockMovieEpisodeRows, rowCount: mockMovieEpisodeRows.length };
      }
      if (sql.includes('FROM movie_sources')) {
        return { rows: mockMovieSourceRows, rowCount: mockMovieSourceRows.length };
      }
      if (sql.includes('FROM movies')) {
        return { rows: mockMoviesRows, rowCount: mockMoviesRows.length };
      }
      if (sql.includes('FROM home_cache') || sql.includes('FROM api_response_cache')) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  _setDbPoolForTest(mockPool);
  t.after(() => {
    _setDbPoolForTest(null);
  });

  await withTestServer(
    () =>
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    async (base) => {
      const indexRes = await fetch(`${base}/sitemap.xml`);
      assert.equal(indexRes.status, 200);
      assert.match(indexRes.headers.get('content-type') || '', /^application\/xml;\s*charset=utf-8$/i);
      const indexXml = await indexRes.text();

      const indexLocs = Array.from(indexXml.matchAll(/<loc>([^<]+)<\/loc>/g)).map((m) => m[1]);
      assert.equal(
        indexLocs[0],
        'https://kano-drama.live/sitemaps/v2/static.xml',
        'First entry in /sitemap.xml must be /sitemaps/v2/static.xml'
      );
      const episodeLocs = indexLocs.slice(1);
      // 2,650*50 + 42 + 2 = 132,544 URLs -> ceil(132544 / 10000) = 14 episode sitemap files
      assert.equal(episodeLocs.length, 14, `Expected 14 episode sitemap parts, got ${episodeLocs.length}`);
      assert.deepEqual(
        episodeLocs,
        episodeLocs.map((_, i) => `https://kano-drama.live/sitemaps/v2/episodes/${i + 1}.xml`)
      );

      const allEpisodeUrls = new Set<string>();
      let foundMovieVimeoVideoXml = false;

      // Sample first, middle, and last parts + check every part header/size/uniqueness
      const partResults = await Promise.all(
        episodeLocs.map(async (_, idx) => {
          const part = idx + 1;
          const partRes = await fetch(`${base}/sitemaps/v2/episodes/${part}.xml`);
          assert.equal(partRes.status, 200, `episodes/${part}.xml should return 200 OK`);
          assert.match(partRes.headers.get('content-type') || '', /^application\/xml;\s*charset=utf-8$/i);
          const xml = await partRes.text();
          return { part, xml };
        })
      );

      for (const { part, xml } of partResults) {
        assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
        assert.ok(
          Buffer.byteLength(xml, 'utf8') < 45 * 1024 * 1024,
          `episodes/${part}.xml exceeds 45 MB`
        );
        assert.doesNotMatch(xml, /-dram-4429<\/loc>/i);
        assert.doesNotMatch(xml, /HouseDrama|house-drama|kano-drama\.xyz/i);
        assert.doesNotMatch(xml, /signed-secret-token|supersecret|test-mola-token-seo-audit/i);
        assert.doesNotMatch(xml, /\/api\/stream/i);
        // Critical GSC invariant: NEVER emit kano-drama.live HTML landing pages in video:player_loc or video:content_loc
        assert.doesNotMatch(
          xml,
          /<video:(?:player_loc|content_loc)[^>]*>https:\/\/(?:www\.)?kano-drama\.live\//i,
          `Part ${part} must never put kano-drama.live HTML URLs inside video:player_loc or video:content_loc`
        );

        const urls = Array.from(xml.matchAll(/<loc>([^<]+)<\/loc>/g)).map((m) => m[1]);
        const expectedCount: number = part < episodeLocs.length ? 10000 : 2544;
        assert.equal(urls.length, expectedCount, `Part ${part} URL count=${urls.length} expected=${expectedCount}`);
        for (const u of urls) {
          assert.ok(u.startsWith('https://kano-drama.live/'), `Unexpected origin: ${u}`);
          assert.equal(allEpisodeUrls.has(u), false, `Duplicate URL across episode parts: ${u}`);
          allEpisodeUrls.add(u);
        }
        if (xml.includes('<video:video>')) {
          assert.match(xml, /xmlns:video="http:\/\/www\.google\.com\/schemas\/sitemap-video\/1\.1"/);
          const blocks = xml.match(/<url>[\s\S]*?<\/url>/g) || [];
          for (const block of blocks) {
            const locMatch = block.match(/<loc>([^<]+)<\/loc>/);
            const playerMatch = block.match(/<video:player_loc[^>]*>([^<]+)<\/video:player_loc>/);
            const contentMatch = block.match(/<video:content_loc>([^<]+)<\/video:content_loc>/);
            if (locMatch && playerMatch) {
              assert.notEqual(playerMatch[1], locMatch[1], 'video:player_loc must never equal <loc>');
            }
            if (locMatch && contentMatch) {
              assert.notEqual(contentMatch[1], locMatch[1], 'video:content_loc must never equal <loc>');
            }
          }
          if (xml.includes('midnight-agent-chronicles-2026')) {
            assert.ok(
              xml.includes(
                '<video:player_loc allow_embed="yes">https://player.vimeo.com/video/123456789</video:player_loc>'
              ),
              'Verified public movie Ep 1 embed_url must emit Vimeo player_loc with allow_embed="yes"'
            );
            const ep2Block = blocks.find((b) =>
              b.includes('<loc>https://kano-drama.live/movie/watch/midnight-agent-chronicles-2026?ep=2</loc>')
            );
            assert.ok(ep2Block, 'Movie Ep 2 <url> must remain in sitemap');
            assert.equal(
              ep2Block.includes('<video:video>'),
              false,
              'Tokenized movie Ep 2 without a real public video/player URL must omit <video:video> instead of falling back to <loc>'
            );
            assert.ok(
              ep2Block.includes('<image:loc>https://img.kano-drama.live/movie-agent.jpg</image:loc>'),
              'Movie Ep 2 must retain <image:image> even when <video:video> is omitted'
            );
            foundMovieVimeoVideoXml = true;
          }
        }
      }

      assert.equal(foundMovieVimeoVideoXml, true, 'Verified public movie embed_url must emit <video:video>');
      assert.ok(allEpisodeUrls.has('https://kano-drama.live/dramaboxv2/detail/forbidden-bride'));
      assert.ok(allEpisodeUrls.has('https://kano-drama.live/dramaboxv2/watch/forbidden-bride?ep=42'));
      assert.ok(allEpisodeUrls.has('https://kano-drama.live/movie/detail/midnight-agent-chronicles-2026'));
      assert.ok(allEpisodeUrls.has('https://kano-drama.live/movie/watch/midnight-agent-chronicles-2026?ep=2'));
      assert.ok(allEpisodeUrls.size >= 132000, `Expected >= 132,000 episode+detail URLs, got ${allEpisodeUrls.size}`);

      // Next out-of-range part must return 404 XML
      const overflowRes = await fetch(`${base}/sitemaps/v2/episodes/${episodeLocs.length + 1}.xml`);
      assert.equal(overflowRes.status, 404);
      assert.match(overflowRes.headers.get('content-type') || '', /^application\/xml;\s*charset=utf-8$/i);

      // Adding an episode and marking a movie unavailable must immediately reflect after cache clear
      mockMovieEpisodeRows.push({
        slug: 'midnight-agent-chronicles-2026',
        episode_number: 3,
        title: 'Final Extraction',
        updated_at: new Date('2026-11-30T01:00:00Z'),
      });
      await clearHomeCatalogCache({ includeApiFeedCache: false });
      const lastPartAfterAdd = await fetch(`${base}/sitemaps/v2/episodes/${episodeLocs.length}.xml`).then((r) =>
        r.text()
      );
      assert.ok(
        lastPartAfterAdd.includes(
          'https://kano-drama.live/movie/watch/midnight-agent-chronicles-2026?ep=3'
        )
      );

      // Remove movie (simulate deletion/disablement)
      mockMoviesRows.length = 0;
      await clearHomeCatalogCache({ includeApiFeedCache: false });
      const lastPartAfterDelete = await fetch(
        `${base}/sitemaps/v2/episodes/${episodeLocs.length}.xml`
      ).then((r) => r.text());
      assert.equal(
        lastPartAfterDelete.includes('midnight-agent-chronicles-2026'),
        false,
        'Disabled/deleted movie must not remain in sitemap'
      );
    }
  );
});

test('11. Video Sitemap emits compliant tags only for real external player_loc or public content_loc (.mp4/.m3u8), never uses landing pages/<loc>, recovers SSR synopses + MeloLoV2 HEIC thumbnails, and rejects fake/tokenized/boilerplate entries', async (t) => {
  // Unit checks for resolveCompliantVideoMeta (both content_loc + external player_loc preserved when both valid)
  assert.deepEqual(
    resolveCompliantVideoMeta({
      rawContentUrl: 'https://cdn.example.com/videos/ep1.mp4',
      rawEmbedOrVideoUrl: 'https://player.vimeo.com/video/987654321',
      pageLoc: 'https://kano-drama.live/dramaboxv2/detail/coffee-vow',
      thumbnailLoc: 'https://img.kano-drama.live/coffee-vow.jpg',
      title: 'Coffee Vow Episode 1',
      description: 'Episode 1 - Coffee Vow. A barista uncovers a hidden family heir contract.',
      publicationDate: '2026-10-24T19:09:29+07:00',
    }),
    {
      thumbnailLoc: 'https://img.kano-drama.live/coffee-vow.jpg',
      title: 'Coffee Vow Episode 1',
      description: 'Episode 1 - Coffee Vow. A barista uncovers a hidden family heir contract.',
      contentLoc: 'https://cdn.example.com/videos/ep1.mp4',
      playerLoc: 'https://player.vimeo.com/video/987654321',
      publicationDate: '2026-10-24T19:09:29+07:00',
    }
  );

  // Clean public HLS .m3u8 is accepted as content_loc; own-origin HTML watch page is rejected (never emitted as player_loc)
  const cleanHlsOnly = resolveCompliantVideoMeta({
    rawContentUrl: 'https://cdn.example.com/videos/ep3.m3u8',
    rawEmbedOrVideoUrl: 'https://kano-drama.live/dramaboxv2/watch/coffee-vow?ep=3',
    pageLoc: 'https://kano-drama.live/dramaboxv2/watch/coffee-vow?ep=3',
    thumbnailLoc: 'https://img.kano-drama.live/coffee-vow.jpg',
    title: 'Coffee Vow Episode 3',
    description: 'Episode 3 - Coffee Vow. The contract leads to a midnight boardroom showdown.',
    publicationDate: '2026-11-29',
  });
  assert.equal(cleanHlsOnly?.contentLoc, 'https://cdn.example.com/videos/ep3.m3u8');
  assert.equal(cleanHlsOnly?.playerLoc, undefined);

  // Strict rejections: KanoDrama HTML /watch/ & /detail/ & /embed/, pageLoc == playerLoc, boilerplate, poster, tokenized, private host, header-gated CDNs
  assert.equal(
    resolveCompliantVideoMeta({
      rawEmbedOrVideoUrl: 'https://kano-drama.live/dramaboxv2/watch/coffee-vow?ep=2',
      pageLoc: 'https://kano-drama.live/dramaboxv2/watch/coffee-vow?ep=2',
      thumbnailLoc: 'https://img.kano-drama.live/coffee-vow.jpg',
      title: 'Coffee Vow Episode 2',
      description: 'Real drama synopsis about a coffee empire.',
      publicationDate: '2026-11-29',
    }),
    null
  );
  assert.equal(
    resolveCompliantVideoMeta({
      rawEmbedOrVideoUrl: 'https://kano-drama.live/dramaboxv2/watch/coffee-vow',
      pageLoc: 'https://kano-drama.live/dramaboxv2/detail/coffee-vow',
      thumbnailLoc: 'https://img.kano-drama.live/coffee-vow.jpg',
      title: 'Coffee Vow Episode 1',
      description: 'Real drama synopsis about a coffee empire.',
      publicationDate: '2026-11-29',
    }),
    null
  );
  assert.equal(
    resolveCompliantVideoMeta({
      rawEmbedOrVideoUrl: 'https://kano-drama.live/dramaboxv2/detail/coffee-vow',
      thumbnailLoc: 'https://img.kano-drama.live/coffee-vow.jpg',
      title: 'Coffee Vow',
      description: 'Real drama synopsis about a coffee empire.',
      publicationDate: '2026-11-29',
    }),
    null
  );
  assert.equal(
    resolveCompliantVideoMeta({
      rawEmbedOrVideoUrl: 'https://kano-drama.live/dramaboxv2/embed/coffee-vow',
      thumbnailLoc: 'https://img.kano-drama.live/coffee-vow.jpg',
      title: 'Coffee Vow',
      description: 'Real drama synopsis about a coffee empire.',
      publicationDate: '2026-11-29',
    }),
    null
  );
  assert.equal(
    resolveCompliantVideoMeta({
      rawEmbedOrVideoUrl: 'https://player.example.com/watch/123',
      pageLoc: 'https://player.example.com/watch/123',
      thumbnailLoc: 'https://img.kano-drama.live/coffee-vow.jpg',
      title: 'Coffee Vow',
      description: 'Real drama synopsis about a coffee empire.',
      publicationDate: '2026-11-29',
    }),
    null
  );
  assert.equal(
    resolveCompliantVideoMeta({
      rawContentUrl: 'https://img.example.com/poster.jpg',
      thumbnailLoc: 'https://img.kano-drama.live/coffee-vow.jpg',
      title: 'Coffee Vow',
      description: 'Real drama synopsis about a coffee empire.',
      publicationDate: '2026-11-29',
    }),
    null
  );
  assert.equal(
    resolveCompliantVideoMeta({
      rawContentUrl: 'https://cdn.example.com/ep1.m3u8?wsSecret=abc&wsTime=179999',
      thumbnailLoc: 'https://img.kano-drama.live/coffee-vow.jpg',
      title: 'Coffee Vow',
      description: 'Real drama synopsis about a coffee empire.',
      publicationDate: '2026-11-29',
    }),
    null
  );
  assert.equal(
    resolveCompliantVideoMeta({
      rawEmbedOrVideoUrl: 'https://cdn.example.com/ep1.mp4?Expires=1799999&Signature=abc123',
      thumbnailLoc: 'https://img.kano-drama.live/coffee-vow.jpg',
      title: 'Coffee Vow',
      description: 'Real drama synopsis about a coffee empire.',
      publicationDate: '2026-11-29',
    }),
    null
  );
  assert.equal(
    resolveCompliantVideoMeta({
      rawContentUrl: 'https://video.cdreader.com/ep1.mp4',
      thumbnailLoc: 'https://img.kano-drama.live/coffee-vow.jpg',
      title: 'Coffee Vow',
      description: 'Real drama synopsis about a coffee empire.',
      publicationDate: '2026-11-29',
    }),
    null
  );
  assert.equal(
    resolveCompliantVideoMeta({
      rawEmbedOrVideoUrl: 'https://127.0.0.1/watch/coffee-vow',
      thumbnailLoc: 'https://img.kano-drama.live/coffee-vow.jpg',
      title: 'Coffee Vow',
      description: 'Real drama synopsis about a coffee empire.',
      publicationDate: '2026-11-29',
    }),
    null
  );
  assert.equal(
    resolveCompliantVideoMeta({
      rawContentUrl: 'https://cdn.example.com/videos/ep1.mp4',
      thumbnailLoc: 'https://img.kano-drama.live/coffee-vow.jpg',
      title: 'Coffee Vow Episode 1',
      description: 'Watch free Coffee Vow in vertical HD theater mode on KanoDrama.',
      publicationDate: '2026-11-29',
    }),
    null
  );

  const longSynopsis =
    'Seven years ago, a fearless barista uncovered an encrypted ledger hidden inside the roastery vault while fighting to save her late grandfather’s historic coffee house from hostile corporate raiders. Despite betrayal from her closest business partner, she rebuilt every supplier relationship from scratch across three continents and forged a secret alliance with the heir of a rival conglomerate until every truth was finally revealed in court.';
  assert.ok(longSynopsis.length > 410, 'Test synopsis must exceed 400 chars to verify no excessive truncation');

  const mockCatalogRows = [
    {
      slug: 'coffee-vow',
      drama_id: '7701',
      provider: 'DramaBoxV2',
      title: 'Coffee Vow',
      description: longSynopsis,
      cover: 'https://img.kano-drama.live/7701.jpg',
      chapter_count: 3,
      genres: ['Romance'],
      updated_at: new Date('2026-11-29T08:00:00Z'),
    },
    {
      slug: 'silent-no-synopsis',
      drama_id: '7702',
      provider: 'NetShort',
      title: 'Silent No Synopsis',
      description: '',
      cover: 'https://img.kano-drama.live/7702.jpg',
      chapter_count: 2,
      genres: ['Drama'],
      updated_at: new Date('2026-11-29T08:00:00Z'),
    },
    {
      slug: 'boilerplate-only-drama',
      drama_id: '7703',
      provider: 'DramaBoxV2',
      title: 'Boilerplate Only Drama',
      description: 'Watch free Boilerplate Only Drama in vertical HD theater mode on KanoDrama.',
      cover: 'https://img.kano-drama.live/7703.jpg',
      chapter_count: 2,
      genres: ['Drama'],
      updated_at: new Date('2026-11-29T08:00:00Z'),
    },
    {
      // ReelShortV2 row whose catalog feed lacked synopsis, recovered from ssr:drama:* cache
      slug: 'uncle-william-promise',
      drama_id: '7704',
      provider: 'ReelShortV2',
      title: 'Uncle William Promise',
      description: '',
      cover: 'https://img.kano-drama.live/7704.jpg',
      chapter_count: 2,
      genres: ['Billionaire'],
      updated_at: new Date('2026-11-29T08:00:00Z'),
    },
    {
      // MeloLoV2 row with HEIC ByteDance CDN poster wrapped in /api/proxy & boilerplate catalog desc
      slug: 'from-penny-to-heir',
      drama_id: '7705',
      provider: 'MeloLoV2',
      title: 'From Penny To Heir',
      description: 'Watch free From Penny To Heir in vertical HD theater mode on KanoDrama.',
      cover:
        '/api/proxy?url=https%3A%2F%2Fp16-novel-sign.fizzopic.org%2Fnovel-images%2Fposter7705.heic%3Frk3s%3D253f70db%26x-expires%3D1797812125%26x-signature%3DQW0T%252FsIg%253D',
      chapter_count: 2,
      genres: ['Revenge'],
      updated_at: new Date('2026-11-29T08:00:00Z'),
    },
  ];

  const mockApiCacheRows = [
    {
      cache_key: 'ssr:drama:DramaBoxV2:7701',
      payload_json: JSON.stringify({
        episodes: [
          {
            episodeNumber: 1,
            title: 'The Secret Espresso',
            mp4Url: 'https://cdn.public-drama.live/7701/ep1.mp4',
          },
          {
            episodeNumber: 2,
            title: 'Midnight Contract',
            mp4Url: 'https://cdn.public-drama.live/7701/ep2.mp4?token=secret-signed',
          },
          {
            episodeNumber: 3,
            title: 'Episode 3',
            mp4Url: 'https://cdn.public-drama.live/7701/ep3.m3u8',
          },
        ],
      }),
      updated_at: new Date('2026-11-29T09:00:00Z').getTime(),
    },
    {
      cache_key: 'ssr:drama:ReelShortV2:7704',
      payload_json: JSON.stringify({
        drama: {
          bookId: '7704',
          title: 'Uncle William Promise',
          description:
            'After saving powerful businessman William from a near-fatal crash, she enters a secret one-year marriage contract to protect her grandmother.',
        },
        episodes: [{ episodeNumber: 1, title: 'EP 1' }, { episodeNumber: 2, title: 'EP 2' }],
      }),
      updated_at: new Date('2026-11-29T09:00:00Z').getTime(),
    },
    {
      cache_key: 'mola:/melolo/detail?book_id=7705&lang=en',
      payload_json: JSON.stringify({
        data: {
          book_id: '7705',
          title: 'From Penny To Heir',
          introduction:
            'Humiliated with a single penny at a diner, Jake returns five years later as the mysterious chair of the city grand chamber.',
        },
      }),
      updated_at: new Date('2026-11-29T09:00:00Z').getTime(),
    },
  ];

  const mockPool: any = {
    query: async (sql: string) => {
      if (/CREATE TABLE|CREATE INDEX|ALTER TABLE|SELECT 1/i.test(sql)) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }
      if (sql.includes('FROM drama_catalog')) {
        return { rows: mockCatalogRows, rowCount: mockCatalogRows.length };
      }
      if (sql.includes('FROM api_response_cache')) {
        return { rows: mockApiCacheRows, rowCount: mockApiCacheRows.length };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  _setDbPoolForTest(mockPool);
  t.after(() => {
    _setDbPoolForTest(null);
  });

  await withTestServer(
    () =>
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    async (base) => {
      await clearHomeCatalogCache({ includeApiFeedCache: false });
      const res = await fetch(`${base}/sitemaps/v2/episodes/1.xml`);
      assert.equal(res.status, 200);
      const xml = await res.text();

      assert.match(xml, /xmlns:video="http:\/\/www\.google\.com\/schemas\/sitemap-video\/1\.1"/);
      assert.doesNotMatch(xml, /secret-signed/i);
      assert.doesNotMatch(xml, /\/api\/proxy/i);
      assert.doesNotMatch(
        xml,
        /<video:(?:player_loc|content_loc)[^>]*>https:\/\/(?:www\.)?kano-drama\.live\//i,
        'Must NEVER emit kano-drama.live HTML URLs inside video:player_loc or video:content_loc'
      );

      // Parse per-<url> blocks
      const blocks = xml.match(/<url>[\s\S]*?<\/url>/g) || [];
      assert.equal(blocks.length, 11, 'Should include all 3 + 2 + 2 + 2 + 2 canonical URLs');

      const findBlock = (loc: string) =>
        blocks.find((b) => b.includes(`<loc>${loc}</loc>`)) || '';

      const coffeeEp1 = findBlock('https://kano-drama.live/dramaboxv2/detail/coffee-vow');
      assert.ok(coffeeEp1.includes('<video:video>'), 'Coffee Vow Ep 1 with verified public .mp4 must emit <video:video>');
      assert.ok(coffeeEp1.includes('<lastmod>2026-11-29T16:00:00+07:00</lastmod>'));
      assert.ok(coffeeEp1.includes('<changefreq>weekly</changefreq>'));
      assert.ok(coffeeEp1.includes('<priority>0.6</priority>'));
      assert.ok(coffeeEp1.includes('<image:title>Coffee Vow</image:title>'));
      assert.ok(
        coffeeEp1.includes('finally revealed in court.</image:caption>'),
        'image:caption must preserve full >400-char synopsis without excessive truncation'
      );
      assert.ok(coffeeEp1.includes('<video:thumbnail_loc>https://img.kano-drama.live/7701.jpg</video:thumbnail_loc>'));
      assert.ok(coffeeEp1.includes('<video:title>Coffee Vow Episode 1</video:title>'));
      assert.ok(coffeeEp1.includes('<video:description>Episode 1 - Coffee Vow. Seven years ago,'));
      assert.ok(
        coffeeEp1.includes('<video:content_loc>https://cdn.public-drama.live/7701/ep1.mp4</video:content_loc>')
      );
      assert.equal(coffeeEp1.includes('<video:player_loc'), false);
      assert.ok(coffeeEp1.includes('<video:publication_date>2026-11-29T16:00:00+07:00</video:publication_date>'));

      const coffeeEp2 = findBlock('https://kano-drama.live/dramaboxv2/watch/coffee-vow?ep=2');
      assert.ok(coffeeEp2.length > 0, 'Coffee Vow Ep 2 <url> must remain in sitemap');
      assert.equal(
        coffeeEp2.includes('<video:video>'),
        false,
        'Tokenized ep2.mp4?token=... without external player must omit <video:video> instead of falling back to <loc>'
      );
      assert.ok(coffeeEp2.includes('<changefreq>weekly</changefreq>'));
      assert.ok(coffeeEp2.includes('<priority>0.6</priority>'));
      assert.ok(coffeeEp2.includes('<image:title>Coffee Vow</image:title>'), 'image:title on Ep 2 must match drama title');
      assert.equal(coffeeEp2.includes('<video:content_loc>'), false);
      assert.equal(coffeeEp2.includes('<video:player_loc'), false);

      const coffeeEp3 = findBlock('https://kano-drama.live/dramaboxv2/watch/coffee-vow?ep=3');
      assert.ok(coffeeEp3.includes('<video:video>'), 'Coffee Vow Ep 3 with clean public .m3u8 must emit <video:video>');
      assert.ok(coffeeEp3.includes('<video:title>Coffee Vow Episode 3</video:title>'));
      assert.ok(coffeeEp3.includes('<video:description>Episode 3 - Coffee Vow. Seven years ago,'));
      assert.ok(
        coffeeEp3.includes('<video:content_loc>https://cdn.public-drama.live/7701/ep3.m3u8</video:content_loc>')
      );
      assert.equal(coffeeEp3.includes('<video:player_loc'), false);
      assert.ok(coffeeEp3.includes('finally revealed in court.</video:description>'));
      assert.ok(coffeeEp3.includes('<video:publication_date>2026-11-29T16:00:00+07:00</video:publication_date>'));

      // ReelShortV2 drama without real video/player URLs still recovers SSR synopsis in <image:caption> and omits fake <video:video>
      const reelEp2 = findBlock('https://kano-drama.live/reelshortv2/watch/uncle-william-promise?ep=2');
      assert.ok(reelEp2.length > 0);
      assert.equal(
        reelEp2.includes('<video:video>'),
        false,
        'ReelShortV2 Ep 2 without real video/player URL must omit <video:video> (never emit <loc> as player_loc)'
      );
      assert.ok(reelEp2.includes('After saving powerful businessman William'));

      // MeloLoV2 drama with HEIC poster + mola:/melolo/detail synopsis emits direct unproxied CDN <image:loc> without fake <video:video>
      const meloloEp2 = findBlock('https://kano-drama.live/melolov2/watch/from-penny-to-heir?ep=2');
      assert.ok(meloloEp2.length > 0);
      assert.equal(meloloEp2.includes('/api/og?url='), false, 'Should NOT wrap direct HTTPS poster in /api/og?url=');
      assert.ok(
        meloloEp2.includes('<image:loc>https://p16-novel-sign.fizzopic.org/novel-images/poster7705.heic?'),
        'MeloLoV2 cover should emit direct unproxied original CDN URL'
      );
      assert.ok(meloloEp2.includes('mysterious chair of the city grand chamber.'));
      assert.equal(
        meloloEp2.includes('<video:video>'),
        false,
        'MeloLoV2 Ep 2 without real video/player URL must omit <video:video> (never emit <loc> as player_loc)'
      );

      // Missing synopsis or boilerplate-only synopsis MUST stay in <url> sitemap WITHOUT fake <video:video>
      const silentEp1 = findBlock('https://kano-drama.live/netshort/detail/silent-no-synopsis');
      const silentEp2 = findBlock('https://kano-drama.live/netshort/watch/silent-no-synopsis?ep=2');
      assert.ok(silentEp1.length > 0 && silentEp2.length > 0);
      assert.equal(silentEp1.includes('<video:video>'), false, 'Drama without synopsis must NOT get fake <video:video>');
      assert.equal(silentEp2.includes('<video:video>'), false);

      const boilerplateEp1 = findBlock('https://kano-drama.live/dramaboxv2/detail/boilerplate-only-drama');
      const boilerplateEp2 = findBlock('https://kano-drama.live/dramaboxv2/watch/boilerplate-only-drama?ep=2');
      assert.ok(boilerplateEp1.length > 0 && boilerplateEp2.length > 0);
      assert.equal(boilerplateEp1.includes('<video:video>'), false, 'Drama with generic boilerplate description must NOT get fake <video:video>');
      assert.equal(boilerplateEp2.includes('<video:video>'), false);
    }
  );
});

test('12. Large 144-part catalog (1,437,500 URLs @ 10,000/file) serves /sitemap.xml and all 144 child sitemaps with HTTP 200 valid XML, remainder on last page, identical Googlebot/browser output, zero duplicates, and immunity to DB-timeout cache poisoning', async (t) => {
  // 2,875 dramas * 500 episodes = 1,437,500 URLs -> Math.ceil(1,437,500 / 10,000) = 144 episode child sitemaps
  // Parts 1..143 have 10,000 URLs each; part 144 has the remaining 7,500 URLs
  const totalDramas = 2875;
  const mockCatalogRows = Array.from({ length: totalDramas }, (_, idx) => {
    const n = idx + 1;
    return {
      slug: `mega-catalog-series-${n}`,
      drama_id: String(200000 + n),
      provider: n % 2 === 0 ? 'NetShort' : 'DramaBoxV2',
      title: `Mega Catalog Series ${n}`,
      description: `Complete drama series ${n} synopsis for large sitemap verification.`,
      cover: `https://img.kano-drama.live/mega-${n}.jpg`,
      chapter_count: 500,
      genres: ['Romance'],
      updated_at: new Date('2026-12-01T08:00:00Z'),
    };
  });

  let simulateCatalogDbError = false;
  const mockPool: any = {
    query: async (sql: string) => {
      if (/CREATE TABLE|CREATE INDEX|ALTER TABLE|SELECT 1/i.test(sql)) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }
      if (sql.includes('FROM drama_catalog')) {
        if (simulateCatalogDbError) {
          throw new Error('Simulated slow PostgreSQL timeout');
        }
        return { rows: mockCatalogRows, rowCount: mockCatalogRows.length };
      }
      if (sql.includes('FROM home_cache') || sql.includes('FROM api_response_cache')) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  _setDbPoolForTest(mockPool);
  t.after(() => {
    _setDbPoolForTest(null);
  });

  await withTestServer(
    () =>
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    async (base) => {
      await clearHomeCatalogCache({ includeApiFeedCache: false });

      const browserIndexRes = await fetch(`${base}/sitemap.xml`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0' },
      });
      const googlebotIndexRes = await fetch(`${base}/sitemap.xml`, {
        headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
      });

      assert.equal(browserIndexRes.status, 200);
      assert.equal(googlebotIndexRes.status, 200);
      assert.match(googlebotIndexRes.headers.get('content-type') || '', /^application\/xml;\s*charset=utf-8$/i);
      assert.match(googlebotIndexRes.headers.get('etag') || '', /10000/);

      const browserIndexXml = await browserIndexRes.text();
      const googlebotIndexXml = await googlebotIndexRes.text();
      assert.equal(
        googlebotIndexXml,
        browserIndexXml,
        'Googlebot and browsers must receive byte-identical /sitemap.xml'
      );

      const indexLocs = Array.from(googlebotIndexXml.matchAll(/<loc>([^<]+)<\/loc>/g)).map((m) => m[1]);
      assert.equal(indexLocs[0], 'https://kano-drama.live/sitemaps/v2/static.xml');
      const episodeLocs = indexLocs.slice(1);
      assert.equal(episodeLocs.length, 144, 'Expected exactly 144 episode child sitemaps');
      assert.equal(
        episodeLocs[0],
        'https://kano-drama.live/sitemaps/v2/episodes/1.xml'
      );
      assert.equal(
        episodeLocs[71],
        'https://kano-drama.live/sitemaps/v2/episodes/72.xml'
      );
      assert.equal(
        episodeLocs[143],
        'https://kano-drama.live/sitemaps/v2/episodes/144.xml'
      );
      assert.equal(
        googlebotIndexXml.includes('/sitemaps/v2/episodes/145.xml'),
        false,
        'Index must not include old/out-of-range sitemap 145.xml'
      );
      assert.equal(
        googlebotIndexXml.includes('/sitemaps/v2/episodes/575.xml'),
        false,
        'Index must not include old 575-part sitemap URLs'
      );

      // Verify static.xml + ALL 144 episode sitemaps (including first, middle, last) return 200 valid XML with exact pagination & unique URLs
      const staticRes = await fetch(`${base}/sitemaps/v2/static.xml`, {
        headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
      });
      assert.equal(staticRes.status, 200);
      assert.match(staticRes.headers.get('content-type') || '', /^application\/xml/i);
      const staticXml = await staticRes.text();
      assert.ok(staticXml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
      assert.match(staticXml, /<urlset\b/);
      assert.match(staticXml, /<\/urlset>\s*$/);

      const allUniqueEpisodeUrls = new Set<string>();
      for (let batchStart = 1; batchStart <= 144; batchStart += 24) {
        const batchEnd = Math.min(144, batchStart + 23);
        const batch = [];
        for (let p = batchStart; p <= batchEnd; p++) {
          batch.push(
            fetch(`${base}/sitemaps/v2/episodes/${p}.xml`, {
              headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
            }).then(async (r) => ({
              p,
              status: r.status,
              ct: r.headers.get('content-type') || '',
              etag: r.headers.get('etag') || '',
              xml: await r.text(),
            }))
          );
        }
        const results = await Promise.all(batch);
        for (const item of results) {
          assert.equal(item.status, 200, `Child sitemap ${item.p}.xml returned ${item.status}`);
          assert.match(item.ct, /^application\/xml;\s*charset=utf-8$/i);
          assert.match(item.etag, /10000/);
          assert.ok(item.xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
          assert.match(item.xml, /<urlset\b/);
          assert.match(item.xml, /<\/urlset>\s*$/);
          assert.ok(
            Buffer.byteLength(item.xml, 'utf8') < 45 * 1024 * 1024,
            `Part ${item.p}.xml exceeds 45 MB`
          );
          assert.doesNotMatch(item.xml, /<html|<!doctype/i);
          const locs = Array.from(item.xml.matchAll(/<loc>([^<]+)<\/loc>/g)).map((m) => m[1]);
          const expectedCount: number = item.p < 144 ? 10000 : 7500;
          assert.equal(locs.length, expectedCount, `Part ${item.p}.xml should have ${expectedCount} URLs`);
          for (const loc of locs) {
            assert.equal(allUniqueEpisodeUrls.has(loc), false, `Duplicate URL ${loc} in part ${item.p}`);
            allUniqueEpisodeUrls.add(loc);
          }
        }
      }
      assert.equal(allUniqueEpisodeUrls.size, 1_437_500);

      // Part 145 and legacy part 575 must return XML 404
      for (const oldPage of [145, 575]) {
        const overflowRes = await fetch(`${base}/sitemaps/v2/episodes/${oldPage}.xml`);
        assert.equal(overflowRes.status, 404, `episodes/${oldPage}.xml must return 404`);
        assert.match(overflowRes.headers.get('content-type') || '', /^application\/xml/i);
        const overflowXml = await overflowRes.text();
        assert.doesNotMatch(overflowXml, /<html|<!doctype/i);
      }

      // Even if catalog version bumps while PostgreSQL subsequently fails/times out,
      // the full 144-part sitemap cache must NOT be replaced by a degraded partial fallback!
      simulateCatalogDbError = true;
      await clearHomeCatalogCache({ includeApiFeedCache: false });
      const indexAfterTransientDbErr = await fetch(`${base}/sitemap.xml`, {
        headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
      });
      assert.equal(indexAfterTransientDbErr.status, 200);
      const degradedCheckXml = await indexAfterTransientDbErr.text();
      assert.ok(
        degradedCheckXml.includes('/sitemaps/v2/episodes/144.xml'),
        'Healthy 144-part sitemap cache must survive transient catalog DB failures without downgrading'
      );
      const ep144AfterErr = await fetch(`${base}/sitemaps/v2/episodes/144.xml`, {
        headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
      });
      assert.equal(ep144AfterErr.status, 200);
    }
  );
});

test('13. Full SEO Audit Fixes: robots.txt allows catalog APIs, /trending & section routes render SSR items without Soft 404, sitemap canonical lock prevents 301->404 drift, sparse tag/provider fall back cleanly, and unverified LK21 entries stay out of sitemap', async (t) => {
  const mockCatalogRows = [
    {
      slug: 'meraih-mentari',
      drama_id: 'vel-9981',
      provider: 'Velolo',
      title: 'Meraih Mentari',
      description: 'Kisah perjuangan cinta dan keluarga meraih matahari baru.',
      cover: 'https://img.kano-drama.live/vel-9981.jpg',
      chapter_count: 10,
      genres: ['Romance', 'Family'],
      status: 'Completed',
      rating: 4.9,
      popularity_score: 9200,
      updated_at: new Date('2026-12-01T10:00:00Z'),
      drama_json: {
        bookId: 'vel-9981',
        title: 'Meraih Mentari',
        slug: 'meraih-mentari',
        cover: 'https://img.kano-drama.live/vel-9981.jpg',
        description: 'Kisah perjuangan cinta dan keluarga meraih matahari baru.',
        chapterCount: 10,
        tags: ['Romance', 'Family'],
        isVip: false,
        provider: 'Velolo',
      },
    },
    {
      slug: 'hidden-billionaire-vow',
      drama_id: 'db-5501',
      provider: 'DramaBoxV2',
      title: 'Hidden Billionaire Vow',
      description: 'A secret billionaire protects his contract bride in the city.',
      cover: 'https://img.kano-drama.live/db-5501.jpg',
      chapter_count: 15,
      genres: ['CEO', 'Romance'],
      status: 'Completed',
      rating: 4.8,
      popularity_score: 8900,
      updated_at: new Date('2026-12-01T09:00:00Z'),
      drama_json: {
        bookId: 'db-5501',
        title: 'Hidden Billionaire Vow',
        slug: 'hidden-billionaire-vow',
        cover: 'https://img.kano-drama.live/db-5501.jpg',
        description: 'A secret billionaire protects his contract bride in the city.',
        chapterCount: 15,
        tags: ['CEO', 'Romance'],
        isVip: true,
        provider: 'DramaBoxV2',
      },
    },
  ];

  const mockMovieRows = [
    {
      slug: 'verified-cinema-hit-2025',
      title: 'Verified Cinema Hit (2025)',
      synopsis: 'Verified movie with full detail metadata.',
      cover: 'https://img.kano-drama.live/verified-movie.jpg',
      cover_hz: '',
      poster: 'https://img.kano-drama.live/verified-movie.jpg',
      movie_type: 'movie',
      genres: ['Action'],
      detail_verified: true,
      popularity_score: 7000,
      director: 'Jane Doe',
      actors: ['Actor One'],
      providers_json: [{ name: 'Server 1', url: 'https://embed.example/1' }],
      updated_at: new Date('2026-12-01T08:00:00Z'),
    },
    {
      slug: 'ls-777123-lookseries-hit',
      title: 'LookSeries Hit',
      synopsis: 'Verified LookSeries show.',
      cover: 'https://img.kano-drama.live/ls-hit.jpg',
      cover_hz: '',
      poster: 'https://img.kano-drama.live/ls-hit.jpg',
      movie_type: 'series',
      genres: ['Drama'],
      detail_verified: false,
      popularity_score: 3000,
      director: '',
      actors: [],
      providers_json: [],
      updated_at: new Date('2026-12-01T07:00:00Z'),
    },
    {
      slug: 'unverified-broken-lk21-feed-2024',
      title: 'Unverified Broken LK21 Feed',
      synopsis: '',
      cover: 'https://img.kano-drama.live/broken-lk21.jpg',
      cover_hz: '',
      poster: 'https://img.kano-drama.live/broken-lk21.jpg',
      movie_type: 'movie',
      genres: ['Action'],
      detail_verified: false,
      popularity_score: 5000,
      director: '',
      actors: [],
      providers_json: [],
      updated_at: new Date('2026-12-01T06:00:00Z'),
    },
  ];

  const mockPool: any = {
    query: async (sql: string, params?: unknown[]) => {
      if (/CREATE TABLE|CREATE INDEX|ALTER TABLE|SELECT 1/i.test(sql)) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }
      if (sql.includes('FROM drama_catalog')) {
        if (sql.includes('WHERE (LOWER(slug) = ANY($1::text[]) OR drama_id = $2)')) {
          const candidates = Array.isArray(params?.[0])
            ? (params[0] as string[]).map((s) => String(s).toLowerCase())
            : [];
          const dramaId = String(params?.[1] || '');
          const found = mockCatalogRows.filter(
            (r) => candidates.includes(r.slug.toLowerCase()) || r.drama_id === dramaId
          );
          return { rows: found, rowCount: found.length };
        }
        if (sql.includes('COUNT(*) OVER()::text AS total_count')) {
          const hasProviderOrGenreFilter =
            sql.includes('LOWER(provider) = LOWER') ||
            sql.includes('unNest(genres)') ||
            sql.includes('unnest(genres)') ||
            sql.includes('ILIKE');
          // Simulate zero results for obscure provider / obscure keyword so server fallbacks are exercised
          const paramValues = (params || []).map((v) => String(v).toLowerCase());
          if (
            hasProviderOrGenreFilter &&
            paramValues.some((v) => v.includes('dynastyshorts') || v.includes('age gap'))
          ) {
            return { rows: [], rowCount: 0 };
          }
          const rows = mockCatalogRows.map((r) => ({
            ...r,
            total_count: String(mockCatalogRows.length),
          }));
          return { rows, rowCount: rows.length };
        }
        return { rows: mockCatalogRows, rowCount: mockCatalogRows.length };
      }
      if (sql.includes('FROM movies')) {
        const filtered = mockMovieRows.filter((m) => {
          if (sql.includes('detail_verified = TRUE')) {
            return (
              m.detail_verified ||
              m.slug.toLowerCase().startsWith('ls-') ||
              Boolean(m.director) ||
              m.actors.length > 0 ||
              m.providers_json.length > 0
            );
          }
          return true;
        });
        return { rows: filtered, rowCount: filtered.length };
      }
      if (sql.includes('FROM home_cache') || sql.includes('FROM api_response_cache')) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  _setDbPoolForTest(mockPool);
  t.after(() => {
    _setDbPoolForTest(null);
  });

  await withTestServer(
    (url) => {
      // Simulate upstream Velolo returning English title "Reach For The Sun" for book vel-9981
      if (url.includes('velolo') && url.includes('vel-9981')) {
        return new Response(
          JSON.stringify({
            id: 'vel-9981',
            title: 'Reach For The Sun',
            synopsis: 'Reach For The Sun official upstream synopsis.',
            cover: 'https://img.kano-drama.live/vel-9981.jpg',
            chapters: [
              { id: 'ep1', number: 1, title: 'Episode 1' },
              { id: 'ep2', number: 2, title: 'Episode 2' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
    async (base) => {
      await clearHomeCatalogCache({ includeApiFeedCache: false });

      // 13a. robots.txt allows public SEO/catalog APIs needed for Googlebot rendering while keeping private endpoints blocked
      const robotsRes = await fetch(`${base}/robots.txt`);
      assert.equal(robotsRes.status, 200);
      const robotsTxt = await robotsRes.text();
      for (const allowedApi of [
        'Allow: /api/home',
        'Allow: /api/trending',
        'Allow: /api/seo/landing',
        'Allow: /api/catalog/filter',
        'Allow: /api/drama/resolve',
        'Allow: /api/lk21/detail',
        'Allow: /api/lookseries/detail',
      ]) {
        assert.ok(robotsTxt.includes(allowedApi), `robots.txt missing ${allowedApi}`);
      }
      for (const disallowedPath of [
        'Disallow: /api/mola',
        'Disallow: /api/stream',
        'Disallow: /api/proxy',
        'Disallow: /api/',
      ]) {
        assert.ok(robotsTxt.includes(disallowedPath), `robots.txt missing ${disallowedPath}`);
      }

      // 13b. Collection routes (/trending, /latest, /vip, /explore, /movies, /providers) render real SSR links + ItemList JSON-LD for Googlebot Smartphone
      const googlebotMobileHeaders = {
        'User-Agent':
          'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      };
      for (const sectionPath of [
        '/trending',
        '/latest',
        '/vip',
        '/explore',
        '/movies',
        '/providers',
      ]) {
        const res = await fetch(`${base}${sectionPath}`, {
          headers: googlebotMobileHeaders,
          redirect: 'manual',
        });
        assert.equal(res.status, 200, `${sectionPath} must return 200 OK`);
        const html = await res.text();
        assert.doesNotMatch(html, /No dramas matched your keyword/i);
        assert.ok(
          html.includes(`href="https://kano-drama.live${sectionPath}"`),
          `${sectionPath} must include self-referencing canonical`
        );
        assert.match(html, /<h1[^>]*>[^<]+<\/h1>/i);
        assert.ok(html.includes('"@type":"ItemList"'), `${sectionPath} must emit ItemList JSON-LD`);
        assert.match(
          html,
          /<ul>[\s\S]*<li><a href="https:\/\/kano-drama\.live\/(?:provider\/|movie\/detail\/|[a-z0-9]+\/detail\/)/i,
          `${sectionPath} must render real SSR catalog links inside root`
        );
      }

      // 13c. Sitemap slug lock prevents 301->404 loop when upstream live title differs in language from clean DB slug
      for (const path of [
        '/velolo/detail/meraih-mentari',
        '/velolo/watch/meraih-mentari?ep=2',
      ]) {
        const res = await fetch(`${base}${path}`, {
          headers: googlebotMobileHeaders,
          redirect: 'manual',
        });
        assert.equal(
          res.status,
          200,
          `${path} must stay 200 OK on authoritative sitemap slug without redirecting away`
        );
        const html = await res.text();
        assert.ok(
          html.includes(`href="https://kano-drama.live${path}"`),
          `${path} canonical must match sitemap URL`
        );
      }

      // 13d. Sparse topic & zero-catalog provider routes fall back to populated catalog instead of 0-item Soft 404
      for (const sparsePath of ['/tag/age-gap-love', '/provider/dynastyshorts']) {
        const res = await fetch(`${base}${sparsePath}`, {
          headers: googlebotMobileHeaders,
        });
        assert.equal(res.status, 200);
        const html = await res.text();
        assert.doesNotMatch(html, /No dramas matched your keyword/i);
        assert.match(
          html,
          /<li><a href="https:\/\/kano-drama\.live\/[a-z0-9]+\/detail\//i,
          `${sparsePath} must render populated catalog links even on sparse filter fallback`
        );
      }

      // 13e. Unverified LK21 list feed movies must NOT enter /sitemaps/v2/episodes/1.xml
      const ep1Res = await fetch(`${base}/sitemaps/v2/episodes/1.xml`, {
        headers: googlebotMobileHeaders,
      });
      assert.equal(ep1Res.status, 200);
      const ep1Xml = await ep1Res.text();
      assert.ok(ep1Xml.includes('https://kano-drama.live/movie/detail/verified-cinema-hit-2025'));
      assert.ok(ep1Xml.includes('https://kano-drama.live/movie/detail/ls-777123-lookseries-hit'));
      assert.equal(
        ep1Xml.includes('unverified-broken-lk21-feed-2024'),
        false,
        'Unverified LK21 list entry with detail_verified=FALSE must not appear in episode sitemap'
      );
    }
  );
});

