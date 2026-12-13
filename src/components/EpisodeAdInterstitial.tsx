import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import {
  AD_GATE_COUNTDOWN_SECONDS,
  AD_GATE_LINKS,
  adGateBlockRange,
} from '../utils/episodeAdGate';

interface EpisodeAdInterstitialProps {
  open: boolean;
  /** Episode the viewer is about to play. */
  episodeNumber: number;
  /** Block index that will be unlocked after the countdown. */
  blockIndex: number;
  language?: string;
  onContinue: () => void;
  onCancel: () => void;
}

const COPY = {
  id: {
    title: 'Sebentar, ya!',
    body: (start: number, end: number) =>
      `Episode ${start}–${end} akan terbuka setelah hitung mundur selesai. Iklan di bawah ini membantu kami tetap gratis — boleh diklik, tidak wajib.`,
    adButton: (n: number) => `Lihat Iklan ${n}`,
    wait: (s: number) => `Lanjut dalam ${s} detik…`,
    continueLabel: 'Lanjut Nonton',
    closeLabel: 'Tutup',
  },
  en: {
    title: 'Just a moment!',
    body: (start: number, end: number) =>
      `Episodes ${start}–${end} will unlock when the countdown ends. The ads below help keep us free — clicking is optional, never required.`,
    adButton: (n: number) => `View Ad ${n}`,
    wait: (s: number) => `Continue in ${s}s…`,
    continueLabel: 'Continue Watching',
    closeLabel: 'Close',
  },
  ms: {
    title: 'Sebentar ya!',
    body: (start: number, end: number) =>
      `Episod ${start}–${end} akan dibuka selepas kiraan detik tamat. Iklan di bawah membantu kami kekal percuma — boleh diklik, tidak wajib.`,
    adButton: (n: number) => `Lihat Iklan ${n}`,
    wait: (s: number) => `Sambung dalam ${s} saat…`,
    continueLabel: 'Sambung Menonton',
    closeLabel: 'Tutup',
  },
} as const;

function pickCopy(language?: string) {
  if (language === 'id') return COPY.id;
  if (language === 'ms') return COPY.ms;
  if (language === 'en') return COPY.en;
  return COPY.id;
}

/**
 * Countdown ad interstitial shown before a locked 5-episode block.
 * Ad clicks are optional; the continue button activates purely on
 * the countdown. This is intentionally NOT a forced-click gate.
 */
export const EpisodeAdInterstitial: React.FC<EpisodeAdInterstitialProps> = ({
  open,
  episodeNumber,
  blockIndex,
  language,
  onContinue,
  onCancel,
}) => {
  const [secondsLeft, setSecondsLeft] = useState(AD_GATE_COUNTDOWN_SECONDS);
  const copy = pickCopy(language);
  const range = adGateBlockRange(blockIndex);

  useEffect(() => {
    if (!open) return;
    setSecondsLeft(AD_GATE_COUNTDOWN_SECONDS);
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [open, episodeNumber, blockIndex]);

  if (!open) return null;

  const ready = secondsLeft <= 0;

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/80 backdrop-blur-sm px-4"
      role="dialog"
      aria-modal="true"
      aria-label={copy.title}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
    >
      <div className="relative w-full max-w-sm rounded-3xl bg-[#141418] border border-white/15 shadow-[0_24px_60px_rgba(0,0,0,0.9)] p-6 text-center">
        <button
          type="button"
          onClick={onCancel}
          aria-label={copy.closeLabel}
          className="absolute top-3 right-3 p-1.5 rounded-full text-[#A1A1AA] hover:text-white hover:bg-white/10 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>

        <h2 className="text-lg font-bold text-white">{copy.title}</h2>
        <p className="mt-2 text-sm leading-relaxed text-[#D4D4D8]">
          {copy.body(range.start, range.end)}
        </p>

        <div className="mt-5 flex flex-col gap-2.5">
          {AD_GATE_LINKS.map((href, idx) => (
            <a
              key={href}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full min-h-[44px] inline-flex items-center justify-center rounded-2xl bg-white/10 hover:bg-white/15 active:bg-white/20 border border-white/15 text-sm font-semibold text-white transition-colors"
            >
              {copy.adButton(idx + 1)}
            </a>
          ))}
        </div>

        <button
          type="button"
          disabled={!ready}
          onClick={onContinue}
          className={
            ready
              ? 'mt-5 w-full min-h-[48px] rounded-2xl bg-[var(--cd-accent)] text-white text-sm font-bold transition-opacity hover:opacity-90'
              : 'mt-5 w-full min-h-[48px] rounded-2xl bg-white/10 text-[#A1A1AA] text-sm font-bold cursor-not-allowed'
          }
        >
          {ready ? copy.continueLabel : copy.wait(secondsLeft)}
        </button>
      </div>
    </div>
  );
};
