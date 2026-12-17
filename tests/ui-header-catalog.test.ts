import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const read = (f: string) => fs.readFileSync(path.join(process.cwd(), f), 'utf8');

// Owner request 17 Dec 2026: the header search icon becomes the language
// picker (search remains in the bottom nav), and catalogs render as a
// wrapping grid, 4 per row on phones.
test('header shows language switcher instead of search trigger', () => {
  const nav = read('src/components/Navbar.tsx');
  assert.ok(!nav.includes('onClick={onOpenSearchModal}'), 'search trigger removed');
  const headerZone = nav.slice(nav.indexOf('Right Zone'));
  assert.ok(headerZone.includes('<LanguageSwitcher'), 'language switcher in header');
  assert.ok(!nav.includes('hidden sm:block">\n            <LanguageSwitcher'), 'not hidden on phones');
});

test('catalog grids are 4 per row on phones', () => {
  for (const f of [
    'src/components/CarouselRow.tsx',
    'src/App.tsx',
    'src/components/ExploreView.tsx',
    'src/components/MoviesView.tsx',
  ]) {
    const src = read(f);
    assert.ok(src.includes('grid grid-cols-4'), `${f} has 4-column catalog grid`);
    assert.ok(!src.includes('grid grid-cols-2 sm:grid-cols-3'), `${f} no 2-column catalog grid`);
  }
  const row = read('src/components/CarouselRow.tsx');
  assert.ok(!row.includes('overflow-x-auto'), 'home rows no longer scroll sideways');
});
