import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import type { AddressInfo } from 'node:net';
import {
  groupDramasAcrossProviders,
  normalizeCrossProviderTitleKey,
} from '../src/utils/crossProviderDedup.ts';
import {
  CURATED_PRIMARY_PROVIDERS,
  isCuratedPrimaryProvider,
  isProviderCircuitOpen,
  partitionProviders,
  reportProviderOutcome,
} from '../src/utils/providerCuration.ts';
import type { DramaItem } from '../src/types/drama.ts';

process.env.NODE_ENV = 'test';
process.env.KD_DISABLE_AUTO_LISTEN = '1';
process.env.KD_SKIP_DOTENV = '1';
process.env.KD_DISABLE_DISK_CACHE = '1';
process.env.KD_SKIP_EXTERNAL_FETCH = '1';
delete process.env.DATABASE_URL;
delete process.env.ADMIN_PAYOUT_SECRET;
process.env.SESSION_SECRET = 'test-session-secret-overhaul';
process.env.STREAM_SIGNING_SECRET = 'test-signing-secret-overhaul';

const serverModule = await import('../server.ts');

test('cross-provider deduplication merges identical titles and preserves alternate server sources', () => {
  const sample: DramaItem[] = [
    {
      bookId: '101',
      title: 'CEO Rahasia di Pesta (Dubbing Indo)',
      cover: '',
      description: 'Versi dubbing',
      chapterCount: 40,
      tags: ['CEO'],
      isVip: false,
      provider: 'DramaBoxV2',
    },
    {
      bookId: '202',
      title: 'CEO Rahasia di Pesta',
      cover: 'https://cdn.example.com/poster.jpg',
      description: 'Versi lengkap',
      chapterCount: 85,
      tags: ['CEO', 'Romance'],
      isVip: true,
      provider: 'NetShort',
    },
    {
      bookId: '303',
      title: 'Balas Dendam Sang Pewaris',
      cover: 'https://cdn.example.com/revenge.jpg',
      description: 'Kisah pewaris',
      chapterCount: 60,
      tags: ['Revenge'],
      isVip: false,
      provider: 'AnyReel',
    },
  ];

  assert.equal(
    normalizeCrossProviderTitleKey('CEO Rahasia di Pesta (Dubbing Indo)'),
    normalizeCrossProviderTitleKey('CEO Rahasia di Pesta')
  );

  const grouped = groupDramasAcrossProviders(sample);
  assert.equal(grouped.length, 2);

  const merged = grouped[0];
  assert.equal(merged.provider, 'NetShort');
  assert.ok(merged.alternateSources);
  assert.equal(merged.alternateSources.length, 1);
  assert.equal(merged.alternateSources[0].provider, 'DramaBoxV2');
});

test('provider curation prioritizes curated primary list and opens client circuit breaker after consecutive failures', () => {
  assert.ok(CURATED_PRIMARY_PROVIDERS.length >= 10);
  assert.equal(isCuratedPrimaryProvider('DramaBoxV2'), true);
  assert.equal(isCuratedPrimaryProvider('TestOtherServer'), false);

  reportProviderOutcome('TestFlakyProv', false);
  reportProviderOutcome('TestFlakyProv', false);
  reportProviderOutcome('TestFlakyProv', false);
  assert.equal(isProviderCircuitOpen('TestFlakyProv'), true);

  reportProviderOutcome('TestFlakyProv', true);
  assert.equal(isProviderCircuitOpen('TestFlakyProv'), false);

  const { curatedActive, secondaryActive, degraded } = partitionProviders([
    'DramaBoxV2',
    'NetShort',
    'TestOtherServer' as never,
  ]);
  assert.deepEqual(curatedActive, ['DramaBoxV2', 'NetShort']);
  assert.equal(secondaryActive.length, 1);
  assert.equal(degraded.length, 0);
});

test('server admin auth claim/login, provider telemetry, episode check, and /reels + /admin routes respond properly', async () => {
  const { app } = await serverModule.createServerApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${address.port}`;

  try {
    // 1. Check auth mode when ADMIN_PAYOUT_SECRET is unset
    const modeRes = await fetch(`${base}/api/admin/auth-mode`);
    assert.equal(modeRes.status, 200);
    const modeJson = (await modeRes.json()) as {
      ok: boolean;
      configuredViaEnv: boolean;
      claimed: boolean;
    };
    assert.equal(modeJson.ok, true);
    assert.equal(modeJson.configuredViaEnv, false);
    assert.equal(modeJson.claimed, false);

    // 2. Claim first-run admin passcode & login
    const claimRes = await fetch(`${base}/api/admin/claim-passcode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'KanoAdminPass123' }),
    });
    assert.equal(claimRes.status, 201);
    const claimJson = (await claimRes.json()) as { ok: boolean; token?: string };
    assert.equal(claimJson.ok, true);
    assert.ok(claimJson.token && claimJson.token.startsWith('kdadm.'));

    // 3. Re-claiming after already set must return 409
    const secondClaimRes = await fetch(`${base}/api/admin/claim-passcode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'AnotherPass1234' }),
    });
    assert.equal(secondClaimRes.status, 409);

    // 4. Unauthorized admin overview must return 401
    const unauthOverview = await fetch(`${base}/api/admin/overview`);
    assert.equal(unauthOverview.status, 401);

    // 5. Authorized admin overview works with Bearer token
    const overviewRes = await fetch(`${base}/api/admin/overview`, {
      headers: { Authorization: `Bearer ${claimJson.token}` },
    });
    assert.equal(overviewRes.status, 200);
    const overviewJson = (await overviewRes.json()) as {
      ok: boolean;
      providerHealth: { providers: unknown[] };
    };
    assert.equal(overviewJson.ok, true);
    assert.ok(Array.isArray(overviewJson.providerHealth?.providers));

    // 6. Provider health telemetry & circuit breaker tracking
    for (let i = 0; i < 4; i++) {
      await fetch(`${base}/api/provider-health/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'SlowUnitTestProv', ok: false, latencyMs: 4200 }),
      });
    }
    const healthRes = await fetch(`${base}/api/provider-health/status`);
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json()) as {
      ok: boolean;
      degradedProviders: string[];
    };
    assert.equal(healthJson.ok, true);
    assert.ok(healthJson.degradedProviders.includes('SlowUnitTestProv'));

    // 7. Watchlist episode check endpoint returns valid array shape
    const epCheckRes = await fetch(`${base}/api/notifications/check-episodes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [{ bookId: '999', provider: 'DramaBoxV2', knownChapters: 10 }],
      }),
    });
    assert.equal(epCheckRes.status, 200);
    const epCheckJson = (await epCheckRes.json()) as { ok: boolean; updates: unknown[] };
    assert.equal(epCheckJson.ok, true);
    assert.ok(Array.isArray(epCheckJson.updates));

    // 8. /reels and /admin SSR/boot routes return 200 OK (and /admin is noindex)
    const [reelsRes, adminRes] = await Promise.all([
      fetch(`${base}/reels`),
      fetch(`${base}/admin`),
    ]);
    assert.equal(reelsRes.status, 200);
    assert.equal(adminRes.status, 200);
    const adminHtml = await adminRes.text();
    assert.match(adminHtml, /noindex/i);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
});
