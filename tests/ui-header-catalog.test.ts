import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const read = (f: string) => fs.readFileSync(path.join(process.cwd(), f), 'utf8');

// Owner request 17 Dec 2026: the header search icon becomes the language
// picker (search remains in the bottom nav). The 4-per-row catalog grid
// from the same evening was reverted the same night at the owner's request,
// so catalog layout is intentionally not locked here.
test('header shows language switcher instead of search trigger', () => {
  const nav = read('src/components/Navbar.tsx');
  assert.ok(!nav.includes('onClick={onOpenSearchModal}'), 'search trigger removed');
  const headerZone = nav.slice(nav.indexOf('Right Zone'));
  assert.ok(headerZone.includes('<LanguageSwitcher'), 'language switcher in header');
  assert.ok(!nav.includes('hidden sm:block">\n            <LanguageSwitcher'), 'not hidden on phones');
});


// Owner request 17 Dec 2026 (night): provider badge with logo on the poster
// (like the reference screenshot, KanoDrama red theme) and total views must
// never be truncated on cards.
test('poster cards show provider badge and untruncated views', () => {
  const card = read('src/components/DramaCard.tsx');
  assert.ok(card.includes('<ProviderBadge provider={drama.provider}'), 'provider badge on poster');
  assert.ok(!card.includes('font-medium truncate'), 'views not truncated');
  assert.ok(card.includes('whitespace-nowrap'), 'meta row does not clip views');
  const search = read('src/components/SearchModal.tsx');
  assert.ok(search.includes('<ProviderBadge provider={item.provider}'), 'search poster badge');
});

// Owner report 17 Dec 2026 (night): MeloLo posters missing on home. Root
// cause was cover-less generic "Episode 1" MeloLo rows reaching Trending;
// home sections must only carry items that actually have a poster.
test('home sections filter out cover-less items', () => {
  const home = read('server/homeCache.ts');
  assert.ok(home.includes('function hasPosterCover'), 'poster guard exists');
  assert.ok(home.includes('payload.trendingTop.filter(hasPosterCover)'), 'trending filtered');
  assert.ok(home.includes('!hasPosterCover(hydrated)'), 'watched rows filtered');
});

// Owner report 17 Dec 2026 22:47 WIB: cover-less MeloLo "Episode 1"
// (822 views) still topped Trending because /api/trending was unfiltered
// and the client re-sorted merged feeds by views.
test('trending endpoint and client merge drop cover-less generic rows', () => {
  const server = read('server.ts');
  const app = read('src/App.tsx');
  assert.ok(server.includes('if (!cover) return null;'), 'trending endpoint requires poster');
  assert.ok(server.includes('limit + offset + 60'), 'trending refills after filtering');
  assert.ok(app.includes('if (!item.cover || !item.cover.trim()) return;'), 'client trending guard');
});
