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

