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
import { _setDbPoolForTest } from '../server/db';
import { clearHomeCatalogCache } from '../server/homeCache';
import {
  buildSitemapSnapshotFromCatalog,
  clearSitemapServiceCache,
  deriveSitemapEntrySeo,
  sortSitemapEntriesByRecency,
} from '../server/sitemapService';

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
}) {
  return {
    slug: input.slug,
    title: input.title,
    dramaId: input.bookId,
    bookId: input.bookId,
    drama_id: input.bookId,
    provider: 'DramaBoxV2',
    cover: `https://img.kano-drama.live/${input.slug}.jpg`,
    description: `Detail summary for ${input.title}.`,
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
