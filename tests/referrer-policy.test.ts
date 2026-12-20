import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const read = (f: string) => fs.readFileSync(path.join(process.cwd(), f), 'utf8');

function walk(dir: string): string[] {
  return fs.readdirSync(path.join(process.cwd(), dir), { withFileTypes: true })
    .flatMap((e) => {
      const rel = `${dir}/${e.name}`;
      return e.isDirectory() ? walk(rel) : /\.(ts|tsx)$/.test(e.name) ? [rel] : [];
    });
}

// Owner decision 20 Dec 2026: source hosts / embeds / ads / outbound
// links must never learn our URL via Referer, and the browser must not
// request source hosts directly (HLS XHR + CORS media carry Origin).
// Server-side upstream fetches send no Referer/Origin of ours; the only
// exceptions are the source platform's own Referer/Origin where its CDN
// requires it (MoboReels cdreader, iQIYI posters, LK21/LookSeries target
// origin) — never kano-drama.live.
test('exactly one no-referrer meta in index.html, header policy is no-referrer', () => {
  const html = read('index.html');
  const metas = html.match(/<meta[^>]*name=["']referrer["'][^>]*>/gi) || [];
  assert.equal(metas.length, 1, 'exactly one referrer meta');
  assert.ok(metas[0].includes('content="no-referrer"'), 'meta is no-referrer');

  const server = read('server.ts');
  assert.ok(server.includes("res.setHeader('Referrer-Policy', 'no-referrer')"));
  assert.ok(!server.includes('no-referrer-when-downgrade'));
  assert.ok(!server.includes('strict-origin'));
  // OAuth popup template does not use index.html; it carries its own meta.
  assert.ok(server.includes('<head><meta name="referrer" content="no-referrer"></head>'));
  // SSR head stripping must not remove the referrer meta.
  const strip = server.slice(server.indexOf('function stripStaticSeoHeadTags'));
  assert.ok(!strip.slice(0, 800).includes('referrer'), 'strip keeps referrer meta');
});

test('playback fallbacks never hand the browser a raw source URL', async () => {
  const { toSameOriginProxyUrl, signPlaybackUrlCached } = await import(
    '../src/utils/streamSigningCache'
  );
  assert.equal(
    toSameOriginProxyUrl('https://cdn.example.com/v.m3u8'),
    '/api/proxy?url=https%3A%2F%2Fcdn.example.com%2Fv.m3u8'
  );
  assert.equal(
    toSameOriginProxyUrl('//cdn.example.com/v.mp4'),
    '/api/proxy?url=https%3A%2F%2Fcdn.example.com%2Fv.mp4'
  );
  assert.equal(toSameOriginProxyUrl('/api/stream?st=x'), '/api/stream?st=x');
  assert.equal(toSameOriginProxyUrl('/api/mola/melolo/decrypt?url=y'), '/api/mola/melolo/decrypt?url=y');

  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () => { throw new Error('sign down'); }) as typeof fetch;
    const secured = await signPlaybackUrlCached('https://cdn.example.com/v.mp4', 'guest-test');
    assert.ok(secured.startsWith('/api/proxy?url='), `sign failure proxies, got ${secured}`);
  } finally {
    globalThis.fetch = originalFetch;
  }

  for (const f of ['src/components/CinemaVideoPlayer.tsx', 'src/components/MovieVideoPlayer.tsx']) {
    const src = read(f);
    for (const banned of [
      'setSelectedUrl(directUrl)',
      'setSelectedUrl(unwrappedUrl)',
      'setSelectedUrl(untriedDirectServer.url)',
      'setSelectedUrl(fallback.url)',
      'setSelectedUrl(fallbackUrl)',
      'setSelectedUrl(cachedData.streamUrl)',
    ]) {
      assert.ok(!src.includes(banned), `${f} must not contain ${banned}`);
    }
    assert.ok(src.includes('referrerPolicy="no-referrer"'), `${f} embed iframe no-referrer`);
  }
});

test('every target=_blank link carries noopener noreferrer (incl. ad gate)', () => {
  for (const f of walk('src')) {
    const src = read(f);
    for (const m of src.matchAll(/target="_blank"/g)) {
      const around = src.slice(Math.max(0, m.index - 200), m.index + 200);
      assert.ok(
        around.includes('rel="noopener noreferrer"'),
        `${f} _blank link missing rel near offset ${m.index}`
      );
    }
  }
  const gate = read('src/components/EpisodeAdGateModal.tsx');
  assert.ok(gate.includes('data-ad-gate-continue'), 'ad gate click tracking intact');
});

test('server upstream Referer/Origin is only ever the source platform own', () => {
  const allowed =
    /(moboreels\.com|iq\.com|parsed\.origin|cleanParsed\.origin|headers\.Referer = referer|leaksOurOrigin|req\.get\('referer'\)|req\.get\('origin'\))/;
  for (const f of ['server.ts', ...walk('server')]) {
    for (const line of read(f).split('\n')) {
      if (/\b(Referer|Origin)\b\s*[:=]/.test(line) && !/Access-Control|Forbidden upstream|Untrusted|Cross-origin/.test(line)) {
        assert.ok(allowed.test(line), `${f}: unexpected upstream header line: ${line.trim()}`);
        assert.ok(!line.includes('kano-drama.live'), `${f}: our domain in upstream header`);
      }
    }
  }
});

test('share-card cover and geo lookup do not call source/third-party hosts directly', () => {
  const share = read('src/components/ShareDramaModal.tsx');
  assert.ok(share.includes("img.referrerPolicy = 'no-referrer'"));
  assert.ok(share.includes('attempt(`/api/proxy?url=${encodeURIComponent(url)}`, false)'));
  const ctx = read('src/context/DramaContext.tsx');
  assert.ok(ctx.includes("window.location.hostname === 'localhost'"), 'country.is dev-only');
  assert.ok(ctx.includes("referrerPolicy: 'no-referrer'"));
});
