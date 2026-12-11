import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import type { AddressInfo } from 'node:net';

process.env.KD_DISABLE_AUTO_LISTEN = '1';
process.env.ADMIN_PAYOUT_SECRET = 'test-admin-secret';
process.env.STREAM_SIGNING_SECRET = 'test-stream-secret';
process.env.SITE_URL = 'https://kano-drama.live';
delete process.env.DATABASE_URL;
process.env.MOLA_API_TOKEN = 'test';

import { createServerApp } from '../server';
import { _setDbPoolForTest, bumpSitemapCatalogVersion } from '../server/db';
import { clearHomeCatalogCache } from '../server/homeCache';
import {
  buildSitemapSnapshotFromCatalog,
  clearSitemapServiceCache,
  createSitemapIdentityTracker,
  deriveSitemapEntrySeo,
  deserializeSitemapSnapshot,
  serializeSitemapSnapshot,
  sortSitemapEntriesByRecency,
  type SitemapCacheRecord,
} from '../server/sitemapService';
import {
  buildVerifiedHreflangLinksHtml,
  getVerifiedAlternateGroupKey,
  resolveVerifiedAlternates,
  type VerifiedAlternatePair,
} from '../server/verifiedAlternates';

const DAY_MS = 86_400_000;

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

function dramaRow(input: {
  bookId: string;
  title: string;
  slug: string;
  chapterCount: number;
  updatedAt: number;
  description?: string;
  cover?: string;
}) {
  return {
    slug: input.slug,
    title: input.title,
    dramaId: input.bookId,
    bookId: input.bookId,
    drama_id: input.bookId,
    provider: 'DramaBoxV2',
    cover: input.cover ?? `https://img.kano-drama.live/${input.slug}.jpg`,
    description: input.description ?? `Detail summary for ${input.title}.`,
    chapterCount: input.chapterCount,
    chapter_count: input.chapterCount,
    genres: ['Romance'],
    updatedAt: input.updatedAt,
    updated_at: new Date(input.updatedAt),
  };
}

test('sitemap: same bookId under two slugs is listed once', () => {
  clearSitemapServiceCache();
  const snapshot = buildSitemapSnapshotFromCatalog({
    siteOrigin: 'https://kano-drama.live',
    storeInCache: false,
    dramas: [
      dramaRow({ bookId: 'kd-dup-1', title: 'Coffee Vow', slug: 'coffee-vow', chapterCount: 50, updatedAt: Date.now() - DAY_MS }),
      dramaRow({ bookId: 'kd-dup-1', title: 'Coffee Vow', slug: 'coffee-vow-alt', chapterCount: 50, updatedAt: Date.now() - DAY_MS }),
    ],
  });
  assert.equal(snapshot.detailLocs.length, 1);
  assert.ok(snapshot.detailLocs[0].includes('coffee-vow'));
});

test('sitemap: same title/provider/episode-count under two bookIds is listed once', () => {
  clearSitemapServiceCache();
  const snapshot = buildSitemapSnapshotFromCatalog({
    siteOrigin: 'https://kano-drama.live',
    storeInCache: false,
    dramas: [
      dramaRow({ bookId: 'kd-en-1', title: 'The Mafia Boss Unexpected Bride', slug: 'the-mafia-boss-s-unexpected-bride', chapterCount: 52, updatedAt: Date.now() - DAY_MS }),
      dramaRow({ bookId: 'kd-id-1', title: 'The Mafia Boss Unexpected Bride', slug: 'istri-dadakan-bos-mafia', chapterCount: 52, updatedAt: Date.now() - DAY_MS }),
    ],
  });
  assert.equal(snapshot.detailLocs.length, 1);
});

test('sitemap: priority ordering puts most-recently-updated entries first', () => {
  const now = Date.now();
  const sorted = sortSitemapEntriesByRecency([
    { loc: 'https://kano-drama.live/old', changefreq: 'monthly', priority: '0.6', lastmod: new Date(now - 400 * DAY_MS).toISOString() },
    { loc: 'https://kano-drama.live/no-date', changefreq: 'monthly', priority: '0.6' },
    { loc: 'https://kano-drama.live/new', changefreq: 'weekly', priority: '0.9', lastmod: new Date(now - DAY_MS).toISOString() },
  ]);
  assert.deepEqual(
    sorted.map((e) => e.loc),
    ['https://kano-drama.live/new', 'https://kano-drama.live/old', 'https://kano-drama.live/no-date']
  );
});

test('sitemap: changefreq/priority derive from lastmod age, not daily/0.9 for all', () => {
  const now = Date.now();
  assert.deepEqual(deriveSitemapEntrySeo(new Date(now - DAY_MS).toISOString(), now, 0), {
    changefreq: 'daily',
    priority: '0.9',
  });
  assert.deepEqual(deriveSitemapEntrySeo(new Date(now - 90 * DAY_MS).toISOString(), now, 0), {
    changefreq: 'weekly',
    priority: '0.7',
  });
  assert.deepEqual(deriveSitemapEntrySeo(new Date(now - 400 * DAY_MS).toISOString(), now, 0), {
    changefreq: 'yearly',
    priority: '0.5',
  });
  assert.deepEqual(deriveSitemapEntrySeo(undefined, now, 0), {
    changefreq: 'monthly',
    priority: '0.6',
  });
});

const mockDramaRow = {
  drama_id: 'kd-seo-fix-1',
  provider: 'DramaBoxV2',
  slug: 'billionaire-secret-coffee-contract',
  title: 'Billionaire Secret Coffee Contract',
  description: 'SEOFIXSYNOPSIS Billionaire secret coffee contract story summary for SEO verification.',
  cover: 'https://img.kano-drama.live/seo-fix.jpg',
  chapter_count: 52,
  genres: ['Romance'],
  updated_at: new Date('2026-12-01T05:00:00Z'),
  drama_json: {
    bookId: 'kd-seo-fix-1',
    bookName: 'Billionaire Secret Coffee Contract',
    title: 'Billionaire Secret Coffee Contract',
    cover: 'https://img.kano-drama.live/seo-fix.jpg',
    description: 'SEOFIXSYNOPSIS Billionaire secret coffee contract story summary for SEO verification.',
    synopsis: 'SEOFIXSYNOPSIS Billionaire secret coffee contract story summary for SEO verification.',
    chapterCount: 52,
    episodeCount: 52,
    genres: ['Romance'],
    language: 'id',
  },
};

const mockPool: any = {
  query: async (sql: string) => {
    if (/CREATE TABLE|CREATE INDEX|ALTER TABLE|SELECT 1/i.test(sql)) {
      return { rows: [{ '?column?': 1 }], rowCount: 1 };
    }
    if (sql.includes('FROM drama_catalog')) {
      return { rows: [mockDramaRow], rowCount: 1 };
    }
    if (sql.includes('FROM movies')) {
      return { rows: [], rowCount: 0 };
    }
    if (sql.includes('FROM home_cache') || sql.includes('FROM api_response_cache')) {
      return { rows: [], rowCount: 0 };
    }
    return { rows: [], rowCount: 0 };
  },
};

test('server: detail SSR for bots/curl, boot shell for browsers, XML unknowns are 404', async (t) => {
  clearSitemapServiceCache();
  _setDbPoolForTest(mockPool);
  t.after(() => {
    _setDbPoolForTest(null);
    clearSitemapServiceCache();
  });

  await withTestServer(
    () =>
      new Response(JSON.stringify({ success: true, data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    async (base) => {
      const browserHeaders = {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      };
      const botHeaders = {
        'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      };
      const curlHeaders = { 'User-Agent': 'curl/8.0' };
      const detailPath = '/dramaboxv2/detail/billionaire-secret-coffee-contract';

      const [browserRes, botRes, curlRes] = await Promise.all([
        fetch(`${base}${detailPath}`, { headers: browserHeaders }),
        fetch(`${base}${detailPath}`, { headers: botHeaders }),
        fetch(`${base}${detailPath}`, { headers: curlHeaders }),
      ]);
      assert.equal(browserRes.status, 200);
      assert.equal(botRes.status, 200);
      assert.equal(curlRes.status, 200);
      const [browserHtml, botHtml, curlHtml] = await Promise.all([
        browserRes.text(),
        botRes.text(),
        curlRes.text(),
      ]);
      // Bots and plain curl (no JS) get the semantic SSR body with the
      // same content the SPA renders: H1, synopsis, episode list,
      // canonical, and ?ep= episode links.
      for (const html of [botHtml, curlHtml]) {
        assert.match(html, /<h1[^>]*>Billionaire Secret Coffee Contract<\/h1>/);
        assert.ok(html.includes('SEOFIXSYNOPSIS'));
        assert.match(html, /Daftar Episode/);
        assert.ok(html.includes('?ep=2'));
        assert.match(
          html,
          /<link rel="canonical" href="https:\/\/kano-drama\.live\/dramaboxv2\/detail\/billionaire-secret-coffee-contract" \/>/
        );
        assert.doesNotMatch(html, /<div class="kd-boot-root"/);
        assert.doesNotMatch(html, /Loading Drama Details/);
      }
      // Browsers keep the deliberate boot shell (api-health-audit
      // test 6: no unstyled plain-text flash) but still carry the
      // SEO head, and React renders the same content client-side.
      assert.match(browserHtml, /<div class="kd-boot-root"/);
      assert.match(
        browserHtml,
        /<link rel="canonical" href="https:\/\/kano-drama\.live\/dramaboxv2\/detail\/billionaire-secret-coffee-contract" \/>/
      );

      // Watch stays noindex with a detail canonical, for both UAs.
      const watchRes = await fetch(`${base}/dramaboxv2/watch/billionaire-secret-coffee-contract?ep=5`, {
        headers: browserHeaders,
      });
      assert.equal(watchRes.status, 200);
      const watchHtml = await watchRes.text();
      assert.match(watchHtml, /<meta name="robots" content="noindex, nofollow" \/>/);
      assert.match(
        watchHtml,
        /<link rel="canonical" href="https:\/\/kano-drama\.live\/dramaboxv2\/detail\/billionaire-secret-coffee-contract" \/>/
      );

      // Unknown .xml routes are real 404s, not homepage HTML.
      for (const xmlPath of ['/wp-sitemap.xml', '/sitemap-0.xml', '/sitemaps/genres.xml']) {
        const res = await fetch(`${base}${xmlPath}`);
        assert.equal(res.status, 404, xmlPath);
        assert.match(res.headers.get('x-robots-tag') || '', /noindex/);
        const body = await res.text();
        assert.doesNotMatch(body, /Nonton drama pendek/);
        assert.ok(body.includes('<error>'));
      }

      // Sitemap index still lists exactly 5 children, and the
      // priority sitemap serves valid XML.
      const indexXml = await fetch(`${base}/sitemap.xml`).then((r) => r.text());
      assert.equal((indexXml.match(/<sitemap>/g) || []).length, 5);
      const priorityRes = await fetch(`${base}/sitemaps/priority.xml`);
      assert.equal(priorityRes.status, 200);
      const priorityXml = await priorityRes.text();
      assert.ok(priorityXml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
      assert.ok(priorityXml.includes('<urlset'));
    }
  );
});

test('sitemap tracker: distinct stories sharing title/provider/episodes but different synopsis+cover are both kept', () => {
  const tracker = createSitemapIdentityTracker({ verifiedAlternatePairs: [] });
  const first = tracker.claim('Twin Title', 'DramaBoxV2', 'kd-twin-1', 40, {
    description: 'A story about a baker who opens a night bakery in the old town.',
    cover: 'https://img.kano-drama.live/twin-baker.jpg',
  });
  const second = tracker.claim('Twin Title', 'DramaBoxV2', 'kd-twin-2', 40, {
    description: 'A completely different story about a sailor who loses his compass at sea.',
    cover: 'https://img.kano-drama.live/twin-sailor.jpg',
  });
  assert.equal(first, true);
  assert.equal(second, true);
});

test('sitemap tracker: same synopsis prefix or same cover still consolidates a title match', () => {
  const bySynopsis = createSitemapIdentityTracker({ verifiedAlternatePairs: [] });
  assert.equal(
    bySynopsis.claim('Shared Story', 'DramaBoxV2', 'kd-shared-1', 30, {
      description: 'The same opening synopsis shared by both listings, word for word.',
      cover: 'https://img.kano-drama.live/shared-one.jpg',
    }),
    true
  );
  assert.equal(
    bySynopsis.claim('Shared Story', 'DramaBoxV2', 'kd-shared-2', 30, {
      description: 'The same opening synopsis shared by both listings, word for word.',
      cover: 'https://img.kano-drama.live/shared-two.jpg',
    }),
    false
  );

  const byCover = createSitemapIdentityTracker({ verifiedAlternatePairs: [] });
  assert.equal(
    byCover.claim('Shared Story', 'DramaBoxV2', 'kd-cover-1', 30, {
      description: 'An English synopsis for the same story.',
      cover: 'https://img.kano-drama.live/shared-poster.jpg',
    }),
    true
  );
  assert.equal(
    byCover.claim('Shared Story', 'DramaBoxV2', 'kd-cover-2', 30, {
      description: 'Sinopsis Indonesia yang berbeda untuk cerita yang sama.',
      cover: 'https://img.kano-drama.live/shared-poster.jpg?size=large',
    }),
    false
  );
});

test('sitemap snapshot: distinct stories sharing a title are both listed; same synopsis is listed once', () => {
  clearSitemapServiceCache();
  const distinct = buildSitemapSnapshotFromCatalog({
    siteOrigin: 'https://kano-drama.live',
    storeInCache: false,
    dramas: [
      dramaRow({
        bookId: 'kd-distinct-1',
        title: 'Twin Title',
        slug: 'twin-title-dramaboxv2-baker1',
        chapterCount: 40,
        updatedAt: Date.now() - DAY_MS,
        description: 'A story about a baker who opens a night bakery in the old town.',
        cover: 'https://img.kano-drama.live/twin-baker.jpg',
      }),
      dramaRow({
        bookId: 'kd-distinct-2',
        title: 'Twin Title',
        slug: 'twin-title-dramaboxv2-sailor1',
        chapterCount: 40,
        updatedAt: Date.now() - DAY_MS,
        description: 'A completely different story about a sailor who loses his compass at sea.',
        cover: 'https://img.kano-drama.live/twin-sailor.jpg',
      }),
    ],
  });
  assert.equal(distinct.detailLocs.length, 2);

  clearSitemapServiceCache();
  const sameSynopsis = buildSitemapSnapshotFromCatalog({
    siteOrigin: 'https://kano-drama.live',
    storeInCache: false,
    dramas: [
      dramaRow({
        bookId: 'kd-same-1',
        title: 'Shared Story',
        slug: 'shared-story-dramaboxv2-one1',
        chapterCount: 30,
        updatedAt: Date.now() - DAY_MS,
        description: 'The same opening synopsis shared by both listings, word for word.',
        cover: 'https://img.kano-drama.live/shared-one.jpg',
      }),
      dramaRow({
        bookId: 'kd-same-2',
        title: 'Shared Story',
        slug: 'shared-story-dramaboxv2-two1',
        chapterCount: 30,
        updatedAt: Date.now() - DAY_MS,
        description: 'The same opening synopsis shared by both listings, word for word.',
        cover: 'https://img.kano-drama.live/shared-two.jpg',
      }),
    ],
  });
  assert.equal(sameSynopsis.detailLocs.length, 1);
});

const verifiedPairsFixture: VerifiedAlternatePair[] = [
  {
    provider: 'DramaBoxV2',
    alternates: [
      {
        bookId: 'kd-en-9',
        language: 'en',
        url: 'https://kano-drama.live/dramaboxv2/detail/english-slug',
      },
      {
        bookId: 'kd-id-9',
        language: 'id',
        url: 'https://kano-drama.live/dramaboxv2/detail/indonesian-slug',
      },
    ],
  },
];

test('verified alternates: only curated pairs resolve; title similarity alone never resolves', () => {
  // No pairs at all: nothing resolves.
  assert.deepEqual(
    resolveVerifiedAlternates('DramaBoxV2', 'kd-en-9', 'https://kano-drama.live/dramaboxv2/detail/english-slug', []),
    []
  );
  // A title-similar listing that is not in any verified pair does not resolve,
  // even though a verified pair exists for other bookIds.
  assert.deepEqual(
    resolveVerifiedAlternates('DramaBoxV2', 'kd-unmapped', 'https://kano-drama.live/dramaboxv2/detail/similar-slug', verifiedPairsFixture),
    []
  );
  assert.equal(getVerifiedAlternateGroupKey('DramaBoxV2', 'kd-unmapped', verifiedPairsFixture), null);

  const resolved = resolveVerifiedAlternates(
    'DramaBoxV2',
    'kd-id-9',
    'https://kano-drama.live/dramaboxv2/detail/indonesian-slug',
    verifiedPairsFixture
  );
  assert.equal(resolved.length, 2);
  assert.deepEqual(
    resolved.map((entry) => entry.language),
    ['en', 'id']
  );
  assert.equal(resolved.find((entry) => entry.isSelf)?.bookId, 'kd-id-9');
  const hreflangHtml = buildVerifiedHreflangLinksHtml(
    'https://kano-drama.live/dramaboxv2/detail/indonesian-slug',
    resolved
  );
  assert.match(hreflangHtml, /hreflang="en"/);
  assert.match(hreflangHtml, /hreflang="id"/);
  assert.match(hreflangHtml, /hreflang="x-default"/);
  assert.ok(hreflangHtml.includes('https://kano-drama.live/dramaboxv2/detail/english-slug'));

  // Malformed pairs are dropped entirely: a single-entry group, a
  // duplicate language, and a non-HTTPS URL can never produce hreflang.
  const malformed: unknown = [
    { provider: 'DramaBoxV2', alternates: [{ bookId: 'only-one', language: 'en', url: 'https://kano-drama.live/dramaboxv2/detail/only-one' }] },
    {
      provider: 'DramaBoxV2',
      alternates: [
        { bookId: 'dup-a', language: 'en', url: 'https://kano-drama.live/dramaboxv2/detail/dup-a' },
        { bookId: 'dup-b', language: 'en', url: 'https://kano-drama.live/dramaboxv2/detail/dup-b' },
      ],
    },
    {
      provider: 'DramaBoxV2',
      alternates: [
        { bookId: 'bad-a', language: 'en', url: 'http://kano-drama.live/dramaboxv2/detail/bad-a' },
        { bookId: 'bad-b', language: 'id', url: 'https://kano-drama.live/dramaboxv2/detail/bad-b' },
      ],
    },
  ];
  assert.deepEqual(
    resolveVerifiedAlternates('DramaBoxV2', 'only-one', 'https://kano-drama.live/dramaboxv2/detail/only-one', malformed as VerifiedAlternatePair[]),
    []
  );
  assert.equal(
    buildVerifiedHreflangLinksHtml('https://kano-drama.live/dramaboxv2/detail/x', []),
    ''
  );
});

test('sitemap tracker: listings in a verified alternate group consolidate even with different titles', () => {
  const tracker = createSitemapIdentityTracker({ verifiedAlternatePairs: verifiedPairsFixture });
  assert.equal(
    tracker.claim('Completely Different Title A', 'DramaBoxV2', 'kd-en-9', 40, {
      description: 'First story synopsis, entirely different wording.',
      cover: 'https://img.kano-drama.live/first.jpg',
    }),
    true
  );
  assert.equal(
    tracker.claim('Totally Other Title B', 'DramaBoxV2', 'kd-id-9', 40, {
      description: 'Second story synopsis, no shared wording at all.',
      cover: 'https://img.kano-drama.live/second.jpg',
    }),
    false
  );
  assert.ok(getVerifiedAlternateGroupKey('DramaBoxV2', 'kd-en-9', verifiedPairsFixture));
});

test('server: additional search crawlers get detail SSR, episodes precede the generated summary, no hreflang without verified pairs', async (t) => {
  clearSitemapServiceCache();
  _setDbPoolForTest(mockPool);
  t.after(() => {
    _setDbPoolForTest(null);
    clearSitemapServiceCache();
  });

  await withTestServer(
    () =>
      new Response(JSON.stringify({ success: true, data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    async (base) => {
      const detailPath = '/dramaboxv2/detail/billionaire-secret-coffee-contract';
      const crawlerUas = [
        'Mozilla/5.0 (compatible; SeznamBot/4.0; +http://napoveda.seznam.cz/seznambot/)',
        'Mozilla/5.0 (compatible; NaverBot/1.0; +http://help.naver.com/robots/)',
        'Mozilla/5.0 (compatible; MojeekBot/0.6; +https://www.mojeek.com/bot.html)',
        'Mozilla/5.0 (compatible; Qwantify/2.4; +https://help.qwant.com/bot/)',
      ];
      for (const ua of crawlerUas) {
        const res = await fetch(`${base}${detailPath}`, { headers: { 'User-Agent': ua } });
        assert.equal(res.status, 200, ua);
        const html = await res.text();
        assert.match(html, /<h1[^>]*>Billionaire Secret Coffee Contract<\/h1>/, ua);
        assert.ok(html.includes('SEOFIXSYNOPSIS'), ua);
        assert.doesNotMatch(html, /<div class="kd-boot-root"/, ua);
        assert.doesNotMatch(html, /Loading Drama Details/, ua);
      }

      const botHtml = await fetch(`${base}${detailPath}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' },
      }).then((r) => r.text());
      const synopsisIndex = botHtml.indexOf('SEOFIXSYNOPSIS');
      const episodeIndex = botHtml.indexOf('Daftar Episode');
      const summaryIndex = Math.max(
        botHtml.indexOf('kd-id-summary'),
        botHtml.indexOf('kd-context-summary')
      );
      assert.ok(synopsisIndex > -1, 'synopsis is present in bot SSR HTML');
      assert.ok(episodeIndex > synopsisIndex, 'episode list follows the synopsis');
      assert.ok(summaryIndex > -1, 'generated summary section is present in this fixture');
      assert.ok(episodeIndex < summaryIndex, 'episode list precedes the generated summary section');

      // No verified pair exists for this listing, so no hreflang may
      // be emitted from title similarity or any other heuristic.
      assert.doesNotMatch(botHtml, /hreflang=/);
    }
  );
});

test('server: sitemap responds within budget while a version-bump rebuild runs', async (t) => {
  clearSitemapServiceCache();
  _setDbPoolForTest(mockPool);
  t.after(() => {
    _setDbPoolForTest(null);
    clearSitemapServiceCache();
  });

  const slowPool: any = {
    query: async (sql: string, ...args: any[]) => {
      if (/FROM drama_catalog/i.test(sql)) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
      return (mockPool as any).query(sql, ...args);
    },
  };

  await withTestServer(
    () =>
      new Response(JSON.stringify({ success: true, data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    async (base) => {
      const first = await fetch(`${base}/sitemap.xml`);
      assert.equal(first.status, 200);
      const firstXml = await first.text();
      assert.equal((firstXml.match(/<sitemap>/g) || []).length, 5);

      // A catalog write bumps the version and forces a rebuild. With a
      // slow catalog query the rebuild outlasts the bounded refresh
      // wait, so the request must fall back to the healthy snapshot
      // instead of hanging on the rebuild — same content, fast.
      _setDbPoolForTest(slowPool);
      bumpSitemapCatalogVersion();
      const started = Date.now();
      const second = await fetch(`${base}/sitemap.xml`);
      const elapsedMs = Date.now() - started;
      assert.equal(second.status, 200);
      const secondXml = await second.text();
      assert.equal((secondXml.match(/<sitemap>/g) || []).length, 5);
      assert.ok(
        elapsedMs < 2500,
        `sitemap answered within budget during rebuild, took ${elapsedMs}ms`
      );
      assert.equal(secondXml, firstXml);
    }
  );
});

test('server: detail SSR for bots returns within budget when upstream hangs and the catalog misses', async (t) => {
  clearSitemapServiceCache();
  const emptyPool: any = {
    query: async (sql: string) => {
      if (/CREATE TABLE|CREATE INDEX|ALTER TABLE|SELECT 1/i.test(sql)) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  };
  _setDbPoolForTest(emptyPool);
  t.after(() => {
    _setDbPoolForTest(null);
    clearSitemapServiceCache();
  });

  await withTestServer(
    async () => {
      await new Promise((resolve) => setTimeout(resolve, 6000));
      return new Response(JSON.stringify({ success: true, data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
    async (base) => {
      const started = Date.now();
      const res = await fetch(`${base}/dramaboxv2/detail/no-such-drama-slug-xyz`, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
        },
      });
      const elapsedMs = Date.now() - started;
      await res.text();
      assert.equal(res.status, 404);
      assert.ok(
        elapsedMs < 3500,
        `bot SSR answered within budget, took ${elapsedMs}ms`
      );
    }
  );
});

async function withWarmTestServer<T>(
  run: (app: any, baseUrl: string) => Promise<T>
): Promise<T> {
  // Mirrors withTestServer but exposes the app, so tests can reach
  // app.locals.warmSitemapCache and inspect the built snapshot record.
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
      return new Response(JSON.stringify({ success: true, data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  const { app } = await createServerApp({ enableVite: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve())
  );
  const { port } = server.address() as AddressInfo;
  try {
    await clearHomeCatalogCache({ includeApiFeedCache: true });
    return await run(app, `http://127.0.0.1:${port}`);
  } finally {
    await clearHomeCatalogCache({ includeApiFeedCache: true });
    await new Promise<void>((resolve) => server.close(() => resolve()));
    globalThis.fetch = originalFetch;
  }
}

test('sitemap disk snapshot: serialize/deserialize round-trips a real built record without persisting part XMLs', async (t) => {
  clearSitemapServiceCache();
  _setDbPoolForTest(mockPool);
  t.after(() => {
    _setDbPoolForTest(null);
    clearSitemapServiceCache();
  });

  await withWarmTestServer(async (app) => {
    const warm = app.locals.warmSitemapCache as
      | (() => Promise<unknown>)
      | undefined;
    assert.ok(warm, 'warmSitemapCache hook exists');
    const record = (await warm()) as SitemapCacheRecord;
    assert.ok(
      record.detailEntries.length > 0,
      'fixture build yields detail entries'
    );
    const parsed: unknown = JSON.parse(
      JSON.stringify(serializeSitemapSnapshot(record))
    );
    const restored = deserializeSitemapSnapshot(parsed);
    assert.ok(restored, 'disk snapshot deserializes');
    assert.equal(restored.version, record.version);
    assert.equal(restored.schemaVersion, record.schemaVersion);
    assert.equal(restored.batchSize, record.batchSize);
    assert.equal(restored.builtAtIso, record.builtAtIso);
    assert.deepEqual(
      restored.detailEntries.map((e) => e.loc),
      record.detailEntries.map((e) => e.loc)
    );
    assert.deepEqual(
      restored.staticEntries.map((e) => e.loc),
      record.staticEntries.map((e) => e.loc)
    );
    assert.equal(restored.indexXml, record.indexXml);
    assert.equal(restored.staticXml, record.staticXml);
    // Part XMLs are deliberately NOT persisted: they are re-rendered
    // lazily from the entries on first request after a restart.
    assert.equal(restored.dramaPartXmls.size, 0);
    assert.equal(restored.legacyPartXmls.size, 0);
    assert.equal(restored.degraded, false);
  });
});

test('sitemap disk snapshot: malformed payloads and schema mismatches deserialize to null, priority XML round-trips', () => {
  const base: SitemapCacheRecord = {
    expiresAt: 1700000000000,
    staleUntil: 1700003600000,
    version: 7,
    // Must match SITEMAP_CACHE_SCHEMA_VERSION in server/sitemapService.ts;
    // bump this together with that constant if the record shape changes.
    schemaVersion: 4,
    batchSize: 1000,
    builtAtIso: '2026-12-03',
    degraded: false,
    staticEntries: [
      {
        loc: 'https://kano-drama.live/',
        changefreq: 'daily',
        priority: '1.0',
      },
    ],
    detailEntries: [
      {
        loc: 'https://kano-drama.live/dramaboxv2/detail/alpha',
        changefreq: 'weekly',
        priority: '0.6',
        lastmod: '2026-12-01',
        image: {
          loc: 'https://img.kano-drama.live/a.jpg',
          title: 'Alpha',
          caption: 'Alpha caption',
        },
      },
    ],
    totalDramaParts: 4,
    legacyEntries: [],
    stats: {
      duplicatesRemoved: 1,
      invalidUrlsFiltered: 0,
      invalidImagesOmitted: 0,
      fallbackCaptionsUsed: 0,
    },
    indexXml: '<sitemapindex/>',
    staticXml: '<urlset/>',
    dramaPartXmls: new Map([[1, '<urlset/>']]),
    legacyPartXmls: new Map(),
    priorityXml:
      '<urlset><url><loc>https://kano-drama.live/dramaboxv2/detail/alpha</loc></url></urlset>',
  };
  const parsed: unknown = JSON.parse(
    JSON.stringify(serializeSitemapSnapshot(base))
  );
  const restored = deserializeSitemapSnapshot(parsed);
  assert.ok(restored);
  assert.equal(restored.priorityXml, base.priorityXml);
  assert.equal(restored.dramaPartXmls.size, 0);
  assert.deepEqual(restored.detailEntries, base.detailEntries);
  assert.deepEqual(restored.stats, base.stats);
  assert.equal(deserializeSitemapSnapshot(null), null);
  assert.equal(deserializeSitemapSnapshot(undefined), null);
  assert.equal(deserializeSitemapSnapshot({}), null);
  assert.equal(
    deserializeSitemapSnapshot({
      ...(parsed as Record<string, unknown>),
      schemaVersion: 999,
    }),
    null
  );
  assert.equal(
    deserializeSitemapSnapshot({
      ...(parsed as Record<string, unknown>),
      detailEntries: 'nope',
    }),
    null
  );
  // Without priority XML, the field stays undefined after a round-trip.
  const noPrio = { ...base, priorityXml: undefined };
  const restoredNoPrio = deserializeSitemapSnapshot(
    JSON.parse(JSON.stringify(serializeSitemapSnapshot(noPrio)))
  );
  assert.equal(restoredNoPrio?.priorityXml, undefined);
});
