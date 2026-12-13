import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// The Adsterra redirect mechanism was removed (CPM too small): no redirect
// URLs, no sponsor interstitial, and no trigger helpers may remain in
// shipped code. This file guards against the mechanism being re-added.
const FORBIDDEN =
  /uplcm\.com|VIDEO_PLAYER_REDIRECT_URLS|triggerVideoEpisodeRedirectAd|shouldTriggerEpisodeRedirect|getNextVideoRedirectUrl|EpisodeSupportModal|adMonetization/i;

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
