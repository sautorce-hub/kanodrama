import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import {
  defaultTargetHeightForProvider,
  findLowerQualityOption,
  getEffectiveMaxTargetHeight,
  parseQualityHeight,
  pickDefaultQuality,
} from '../src/utils/qualitySelection';
import {
  CHUNK_RELOAD_GUARD_WINDOW_MS,
  isChunkLoadError,
  shouldReloadForChunkError,
} from '../src/utils/chunkReload';
import {
  ApiHttpError,
  streamRetryDecision,
} from '../src/services/dramaProviders';
import {
  DETAIL_STALE_MAX_AGE_MS,
  UpstreamCooldownTracker,
  createIdleTimeoutController,
  isMolaStreamPath,
  shouldServeStaleDetail,
} from '../server/playbackResilience';

const q = (quality: string) => ({
  quality,
  url: `https://cdn.example.com/${quality}.mp4`,
});

test('default quality targets 720p instead of 1080p', () => {
  const qualities = [q('1080p'), q('720p'), q('540p')];
  assert.equal(pickDefaultQuality(qualities, 'DramaBoxV2')?.quality, '720p');
  assert.equal(defaultTargetHeightForProvider('DramaBoxV2'), 720);
});

test('default quality prefers H.264 at the target height', () => {
  const qualities = [q('1080p'), q('720p'), q('720p (H.264)')];
  assert.equal(
    pickDefaultQuality(qualities, 'DramaBoxV2')?.quality,
    '720p (H.264)'
  );
});

test('MeloLoV2 defaults to 540p on its slow decrypt path', () => {
  const qualities = [q('720p'), q('540p'), q('480p'), q('360p'), q('240p')];
  assert.equal(pickDefaultQuality(qualities, 'MeloLoV2')?.quality, '540p');
  assert.equal(defaultTargetHeightForProvider('MeloLoV2'), 540);
});

test('default quality falls to highest below, then lowest above target', () => {
  assert.equal(
    pickDefaultQuality([q('1080p'), q('540p'), q('360p')], 'NetShort')
      ?.quality,
    '540p'
  );
  assert.equal(
    pickDefaultQuality([q('1080p')], 'NetShort')?.quality,
    '1080p'
  );
  assert.equal(pickDefaultQuality([q('Auto'), q('HD')])?.quality, 'Auto');
  assert.equal(pickDefaultQuality([]), undefined);
  assert.equal(parseQualityHeight('720p (H.264)'), 720);
  assert.equal(parseQualityHeight('HD'), null);
});

test('chunk load errors are detected, other errors are not', () => {
  assert.equal(
    isChunkLoadError(
      new Error('Failed to fetch dynamically imported module: /assets/x.js')
    ),
    true
  );
  assert.equal(isChunkLoadError(new Error('Loading chunk 42 failed.')), true);
  const named = new Error('boom');
  named.name = 'ChunkLoadError';
  assert.equal(isChunkLoadError(named), true);
  assert.equal(isChunkLoadError(new Error('Network request failed')), false);
  assert.equal(isChunkLoadError(null), false);
});

test('chunk reload guard allows once per window', () => {
  const store = new Map<string, string>();
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  };
  const err = new Error('Failed to fetch dynamically imported module');
  const now = 1_000_000;
  assert.equal(shouldReloadForChunkError(err, storage, now), true);
  assert.equal(shouldReloadForChunkError(err, storage, now + 1000), false);
  assert.equal(
    shouldReloadForChunkError(
      err,
      storage,
      now + CHUNK_RELOAD_GUARD_WINDOW_MS + 1
    ),
    true
  );
  assert.equal(
    shouldReloadForChunkError(new Error('other'), storage, now),
    false
  );
});

test('stream retry decision stops hammering a struggling upstream', () => {
  assert.equal(streamRetryDecision(new ApiHttpError(429, 'x')), 'break');
  assert.equal(streamRetryDecision(new ApiHttpError(499, 'x')), 'break');
  assert.equal(streamRetryDecision(new ApiHttpError(502, 'x')), 'retry-once');
  assert.equal(streamRetryDecision(new ApiHttpError(504, 'x')), 'retry-once');
  assert.equal(streamRetryDecision(new ApiHttpError(408, 'x')), 'retry-once');
  assert.equal(
    streamRetryDecision(new ApiHttpError(404, 'x')),
    'next-variant'
  );
  assert.equal(
    streamRetryDecision(new Error('No playable stream returned')),
    'next-variant'
  );
});

test('upstream cooldown backs off per provider and clears on success', () => {
  const tracker = new UpstreamCooldownTracker();
  const now = 5_000_000;
  assert.equal(tracker.cooldownRemainingMs('dramaboxv2', now), 0);
  const first = tracker.noteRateLimited('dramaboxv2', now);
  assert.equal(first, 20_000);
  assert.ok(tracker.cooldownRemainingMs('dramaboxv2', now + 1000) > 0);
  assert.equal(tracker.cooldownRemainingMs('netshort', now), 0);
  const second = tracker.noteRateLimited('dramaboxv2', now + 1000);
  assert.equal(second, 40_000);
  tracker.noteSuccess('dramaboxv2');
  assert.equal(tracker.cooldownRemainingMs('dramaboxv2', now + 1000), 0);
});

test('stream path detection and stale detail bound', () => {
  assert.equal(isMolaStreamPath('/dramaboxv2/stream?book_id=1'), true);
  assert.equal(isMolaStreamPath('/storyreel/stream_plain?book_id=1'), true);
  assert.equal(isMolaStreamPath('/dramaboxv2/detail?book_id=1'), false);
  assert.equal(isMolaStreamPath('/dramaboxv2/allepisode?book_id=1'), false);
  const expiresAt = 10_000_000;
  assert.equal(shouldServeStaleDetail(expiresAt, expiresAt + 1000), true);
  assert.equal(
    shouldServeStaleDetail(
      expiresAt,
      expiresAt + DETAIL_STALE_MAX_AGE_MS + 1
    ),
    false
  );
});

test('idle timeout aborts on TTFB stall but not while chunks flow', async () => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  const stalled = createIdleTimeoutController(30, 50);
  await sleep(60);
  assert.equal(stalled.signal.aborted, true);
  stalled.dispose();

  const flowing = createIdleTimeoutController(30, 50);
  flowing.headersReceived();
  for (let i = 0; i < 4; i += 1) {
    await sleep(20);
    flowing.touch();
  }
  assert.equal(flowing.signal.aborted, false);
  await sleep(90);
  assert.equal(flowing.signal.aborted, true);
  flowing.dispose();
});

test('first-visit text flash guards stay in place', async () => {
  const { readFile } = await import('node:fs/promises');
  const [indexHtml, mainTsx, indexCss, viteConfig] = await Promise.all([
    readFile(new URL('../index.html', import.meta.url), 'utf8'),
    readFile(new URL('../src/main.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/index.css', import.meta.url), 'utf8'),
    readFile(new URL('../vite.config.ts', import.meta.url), 'utf8'),
  ]);
  // Charset/viewport must precede third-party scripts in <head>.
  assert.ok(indexHtml.indexOf('charset') < indexHtml.indexOf('googletagmanager'));
  // React must not replace the boot shell before Tailwind CSS loads.
  assert.match(mainTsx, /waitForMainStylesheet/);
  assert.match(mainTsx, /link\[rel="stylesheet"\]/);
  // Poster alt text must not flash while images load.
  assert.match(indexCss, /img\s*\{\s*color:\s*transparent;/);
  // Built HTML must place the stylesheet ahead of the module script.
  assert.match(viteConfig, /kd-stylesheet-first/);
  // Boot skeleton overlay must cover the app until Tailwind is proven
  // applied (probe), not merely until a short timeout expires.
  assert.match(indexHtml, /kd-boot-overlay/);
  assert.match(mainTsx, /tailwindApplied/);
  assert.match(mainTsx, /kd-boot-overlay/);
  assert.match(mainTsx, /cloneNode/);
  // Old cached HTML generations must be abandoned after this fix.
  assert.match(viteConfig, /html-pages-cache-v2/);
});


test('Mola gateway validates pathname only, not signed query tokens', () => {
  const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  // MeloLo decrypt URLs carry ".." inside the ft= signature in the query
  // string; rejecting the whole rawPath broke playback with HTTP 400.
  assert.match(server, /const rawPathname = rawPath\.split\('\?'\)\[0\]/);
  assert.match(server, /decodedPathname\.includes\('\.\.'\)/);
  assert.doesNotMatch(server, /rawPath\.includes\('\.\.'\)/);
});


test('default quality avoids HEVC when browser cannot decode it', () => {
  const qualities = [
    q('720p (HEVC)'),
    q('540p (HEVC)'),
    q('240p (H.264)'),
  ];
  assert.equal(
    pickDefaultQuality(qualities, 'MeloLoV2', { hevcSupported: false })
      ?.quality,
    '240p (H.264)'
  );
  assert.equal(
    pickDefaultQuality(qualities, 'MeloLoV2', { hevcSupported: true })
      ?.quality,
    '540p (HEVC)'
  );
});

test('pickDefaultQuality caps target height on slow networks', () => {
  const qualities = [q('1080p'), q('720p'), q('480p'), q('360p')];
  assert.equal(getEffectiveMaxTargetHeight('DramaBoxV2', 'normal'), 720);
  assert.equal(getEffectiveMaxTargetHeight('DramaBoxV2', 'slow'), 480);
  assert.equal(getEffectiveMaxTargetHeight('DramaBoxV2', 'very-slow'), 360);
  assert.equal(
    pickDefaultQuality(qualities, 'DramaBoxV2', {
      maxTargetHeight: getEffectiveMaxTargetHeight('DramaBoxV2', 'slow'),
    })?.quality,
    '480p'
  );
  assert.equal(
    pickDefaultQuality(qualities, 'DramaBoxV2', {
      maxTargetHeight: getEffectiveMaxTargetHeight('DramaBoxV2', 'very-slow'),
    })?.quality,
    '360p'
  );
});

test('findLowerQualityOption steps down one resolution tier cleanly', () => {
  const qualities = [
    q('1080p'),
    q('720p'),
    q('540p (H.264)'),
    q('540p (HEVC)'),
    q('360p'),
  ];
  assert.equal(
    findLowerQualityOption(qualities, '1080p')?.quality,
    '720p'
  );
  assert.equal(
    findLowerQualityOption(qualities, '720p')?.quality,
    '540p (H.264)'
  );
  assert.equal(
    findLowerQualityOption(qualities, '540p (H.264)')?.quality,
    '360p'
  );
  assert.equal(
    findLowerQualityOption(qualities, '360p'),
    undefined
  );
  assert.equal(
    findLowerQualityOption(qualities, '720p', {
      excludeUrls: new Set([q('540p (H.264)').url, q('540p (HEVC)').url]),
    })?.quality,
    '360p'
  );
  assert.equal(
    findLowerQualityOption(
      [q('720p (HEVC)'), q('540p (HEVC)'), q('240p (H.264)')],
      '720p (HEVC)',
      { hevcSupported: false }
    )?.quality,
    '240p (H.264)'
  );
});

test('server streaming endpoints support manifest caching, batch signing, and proxy unbuffering', () => {
  const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  assert.match(server, /X-Accel-Buffering/);
  assert.match(server, /proxyM3u8Cache/);
  assert.match(server, /streamRawPlaylistCache/);
  assert.match(server, /signedUrls/);
});

