/*
 * nozoom.js — KanoDrama (dipasang 18 Des 2026 atas permintaan pemilik)
 * Mencegah pinch-zoom dan double-tap zoom di HP.
 * Untuk mencabut: hapus baris <script src="/nozoom.js"> di index.html dan
 * kembalikan meta viewport ke "width=device-width, initial-scale=1.0, viewport-fit=cover".
 *
 * Yang TIDAK disentuh:
 * - scroll satu jari, klik/tap biasa
 * - player video (area .touch-none / <video>): pinch & double-tap seek
 *   bawaan player tetap jalan
 * - input teks dan elemen interaktif (tautan gerbang iklan, tombol)
 */
(function () {
  'use strict';
  if (window.__kdNoZoom) return;
  window.__kdNoZoom = true;

  // touch-action: manipulation mematikan double-tap zoom di browser modern
  // tanpa menunda/menelan klik. Area player memakai .touch-none sendiri.
  try {
    document.documentElement.style.touchAction = 'manipulation';
    if (document.body) document.body.style.touchAction = 'manipulation';
  } catch (e) {}

  function inPlayerOrInteractive(target) {
    if (!target || typeof target.closest !== 'function') return false;
    return !!target.closest(
      'video, .touch-none, input, textarea, select, [contenteditable="true"]'
    );
  }

  // iOS Safari: gestur pinch.
  ['gesturestart', 'gesturechange', 'gestureend'].forEach(function (type) {
    document.addEventListener(
      type,
      function (e) {
        if (!inPlayerOrInteractive(e.target)) e.preventDefault();
      },
      { passive: false }
    );
  });

  // Pinch dua jari (Android/Chrome): cegah hanya saat >1 sentuhan,
  // scroll satu jari tidak disentuh sama sekali.
  document.addEventListener(
    'touchmove',
    function (e) {
      if (e.touches && e.touches.length > 1 && !inPlayerOrInteractive(e.target)) {
        e.preventDefault();
      }
    },
    { passive: false }
  );

  // Double-tap zoom untuk browser lama yang mengabaikan touch-action.
  // Tap pada tautan/tombol/input/player tidak dicegah agar klik tetap jalan
  // (termasuk tautan gerbang iklan dan double-tap seek player).
  var lastTouchEnd = 0;
  document.addEventListener(
    'touchend',
    function (e) {
      var now = Date.now();
      var t = e.target;
      var interactive =
        inPlayerOrInteractive(t) ||
        (t && typeof t.closest === 'function' &&
          t.closest('a, button, [role="button"]'));
      if (!interactive && now - lastTouchEnd <= 300) {
        e.preventDefault();
      }
      lastTouchEnd = now;
    },
    { passive: false }
  );

  // Pinch trackpad / Ctrl+scroll di desktop (browser mengirimnya sebagai
  // wheel + ctrlKey). Zoom keyboard (Ctrl + "+") tidak bisa dicegah web.
  document.addEventListener(
    'wheel',
    function (e) {
      if (e.ctrlKey || e.metaKey) e.preventDefault();
    },
    { passive: false }
  );
})();
