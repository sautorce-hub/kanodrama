import React, { useEffect, useState } from 'react';
import {
  Check,
  Clapperboard,
  Clock,
  ExternalLink,
  Loader2,
  Lock,
  Play,
  Sparkles,
  Unlock,
  X,
} from 'lucide-react';
import { adGateBlockRange, adGateUrlForStep } from '../utils/episodeAdGate';
import type { DramaItem } from '../types/drama';

interface EpisodeAdGateModalProps {
  open: boolean;
  drama: DramaItem | null;
  /** Gate episode: real episode, or 2 for a single-feature movie. */
  targetEpisode: number;
  totalEpisodes?: number;
  /** True for a single-feature movie (no episode range copy). */
  isMovie?: boolean;
  adStep: 1 | 2;
  unlocking?: boolean;
  unlockError?: string | null;
  language?: string;
  onAdClick: (adUrl: string, adStep: 1 | 2) => void | Promise<void>;
  onCancel: () => void;
}

interface GateCopy {
  brandTag: string;
  freeBlockBadge: (start: number, end: number) => string;
  movieBadge: string;
  ofEpisodes: (total: number) => string;
  stepProgress: (step: 1 | 2) => string;
  stepDotLabel: (step: 1 | 2) => string;
  messageStep1: (start: number, end: number) => string;
  messageStep2: (start: number, end: number) => string;
  movieMessageStep1: string;
  movieMessageStep2: string;
  requirementHintStep1: string;
  requirementHintStep2: string;
  movieRequirementHintStep1: string;
  movieRequirementHintStep2: string;
  subNote: string;
  continueBtnStep1: string;
  continueBtnStep2: string;
  verifyingStep: (step: 1 | 2) => string;
  cancelBtn: string;
  closeLabel: string;
  lockedOverlay: string;
}

const GATE_COPY: Record<'id' | 'en' | 'ms', GateCopy> = {
  id: {
    brandTag: 'Akses Gratis KanoDrama',
    freeBlockBadge: (start, end) => `Gratis 4 Episode (Ep ${start}–${end})`,
    movieBadge: 'Gratis Nonton Film Ini',
    ofEpisodes: (total) => `${total} Eps`,
    stepProgress: (step) => `Iklan ${step} dari 2`,
    stepDotLabel: (step) => `Iklan ${step}`,
    messageStep1: (start, end) =>
      `Buka 2 iklan sponsor berurutan untuk membuka 4 episode gratis (Episode ${start} hingga ${end}). Mulai dengan Iklan 1 terlebih dahulu.`,
    messageStep2: (start, end) =>
      `Satu langkah lagi! Buka Iklan 2 untuk langsung menonton Episode ${start} hingga ${end} tanpa gangguan.`,
    movieMessageStep1:
      'Buka 2 iklan sponsor berurutan untuk menonton film ini secara gratis. Mulai dengan Iklan 1 terlebih dahulu.',
    movieMessageStep2:
      'Satu langkah lagi! Buka Iklan 2 untuk langsung menonton film ini tanpa gangguan.',
    requirementHintStep1:
      'Kamu harus membuka 2 iklan untuk membuka 4 episode ini.',
    requirementHintStep2:
      'Kamu harus membuka 2 iklan untuk membuka 4 episode ini. Iklan 1 selesai, lanjut ke Iklan 2.',
    movieRequirementHintStep1:
      'Kamu harus membuka 2 iklan untuk menonton film ini.',
    movieRequirementHintStep2:
      'Kamu harus membuka 2 iklan untuk menonton film ini. Iklan 1 selesai, lanjut ke Iklan 2.',
    subNote:
      'Iklan terbuka di tab baru melalui klik langsung dan progres tersimpan aman di server.',
    continueBtnStep1: 'Buka Iklan 1 & Lanjut',
    continueBtnStep2: 'Buka Iklan 2 & Lanjut',
    verifyingStep: (step) => `Memverifikasi Iklan ${step}...`,
    cancelBtn: 'Tutup',
    closeLabel: 'Tutup',
    lockedOverlay: 'Buka 2 iklan untuk lanjut menonton',
  },
  en: {
    brandTag: 'KanoDrama Free Access',
    freeBlockBadge: (start, end) => `4 Free Episodes (Ep ${start}–${end})`,
    movieBadge: 'Watch This Movie Free',
    ofEpisodes: (total) => `${total} Eps`,
    stepProgress: (step) => `Ad ${step} of 2`,
    stepDotLabel: (step) => `Ad ${step}`,
    messageStep1: (start, end) =>
      `Open 2 sponsor ads in sequence to unlock 4 consecutive episodes for free (Episodes ${start} to ${end}). Start with Ad 1 first.`,
    messageStep2: (start, end) =>
      `One step left! Open Ad 2 now to unlock and watch Episodes ${start} to ${end}.`,
    movieMessageStep1:
      'Open 2 sponsor ads in sequence to watch this movie for free. Start with Ad 1 first.',
    movieMessageStep2:
      'One step left! Open Ad 2 now to watch this movie right away.',
    requirementHintStep1:
      'You must open 2 ads to unlock these 4 episodes.',
    requirementHintStep2:
      'You must open 2 ads to unlock these 4 episodes. Ad 1 completed, continue to Ad 2.',
    movieRequirementHintStep1: 'You must open 2 ads to watch this movie.',
    movieRequirementHintStep2:
      'You must open 2 ads to watch this movie. Ad 1 completed, continue to Ad 2.',
    subNote:
      'Each ad opens in a new tab on your click, and your progress is saved on the server.',
    continueBtnStep1: 'Open Ad 1 & Continue',
    continueBtnStep2: 'Open Ad 2 & Continue',
    verifyingStep: (step) => `Verifying Ad ${step}...`,
    cancelBtn: 'Close',
    closeLabel: 'Close',
    lockedOverlay: 'Open 2 ads to keep watching',
  },
  ms: {
    brandTag: 'Akses Percuma KanoDrama',
    freeBlockBadge: (start, end) => `Percuma 4 Episod (Ep ${start}–${end})`,
    movieBadge: 'Tonton Filem Ini Percuma',
    ofEpisodes: (total) => `${total} Eps`,
    stepProgress: (step) => `Iklan ${step} daripada 2`,
    stepDotLabel: (step) => `Iklan ${step}`,
    messageStep1: (start, end) =>
      `Buka 2 iklan penaja berturut-turut untuk membuka 4 episod percuma (Episod ${start} hingga ${end}). Mulakan dengan Iklan 1.`,
    messageStep2: (start, end) =>
      `Satu langkah lagi! Buka Iklan 2 untuk terus menonton Episod ${start} hingga ${end}.`,
    movieMessageStep1:
      'Buka 2 iklan penaja berturut-turut untuk menonton filem ini secara percuma. Mulakan dengan Iklan 1.',
    movieMessageStep2:
      'Satu langkah lagi! Buka Iklan 2 untuk terus menonton filem ini.',
    requirementHintStep1:
      'Anda mesti membuka 2 iklan untuk membuka 4 episod ini.',
    requirementHintStep2:
      'Anda mesti membuka 2 iklan untuk membuka 4 episod ini. Iklan 1 selesai, teruskan ke Iklan 2.',
    movieRequirementHintStep1:
      'Anda mesti membuka 2 iklan untuk menonton filem ini.',
    movieRequirementHintStep2:
      'Anda mesti membuka 2 iklan untuk menonton filem ini. Iklan 1 selesai, teruskan ke Iklan 2.',
    subNote:
      'Iklan dibuka pada tab baharu melalui klik anda dan kemajuan disimpan di pelayan.',
    continueBtnStep1: 'Buka Iklan 1 & Teruskan',
    continueBtnStep2: 'Buka Iklan 2 & Teruskan',
    verifyingStep: (step) => `Mengesahkan Iklan ${step}...`,
    cancelBtn: 'Tutup',
    closeLabel: 'Tutup',
    lockedOverlay: 'Buka 2 iklan untuk terus menonton',
  },
};

function pickCopy(language?: string): GateCopy {
  if (language === 'en') return GATE_COPY.en;
  if (language === 'ms') return GATE_COPY.ms;
  return GATE_COPY.id;
}

/** Live Western Indonesian Time (WIB) clock, ticking every second. */
function useWibClock(active: boolean): string {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  const formatted = new Date(now).toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZone: 'Asia/Jakarta',
  });
  return `${formatted} WIB`;
}

/**
 * Ad gate modal in the KanoDrama theme (--cd-* tokens): poster +
 * title header, free-block badge, live WIB clock, step progress and
 * one big gradient anchor button. Step 1 opens the first sponsor
 * link, step 2 the second; each click is recorded by the server.
 * There is intentionally no alternative free pass.
 */
export const EpisodeAdGateModal: React.FC<EpisodeAdGateModalProps> = ({
  open,
  drama,
  targetEpisode,
  totalEpisodes = 0,
  isMovie = false,
  adStep,
  unlocking = false,
  unlockError = null,
  language,
  onAdClick,
  onCancel,
}) => {
  const [thumbBroken, setThumbBroken] = useState(false);
  const wibClock = useWibClock(open);

  useEffect(() => {
    setThumbBroken(false);
  }, [drama?.bookId, drama?.cover]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  }, [open, onCancel]);

  if (!open || !drama) return null;

  const copy = pickCopy(language);
  const effectiveTotal = totalEpisodes > 0 ? totalEpisodes : drama.chapterCount;
  const { start, end } = adGateBlockRange(targetEpisode, effectiveTotal);
  const activeStep: 1 | 2 = adStep === 2 ? 2 : 1;
  const adUrl = adGateUrlForStep(activeStep);
  const stepTitle =
    activeStep === 1 ? copy.continueBtnStep1 : copy.continueBtnStep2;
  const stepMessage = isMovie
    ? activeStep === 1
      ? copy.movieMessageStep1
      : copy.movieMessageStep2
    : activeStep === 1
      ? copy.messageStep1(start, end)
      : copy.messageStep2(start, end);
  const requirementText = isMovie
    ? activeStep === 1
      ? copy.movieRequirementHintStep1
      : copy.movieRequirementHintStep2
    : activeStep === 1
      ? copy.requirementHintStep1
      : copy.requirementHintStep2;
  const progressPercent = activeStep === 1 ? 50 : 100;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="kd-ad-gate-title"
      aria-describedby="kd-ad-gate-desc"
      data-hud-control="true"
      onClick={(e) => {
        e.stopPropagation();
        onCancel();
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
      className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center sm:p-6 bg-[#09090B]/85 backdrop-blur-md animate-in fade-in duration-150"
    >
      <div
        data-hud-control="true"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full sm:max-w-md max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-gradient-to-b from-[#17171C] via-[var(--cd-surface)] to-[#0D0C10] border-t sm:border border-white/10 shadow-[0_24px_70px_rgba(0,0,0,0.92)]"
      >
        <div
          aria-hidden="true"
          className="h-[2px] w-full bg-gradient-to-r from-transparent via-[var(--cd-accent)] to-transparent opacity-90"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-48 bg-[radial-gradient(ellipse_at_top,var(--cd-accent-soft)_0%,transparent_72%)]"
        />
        <div
          aria-hidden="true"
          className="sm:hidden w-10 h-1 rounded-full bg-white/25 mx-auto mt-3"
        />

        <div className="relative z-10 p-5 sm:p-6 space-y-5">
          {/* Header: poster + title + block badge + close */}
          <div className="flex items-start gap-3.5">
            <div className="w-14 aspect-[2/3] rounded-xl overflow-hidden bg-[#0D0C10] ring-1 ring-white/10 shadow-lg shrink-0">
              {drama.cover && !thumbBroken ? (
                <img
                  src={drama.cover}
                  alt={drama.title}
                  draggable={false}
                  referrerPolicy="no-referrer"
                  onError={() => setThumbBroken(true)}
                  className="w-full h-full object-cover object-top select-none"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#1F1F26] to-[#0D0C10]">
                  <Clapperboard className="w-5 h-5 cd-accent-text opacity-80" />
                </div>
              )}
            </div>

            <div className="min-w-0 flex-1 pt-0.5 space-y-1 select-none">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--cd-accent-text)]">
                <Sparkles className="w-3.5 h-3.5 text-[var(--cd-accent-text)] shrink-0" />
                <span className="truncate">{copy.brandTag}</span>
              </div>
              <p className="text-sm sm:text-base font-bold text-white line-clamp-2 leading-snug">
                {drama.title}
              </p>
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-[#A1A1AA] tabular-nums">
                <span className="px-2 py-0.5 rounded bg-[var(--cd-accent-soft)] border border-[var(--cd-accent)]/40 text-[11px] font-bold text-[var(--cd-accent-text)]">
                  {isMovie ? copy.movieBadge : copy.freeBlockBadge(start, end)}
                </span>
                {!isMovie && effectiveTotal > 1 && (
                  <span>{copy.ofEpisodes(effectiveTotal)}</span>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={onCancel}
              aria-label={copy.closeLabel}
              className="inline-flex items-center justify-center w-11 h-11 -mt-1.5 -mr-1.5 rounded-full text-[#A1A1AA] hover:text-white hover:bg-white/10 transition-colors duration-150 shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cd-accent)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Step title + live WIB clock + explanation */}
          <div className="space-y-2.5 border-t border-white/10 pt-4 select-none">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2
                id="kd-ad-gate-title"
                className="text-lg sm:text-xl font-extrabold text-white tracking-tight leading-snug tabular-nums"
              >
                {stepTitle}
              </h2>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#0D0C10] border border-white/10 text-[10px] font-semibold text-[#A1A1AA] tabular-nums">
                <Clock className="w-3 h-3 text-[var(--cd-accent-text)]" />
                <span>{wibClock}</span>
              </span>
            </div>

            <p
              id="kd-ad-gate-desc"
              className="text-sm text-[#D4D4D8] leading-relaxed"
            >
              {stepMessage}
            </p>
            <p
              data-ad-requirement-note="true"
              className={`text-xs font-medium leading-relaxed rounded-xl px-3 py-2 border ${
                activeStep === 2
                  ? 'text-emerald-200 bg-emerald-500/10 border-emerald-400/30'
                  : 'text-[var(--cd-accent-text)] bg-[var(--cd-accent-soft)] border-[var(--cd-accent)]/30'
              }`}
            >
              {requirementText}
            </p>
            <p className="text-[11px] text-[#71717A] leading-relaxed">
              {copy.subNote}
            </p>
            {unlockError && (
              <p className="text-xs font-semibold text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2">
                {unlockError}
              </p>
            )}
          </div>

          {/* Step progress: "Iklan N dari 2" + dots + progress bar */}
          <div
            data-ad-progress="true"
            data-ad-step={activeStep}
            className="rounded-2xl bg-[#0D0C10]/90 border border-white/10 px-3.5 py-3 space-y-2.5 select-none"
          >
            <div className="flex items-center justify-between text-xs font-bold tabular-nums">
              <span className="text-[var(--cd-accent-text)]" data-ad-step-badge="true">
                {copy.stepProgress(activeStep)}
              </span>
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className={`w-5 h-5 rounded-full inline-flex items-center justify-center text-[10px] font-extrabold transition-colors ${
                      activeStep === 2
                        ? 'bg-emerald-500 text-[#06110B] shadow-[0_0_12px_rgba(16,185,129,0.5)]'
                        : 'bg-[var(--cd-accent)] text-white ring-2 ring-[var(--cd-accent)]/40'
                    }`}
                  >
                    {activeStep === 2 ? (
                      <Check className="w-3 h-3 stroke-[3]" />
                    ) : (
                      '1'
                    )}
                  </span>
                  <span
                    className={
                      activeStep === 2
                        ? 'text-emerald-300 text-[11px]'
                        : 'text-white text-[11px]'
                    }
                  >
                    {copy.stepDotLabel(1)}
                  </span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className={`w-5 h-5 rounded-full inline-flex items-center justify-center text-[10px] font-extrabold transition-colors ${
                      activeStep === 2
                        ? 'bg-[var(--cd-accent)] text-white ring-2 ring-[var(--cd-accent)]/40'
                        : 'bg-white/10 text-[#A1A1AA] border border-white/15'
                    }`}
                  >
                    2
                  </span>
                  <span
                    className={
                      activeStep === 2
                        ? 'text-white text-[11px]'
                        : 'text-[#A1A1AA] text-[11px]'
                    }
                  >
                    {copy.stepDotLabel(2)}
                  </span>
                </span>
              </div>
            </div>
            <div
              role="progressbar"
              aria-valuemin={1}
              aria-valuemax={2}
              aria-valuenow={activeStep}
              aria-label={copy.stepProgress(activeStep)}
              className="h-2 w-full rounded-full bg-white/10 overflow-hidden"
            >
              <div
                className="h-full rounded-full bg-gradient-to-r from-[var(--cd-accent)] to-[var(--cd-accent-hover)] transition-all duration-300"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>

          {/* Primary native anchor CTA + cancel */}
          <div className="space-y-2.5 pt-0.5">
            <a
              href={adUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-ad-gate-continue="true"
              data-ad-step={activeStep}
              onClick={(e) => {
                if (unlocking) {
                  e.preventDefault();
                  return;
                }
                void onAdClick(adUrl, activeStep);
              }}
              className="w-full min-h-[48px] px-6 py-3 rounded-2xl bg-gradient-to-r from-[var(--cd-accent)] to-[var(--cd-accent-hover)] text-white font-extrabold text-sm shadow-[0_12px_32px_var(--cd-accent-glow)] hover:brightness-110 active:scale-[0.98] transition-all duration-150 flex items-center justify-center gap-2 whitespace-nowrap tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cd-accent)]"
            >
              {unlocking ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>{copy.verifyingStep(activeStep)}</span>
                </>
              ) : (
                <>
                  <Unlock className="w-4 h-4 shrink-0" />
                  <span>{stepTitle}</span>
                  <ExternalLink className="w-3.5 h-3.5 opacity-90 shrink-0" />
                </>
              )}
            </a>

            <button
              type="button"
              data-ad-gate-cancel="true"
              onClick={onCancel}
              className="w-full min-h-[44px] px-5 py-2.5 rounded-2xl bg-white/10 hover:bg-white/15 border border-white/10 text-xs sm:text-sm font-semibold text-[#D4D4D8] transition-colors duration-150 whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cd-accent)] flex items-center justify-center gap-1.5"
            >
              <Play className="w-3.5 h-3.5 opacity-75" />
              <span>{copy.cancelBtn}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

/**
 * Overlay shown over a locked current episode/movie after the modal
 * was dismissed, so playback cannot simply be resumed; tapping it
 * reopens the gate.
 */
export const AdGateLockedOverlay: React.FC<{
  language?: string;
  onClick: () => void;
  onClosePlayer?: () => void;
}> = ({ language, onClick, onClosePlayer }) => {
  const copy = pickCopy(language);
  return (
    <div
      data-ad-gate-locked-overlay="true"
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
      className="fixed inset-0 z-[60] flex flex-col items-center justify-center gap-3 bg-black/70 backdrop-blur-[2px] text-white px-6 text-center"
    >
      {onClosePlayer && (
        <button
          type="button"
          aria-label={copy.closeLabel}
          onClick={(e) => {
            e.stopPropagation();
            onClosePlayer();
          }}
          className="absolute top-4 right-4 inline-flex items-center justify-center w-11 h-11 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors"
        >
          <X className="w-5 h-5" />
        </button>
      )}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
        className="flex flex-col items-center justify-center gap-3"
      >
        <span className="inline-flex items-center justify-center w-14 h-14 rounded-full bg-[var(--cd-accent)] shadow-[0_12px_32px_var(--cd-accent-glow)]">
          <Lock className="w-6 h-6" />
        </span>
        <span className="text-sm font-bold">{copy.lockedOverlay}</span>
      </button>
    </div>
  );
};
