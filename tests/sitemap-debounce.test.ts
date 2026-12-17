import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decideSitemapRefresh,
  SITEMAP_MIN_REBUILD_INTERVAL_MS,
} from '../server/sitemapService.ts';

const NOW = 1_800_000_000_000;

test('sitemap debounce: no healthy cache builds now', () => {
  assert.equal(
    decideSitemapRefresh({
      now: NOW,
      hasHealthyCache: false,
      versionMatches: false,
      expiresAt: 0,
      lastBuildStartedAt: 0,
      lastBuildCompletedAt: 0,
    }),
    'build-now'
  );
});

test('sitemap debounce: fresh version-matched cache is served fresh', () => {
  assert.equal(
    decideSitemapRefresh({
      now: NOW,
      hasHealthyCache: true,
      versionMatches: true,
      expiresAt: NOW + 60_000,
      lastBuildStartedAt: NOW - 1_000,
      lastBuildCompletedAt: NOW - 500,
    }),
    'serve-fresh'
  );
});

test('sitemap debounce: bump inside the interval serves stale and waits', () => {
  assert.equal(
    decideSitemapRefresh({
      now: NOW,
      hasHealthyCache: true,
      versionMatches: false,
      expiresAt: NOW + 60_000,
      lastBuildStartedAt: NOW - 60_000,
      lastBuildCompletedAt: NOW - 30_000,
    }),
    'serve-stale-wait-interval'
  );
});

test('sitemap debounce: bump after the interval schedules one rebuild', () => {
  assert.equal(
    decideSitemapRefresh({
      now: NOW,
      hasHealthyCache: true,
      versionMatches: false,
      expiresAt: NOW - 60_000,
      lastBuildStartedAt: NOW - SITEMAP_MIN_REBUILD_INTERVAL_MS - 1_000,
      lastBuildCompletedAt: NOW - SITEMAP_MIN_REBUILD_INTERVAL_MS,
    }),
    'serve-stale-schedule-rebuild'
  );
});

test('sitemap debounce: expired TTL with matching version also coalesces', () => {
  assert.equal(
    decideSitemapRefresh({
      now: NOW,
      hasHealthyCache: true,
      versionMatches: true,
      expiresAt: NOW - 1,
      lastBuildStartedAt: NOW - 120_000,
      lastBuildCompletedAt: NOW - 90_000,
    }),
    'serve-stale-wait-interval'
  );
});
