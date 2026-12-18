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

  // touch-action WAJIB "pan-x pan-y" TANPA token pinch-zoom.
  // "manipulation" adalah alias pan-x pan-y PINCH-ZOOM, jadi pinch tetap
  // diizinkan browser — itu penyebab versi pertama masih bisa di-zoom.
  // Script ini dimuat di <head> sebelum <body> ada, jadi body dipasang
  // saat DOMContentLoaded. CSS di src/index.css memasang nilai yang sama
  // pada html/body/#root sebagai lapis utama.
  function applyTouchAction() {
    try {
      document.documentElement.style.touchAction = 'pan-x pan-y';
      if (document.body) document.body.style.touchAction = 'pan-x pan-y';
    } catch (e) {}
  }
  applyTouchAction();
  if (!document.body) {
    document.addEventListener('DOMContentLoaded', applyTouchAction);
  }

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

  // Pinch dua jari (Android/Chrome): cegah sejak jari kedua turun
  // (touchstart) dan selama bergerak (touchmove), hanya saat >1 sentuhan.
  // Scroll satu jari tidak disentuh sama sekali. passive:false wajib,
  // kalau tidak preventDefault diabaikan browser.
  document.addEventListener(
    'touchstart',
    function (e) {
      if (e.touches && e.touches.length > 1 && !inPlayerOrInteractive(e.target)) {
        e.preventDefault();
      }
    },
    { passive: false }
  );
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
