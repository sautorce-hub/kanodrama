import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const read = (f: string) => fs.readFileSync(path.join(process.cwd(), f), 'utf8');

// Owner decision 18 Dec 2026: the site must not pinch/double-tap zoom on
// phones. public/nozoom.js + locked viewport; player gestures untouched.
test('nozoom script is installed and viewport is locked', () => {
  const html = read('index.html');
  assert.ok(html.includes('<script src="/nozoom.js"></script>'), 'nozoom.js loaded');
  const viewports = html.match(/<meta name="viewport"[^>]*>/g) || [];
  assert.equal(viewports.length, 1, 'exactly one viewport meta');
  assert.ok(viewports[0].includes('maximum-scale=1.0'), 'maximum-scale locked');
  assert.ok(viewports[0].includes('user-scalable=no'), 'user-scalable off');
  assert.ok(viewports[0].includes('viewport-fit=cover'), 'viewport-fit kept');
});

test('nozoom blocks pinch/double-tap but spares player and inputs', () => {
  const js = read('public/nozoom.js');
  for (const needle of ['gesturestart', 'gesturechange', 'touchstart', 'touchmove', 'touchend', 'pan-x pan-y', 'passive: false']) {
    assert.ok(js.includes(needle), `handles ${needle}`);
  }
  // manipulation = pan-x pan-y pinch-zoom: it ALLOWS pinch. That was the
  // 18 Dec bug where the site still zoomed; never reintroduce it here.
  assert.ok(!js.includes("touchAction = 'manipulation'"), 'no manipulation touch-action');
  const css = read('src/index.css');
  assert.ok(css.includes('touch-action: pan-x pan-y'), 'CSS blocks pinch-zoom token');
  assert.ok(js.includes('e.touches.length > 1'), 'only multi-touch pinch blocked');
  assert.ok(js.includes('.touch-none'), 'player area excluded');
  assert.ok(js.includes('input, textarea, select'), 'text inputs excluded');
});
