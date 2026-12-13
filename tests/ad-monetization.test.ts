import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  AD_GATE_COUNTDOWN_SECONDS,
  AD_GATE_LINKS,
  adGateBlockIndex,
  adGateBlockRange,
  adGateStorageKey,
  needsAdGate,
  readUnlockedBlocks,
  unlockBlock,
  type AdGateStorage,
} from '../src/utils/episodeAdGate';

// The old Adsterra redirect mechanism was removed (CPM too small):
// no redirect URLs list, no sponsor interstitial, and no trigger
// helpers may remain in shipped code.
//
// Since 13 Dec 2026 the episode player instead shows a countdown
// ad interstitial (optional ad clicks, never forced) before each
// locked 5-episode block. Its two ad links intentionally include
// an uplcm.com URL, so uplcm.com alone is no longer forbidden;
// the old redirect mechanism identifiers still are.
const FORBIDDEN =
  /VIDEO_PLAYER_REDIRECT_URLS|triggerVideoEpisodeRedirectAd|shouldTriggerEpisodeRedirect|getNextVideoRedirectUrl|EpisodeSupportModal|adMonetization/i;

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx|html|js|css)$/.test(entry.name)) out.push(full);
  }
  return out;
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
    path.resolve(process.cwd(), 'index.html'),
  ];
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf-8');
    assert.doesNotMatch(content, FORBIDDEN, file);
  }
});

test('index.html loads popunder ad capped at once per 10 minutes', () => {
  const html = fs.readFileSync(
    path.resolve(process.cwd(), 'index.html'),
    'utf-8'
  );
  // Popunder intentionally installed 13 Dec 2026 at owner request,
  // frequency-capped to once per 10 minutes per user via localStorage.
  assert.match(html, /crookedagreement\.com/);
  assert.match(html, /c\.DG9D6/);
  assert.match(html, /kd_popunder_last/);
  assert.match(html, /10 \* 60 \* 1000/);
});

test('episode ad interstitial exists with both ad links and countdown', () => {
  const modal = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/EpisodeAdInterstitial.tsx'),
    'utf-8'
  );
  assert.match(modal, /AD_GATE_LINKS/);
  assert.match(modal, /target="_blank"/);
  assert.match(modal, /rel="noopener noreferrer"/);
  assert.match(modal, /AD_GATE_COUNTDOWN_SECONDS/);

  const gate = fs.readFileSync(
    path.resolve(process.cwd(), 'src/utils/episodeAdGate.ts'),
    'utf-8'
  );
  assert.match(
    gate,
    /https:\/\/affectionatestorage\.com\/b\.3MVe0\/P-3jpHv\/b\/mRVNJFZ\/Da0T3\/NwjeYNxuNbjyY\/xzL-Tycu2yNTjRE\/2WNyjLUF/
  );
  assert.match(gate, /https:\/\/uplcm\.com\/4\/12485887/);
  assert.equal(AD_GATE_LINKS.length, 2);
  assert.equal(AD_GATE_COUNTDOWN_SECONDS, 10);

  const player = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/CinemaVideoPlayer.tsx'),
    'utf-8'
  );
  assert.match(player, /EpisodeAdInterstitial/);
  assert.match(player, /needsAdGate/);
});

test('ad gate blocks: episode 1 free, then blocks of five from episode 2', () => {
  assert.equal(adGateBlockIndex(1), -1);
  for (const ep of [2, 3, 4, 5, 6]) assert.equal(adGateBlockIndex(ep), 0);
  for (const ep of [7, 8, 9, 10, 11]) assert.equal(adGateBlockIndex(ep), 1);
  for (const ep of [12, 13, 14, 15, 16])
    assert.equal(adGateBlockIndex(ep), 2);
  assert.equal(adGateBlockIndex(17), 3);
  assert.equal(adGateBlockIndex(21), 3);
  assert.equal(adGateBlockIndex(22), 4);

  assert.deepEqual(adGateBlockRange(0), { start: 2, end: 6 });
  assert.deepEqual(adGateBlockRange(1), { start: 7, end: 11 });
  assert.deepEqual(adGateBlockRange(2), { start: 12, end: 16 });
});

test('ad gate unlock state persists per drama in storage', () => {
  const backing = new Map<string, string>();
  const storage: AdGateStorage = {
    getItem: (key) => backing.get(key) ?? null,
    setItem: (key, value) => {
      backing.set(key, value);
    },
  };
  const dramaId = 'DramaBoxV2:book-123';

  // Nothing unlocked: episode 1 free, episode 2+ gated.
  assert.equal(needsAdGate(1, readUnlockedBlocks(dramaId, storage)), false);
  assert.equal(needsAdGate(2, readUnlockedBlocks(dramaId, storage)), true);
  assert.equal(needsAdGate(20, readUnlockedBlocks(dramaId, storage)), true);

  // Unlock block 0 ([2-6]): those episodes open, block 1 still gated.
  unlockBlock(dramaId, 0, storage);
  assert.equal(backing.has(adGateStorageKey(dramaId)), true);
  assert.equal(needsAdGate(6, readUnlockedBlocks(dramaId, storage)), false);
  assert.equal(needsAdGate(7, readUnlockedBlocks(dramaId, storage)), true);

  // Jumping far ahead gates only the destination block; unlocking it
  // does not unlock the blocks in between.
  unlockBlock(dramaId, 3, storage);
  assert.equal(needsAdGate(17, readUnlockedBlocks(dramaId, storage)), false);
  assert.equal(needsAdGate(12, readUnlockedBlocks(dramaId, storage)), true);

  // Other dramas have independent state.
  assert.equal(
    needsAdGate(2, readUnlockedBlocks('DramaBoxV2:other', storage)),
    true
  );

  // Corrupt storage degrades to "nothing unlocked", never throws.
  backing.set(adGateStorageKey(dramaId), 'not-json');
  assert.deepEqual(readUnlockedBlocks(dramaId, storage), []);
});
