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
  assert.ok(server.includes('tempHealthyOnly ? 180 : 60'), 'trending refills after filtering');
  assert.ok(app.includes('if (!item.cover || !item.cover.trim()) return;'), 'client trending guard');
});

// Audit 18 Dec 2026 item 8: poster provider badge truncated to
// "MeloL…"/"DramaBo…". Short official labels + compact xs badge.
test('provider badge labels are short and xs badge is compact', () => {
  const badge = read('src/components/ProviderBadge.tsx');
  assert.ok(badge.includes("label: 'MeloLo',"), 'MeloLo short label');
  assert.ok(badge.includes("label: 'DramaBox',"), 'DramaBox short label');
  assert.ok(!badge.includes("label: 'MeloLo V2'"), 'no V2 suffix on badge');
  assert.ok(badge.includes("text-[9px]"), 'compact xs font');
  const card = read('src/components/DramaCard.tsx');
  assert.ok(card.includes('max-w-[calc(100%-3.25rem)]'), 'badge clears + button');
});

// Audit 18 Dec 2026 item 9: Pasang App banner appeared immediately on
// the first visit over content. Now: 45s delay, second visit onwards,
// dismissal remembered 90 days.
test('install banner is delayed, not first-visit, dismissal remembered', () => {
  const banner = read('src/components/PWAInstallBanner.tsx');
  assert.ok(banner.includes('BANNER_SHOW_DELAY_MS = 45_000'), '45s delay');
  assert.ok(banner.includes('!bannerVisitEligible'), 'not first visit');
  const hook = read('src/hooks/usePWAInstall.ts');
  assert.ok(hook.includes('BANNER_MIN_VISITS = 2'), 'second visit onwards');
  assert.ok(hook.includes('90 * 24 * 60 * 60 * 1000'), '90-day dismissal');
});

// Audit 18 Dec 2026 item 12: generic/cover-less rows filtered in
// Explore/Film/search like home/trending (catalog q=episode was 40/60 bad).
test('explore, movies and search drop cover-less generic rows', () => {
  const db = read('server/db.ts');
  assert.ok(db.includes("COALESCE(TRIM(cover), '') <> ''"), 'catalog requires cover');
  assert.ok(db.includes("'^episode"), 'catalog drops generic titles');
  const movies = read('src/services/movieService.ts');
  assert.ok(movies.includes('isDisplayableMovieItem'), 'movie guard exists');
  assert.ok(
    (movies.match(/filter\(isDisplayableMovieItem\)/g) || []).length >= 9,
    'all movie list/search paths filtered'
  );
  const providers = read('src/services/dramaProviders.ts');
  assert.ok(providers.includes('if (!cover) return null;'), 'drama list guard');
  const explore = read('src/components/ExploreView.tsx');
  assert.ok(explore.includes('item.cover && item.cover.trim()'), 'explore guard');
});
