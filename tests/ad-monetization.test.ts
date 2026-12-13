import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  AD_GATE_BLOCK_SIZE,
  AD_GATE_LINKS,
  adGateBlockRange,
  adGateBlockStart,
  adGateUrlForStep,
  isAdGateUrlForStep,
  needsAdGate,
} from '../src/utils/episodeAdGate';
import {
  AD_GATE_STEP_URLS,
  _resetAdUnlockFallbackForTest,
  _setDbPoolForTest,
  getAdUnlockStatusForActor,
  getEpisodeAdBlockStartServer,
  recordAdBlockUnlock,
} from '../server/db';

// The old Adsterra redirect mechanism was removed (CPM too small):
// no redirect URLs list, no sponsor interstitial, and no trigger
// helpers may remain in shipped code.
//
// Since 14 Dec 2026 the players instead use a LayarDrama-style
// server-verified ad gate (owner-approved, without the Telegram
// free pass): episode 1 free, blocks of 4 episodes, 2 sequential
// sponsor-ad clicks recorded by the server (step 1 = first link,
// step 2 = second link), unlock valid 24 hours, movies gated too.
// The two ad links intentionally include an uplcm.com URL, so
// uplcm.com alone is not forbidden; the old redirect mechanism
// identifiers still are.
const FORBIDDEN =
  /VIDEO_PLAYER_REDIRECT_URLS|triggerVideoEpisodeRedirectAd|shouldTriggerEpisodeRedirect|getNextVideoRedirectUrl|EpisodeSupportModal|adMonetization/i;

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

function read(rel: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), rel), 'utf-8');
}

test('no Adsterra redirect mechanism remains in shipped code', () => {
  assert.equal(
    fs.existsSync(path.resolve(process.cwd(), 'src/utils/adMonetization.ts')),
    false
  );
  assert.equal(
    fs.existsSync(
      path.resolve(process.cwd(), 'src/components/EpisodeSupportModal.tsx')
    ),
    false
  );
  const files = [
    ...walk(path.resolve(process.cwd(), 'src')),
    ...walk(path.resolve(process.cwd(), 'server')),
    path.resolve(process.cwd(), 'server.ts'),
    path.resolve(process.cwd(), 'index.html'),
  ];
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf-8');
    assert.doesNotMatch(content, FORBIDDEN, file);
  }
});

test('index.html loads popunder ad capped at once per 10 minutes', () => {
  const html = read('index.html');
  // Popunder intentionally installed 13 Dec 2026 at owner request,
  // frequency-capped to once per 10 minutes per user via localStorage.
  assert.match(html, /crookedagreement\.com/);
  assert.match(html, /c\.DG9D6/);
  assert.match(html, /kd_popunder_last/);
  assert.match(html, /10 \* 60 \* 1000/);
  // Monetag verification meta tag stays.
  assert.match(html, /monetag/i);
});

test('ad gate modal exists with sequential steps and no Telegram or countdown', () => {
  // The old countdown interstitial is gone; only one gate remains.
  assert.equal(
    fs.existsSync(
      path.resolve(process.cwd(), 'src/components/EpisodeAdInterstitial.tsx')
    ),
    false
  );

  const modal = read('src/components/EpisodeAdGateModal.tsx');
  assert.match(modal, /Akses Gratis KanoDrama/);
  assert.match(modal, /Gratis 4 Episode/);
  assert.match(modal, /Buka Iklan 1 & Lanjut/);
  assert.match(modal, /Buka Iklan 2 & Lanjut/);
  assert.match(modal, /Iklan \$\{step\} dari 2/);
  assert.match(modal, /Asia\/Jakarta/);
  assert.match(modal, /WIB/);
  assert.match(modal, /target="_blank"/);
  assert.match(modal, /rel="noopener noreferrer"/);
  assert.match(modal, /adGateUrlForStep/);
  // No Telegram free pass, no "atau" divider, no countdown.
  assert.doesNotMatch(modal, /telegram|t\.me/i);
  assert.doesNotMatch(modal, /countdown|hitung mundur/i);

  const gate = read('src/utils/episodeAdGate.ts');
  assert.match(
    gate,
    /https:\/\/affectionatestorage\.com\/b\.3MVe0\/P-3jpHv\/b\/mRVNJFZ\/Da0T3\/NwjeYNxuNbjyY\/xzL-Tycu2yNTjRE\/2WNyjLUF/
  );
  assert.match(gate, /https:\/\/uplcm\.com\/4\/12485887/);
  assert.equal(AD_GATE_LINKS.length, 2);
  // Server is the source of truth; old localStorage unlocks are gone.
  assert.doesNotMatch(gate, /kd_adgate|localStorage/);
  assert.match(gate, /\/api\/ads\/unlock-status/);
  assert.match(gate, /\/api\/ads\/unlock/);

  for (const playerFile of [
    'src/components/CinemaVideoPlayer.tsx',
    'src/components/MovieVideoPlayer.tsx',
  ]) {
    const player = read(playerFile);
    assert.match(player, /EpisodeAdGateModal/, playerFile);
    assert.match(player, /useEpisodeAdGate/, playerFile);
    assert.match(player, /isVipCoffeeLover/, playerFile);
    assert.doesNotMatch(player, /EpisodeAdInterstitial|kd_adgate/, playerFile);
  }
  // Single-feature movies are gated as block start 2.
  assert.match(
    read('src/components/MovieVideoPlayer.tsx'),
    /isSingleMovie \? 2 : episodeNumber/
  );
});

test('server enforces exact step URLs, order, table and endpoints', () => {
  const server = read('server.ts');
  assert.match(server, /\/api\/ads\/unlock-status/);
  assert.match(server, /\/api\/ads\/unlock/);
  assert.match(server, /kd_ad_actor/);
  assert.match(server, /ads-unlock-actor:/);
  assert.match(server, /ads-unlock:/);
  assert.match(server, /ads-status:/);
  // No Telegram free pass in the gate endpoints.
  assert.doesNotMatch(server, /freePass/);

  const db = read('server/db.ts');
  assert.match(db, /CREATE TABLE IF NOT EXISTS episode_ad_unlocks/);
  for (const col of [
    'actor_key',
    'media_key',
    'block_start',
    'ad_url',
    'ad_url_2',
    'ads_completed',
    'ip_hash',
    'unlocked_at',
    'expires_at',
  ]) {
    assert.match(db, new RegExp(col), col);
  }
  assert.match(db, /INTERVAL '24 hours'/);
  assert.doesNotMatch(db, /freePass|free_pass/);
  assert.deepEqual([...AD_GATE_STEP_URLS], [...AD_GATE_LINKS]);
});

test('ad gate blocks: episode 1 free, then blocks of four from episode 2', () => {
  assert.equal(AD_GATE_BLOCK_SIZE, 4);
  assert.equal(adGateBlockStart(1), 0);
  for (const ep of [2, 3, 4, 5]) assert.equal(adGateBlockStart(ep), 2);
  for (const ep of [6, 7, 8, 9]) assert.equal(adGateBlockStart(ep), 6);
  for (const ep of [10, 11, 12, 13]) assert.equal(adGateBlockStart(ep), 10);
  assert.equal(adGateBlockStart(14), 14);
  assert.equal(adGateBlockStart(17), 14);
  assert.equal(adGateBlockStart(18), 18);

  // Client and server block math agree.
  for (let ep = 1; ep <= 40; ep += 1) {
    assert.equal(getEpisodeAdBlockStartServer(ep), adGateBlockStart(ep));
  }

  assert.deepEqual(adGateBlockRange(2), { start: 2, end: 5 });
  assert.deepEqual(adGateBlockRange(9), { start: 6, end: 9 });
  assert.deepEqual(adGateBlockRange(13, 12), { start: 10, end: 12 });
  assert.deepEqual(adGateBlockRange(1), { start: 1, end: 1 });

  // Nothing unlocked: episode 1 free, episode 2+ gated.
  assert.equal(needsAdGate(1, []), false);
  assert.equal(needsAdGate(2, []), true);
  assert.equal(needsAdGate(20, []), true);
  // Block [2-5] unlocked: those open, next block still gated.
  assert.equal(needsAdGate(5, [2], 2), false);
  assert.equal(needsAdGate(6, [2], 0), true);
  // Partial progress (1 of 2 ads) does not open the block.
  assert.equal(needsAdGate(3, [], 1), true);

  // Exact URL per step.
  assert.equal(adGateUrlForStep(1), AD_GATE_LINKS[0]);
  assert.equal(adGateUrlForStep(2), AD_GATE_LINKS[1]);
  assert.equal(isAdGateUrlForStep(AD_GATE_LINKS[0], 1), true);
  assert.equal(isAdGateUrlForStep(AD_GATE_LINKS[0], 2), false);
  assert.equal(isAdGateUrlForStep(AD_GATE_LINKS[1], 2), true);
  assert.equal(isAdGateUrlForStep(AD_GATE_LINKS[1], 1), false);
});

test('server unlock flow enforces step order and exact URLs (memory fallback)', async (t) => {
  const savedDatabaseUrl = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  _setDbPoolForTest(null);
  _resetAdUnlockFallbackForTest();
  t.after(() => {
    _resetAdUnlockFallbackForTest();
    _setDbPoolForTest(null);
    if (savedDatabaseUrl !== undefined) {
      process.env.DATABASE_URL = savedDatabaseUrl;
    }
  });

  const actorKey = 'anon_testactor123';
  const mediaKey = 'DramaBoxV2:book-123';
  const [url1, url2] = AD_GATE_STEP_URLS;

  // Fresh actor: nothing unlocked, block [2-5] gated.
  let status = await getAdUnlockStatusForActor(actorKey, mediaKey, 3);
  assert.equal(status.allowed, false);
  assert.equal(status.adsCompleted, 0);
  assert.equal(status.blockStart, 2);
  assert.equal(status.blockEnd, 5);
  assert.deepEqual(status.unlockedBlocks, []);
  // Episode 1 always allowed.
  status = await getAdUnlockStatusForActor(actorKey, mediaKey, 1);
  assert.equal(status.allowed, true);

  // Step 2 before step 1 is rejected.
  let res = await recordAdBlockUnlock({
    actorKey,
    mediaKey,
    episodeNumber: 3,
    adUrl: url2,
    adStep: 2,
  });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'step1_required');

  // Wrong URL for step 1 (the step-2 link) is rejected.
  res = await recordAdBlockUnlock({
    actorKey,
    mediaKey,
    episodeNumber: 3,
    adUrl: url2,
    adStep: 1,
  });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'invalid_ad_url');

  // Unknown URL is rejected.
  res = await recordAdBlockUnlock({
    actorKey,
    mediaKey,
    episodeNumber: 3,
    adUrl: 'https://example.com/ad',
    adStep: 1,
  });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'invalid_ad_url');

  // Invalid step is rejected.
  res = await recordAdBlockUnlock({
    actorKey,
    mediaKey,
    episodeNumber: 3,
    adUrl: url1,
    adStep: 3,
  });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'invalid_ad_step');

  // Step 1 with the exact first link records progress, still locked.
  res = await recordAdBlockUnlock({
    actorKey,
    mediaKey,
    episodeNumber: 3,
    adUrl: url1,
    adStep: 1,
  });
  assert.equal(res.ok, true);
  assert.equal(res.adsCompleted, 1);
  assert.equal(res.allowed, false);

  // Repeating the step-1 URL as step 2 is rejected (wrong URL for step).
  res = await recordAdBlockUnlock({
    actorKey,
    mediaKey,
    episodeNumber: 4,
    adUrl: url1,
    adStep: 2,
  });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'invalid_ad_url');

  // Step 2 with the exact second link unlocks the whole block.
  res = await recordAdBlockUnlock({
    actorKey,
    mediaKey,
    episodeNumber: 5,
    adUrl: url2,
    adStep: 2,
  });
  assert.equal(res.ok, true);
  assert.equal(res.adsCompleted, 2);
  assert.equal(res.allowed, true);
  assert.deepEqual(res.unlockedBlocks, [2]);

  status = await getAdUnlockStatusForActor(actorKey, mediaKey, 2);
  assert.equal(status.allowed, true);
  assert.equal(status.adsCompleted, 2);
  // Next block [6-9] is still gated; other media/actors independent.
  status = await getAdUnlockStatusForActor(actorKey, mediaKey, 7);
  assert.equal(status.allowed, false);
  assert.equal(status.blockStart, 6);
  status = await getAdUnlockStatusForActor(actorKey, 'LK21:movie-1', 2);
  assert.equal(status.allowed, false);
  status = await getAdUnlockStatusForActor('user:someone-else', mediaKey, 3);
  assert.equal(status.allowed, false);
});
