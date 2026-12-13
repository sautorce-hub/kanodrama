import { useCallback, useEffect, useRef, useState } from 'react';
import {
  adGateBlockStart,
  commitAdUnlockStep,
  fetchAdUnlockStatus,
  needsAdGate,
  type AdUnlockStatus,
} from '../utils/episodeAdGate';

export interface AdGateState {
  /** Episode the viewer wants to play (gate episode for movies). */
  targetEp: number;
  blockStart: number;
  adStep: 1 | 2;
  /** True when gating the currently loaded playback (deep link / movie). */
  forCurrent: boolean;
}

interface UseEpisodeAdGateOptions {
  /** Server media key: `${provider}:${bookId}` ('' when no drama). */
  mediaKey: string;
  /** VIP/streak exemption: gate never shows. */
  exempt: boolean;
  /**
   * Gate episode for the currently loaded playback: the real episode
   * number for dramas/series, or 2 for a single-feature movie so the
   * film itself is gated as block start 2.
   */
  currentGateEpisode: number;
  /** UI language for the verification error message. */
  language?: string;
  /** Pause playback (video element + playing state) in the player. */
  onPause: () => void;
  /** Actually switch to an episode (already range-checked). */
  onCommitEpisode: (targetEp: number) => void;
  /** Resume playback after the current episode's block unlocks. */
  onResume: () => void;
}

/**
 * Shared LayarDrama-style ad gate state for the drama and movie
 * players. The server is the source of truth for progress/unlocks;
 * this hook only mirrors the latest server status.
 */
export function useEpisodeAdGate(options: UseEpisodeAdGateOptions) {
  const { mediaKey, exempt, currentGateEpisode, language } = options;
  const callbacksRef = useRef(options);
  callbacksRef.current = options;

  const [unlockedBlocks, setUnlockedBlocks] = useState<number[]>([]);
  const [progressMap, setProgressMap] = useState<
    Record<number, { adsCompleted: 0 | 1 | 2; adUrls: string[] }>
  >({});
  const [statusLoadedKey, setStatusLoadedKey] = useState('');
  const [gate, setGate] = useState<AdGateState | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const dismissedRef = useRef('');
  const gateRef = useRef<AdGateState | null>(null);
  gateRef.current = gate;

  const applyStatus = useCallback(
    (status: AdUnlockStatus) => {
      setUnlockedBlocks(status.unlockedBlocks);
      if (status.blockStart >= 2) {
        setProgressMap((prev) => ({
          ...prev,
          [status.blockStart]: {
            adsCompleted: status.adsCompleted,
            adUrls: status.adUrls,
          },
        }));
      }
      setStatusLoadedKey(mediaKey);
    },
    [mediaKey]
  );

  const openGate = useCallback(
    (targetEp: number, statusOverride?: AdUnlockStatus, forCurrent = false) => {
      const blockStart = adGateBlockStart(targetEp);
      if (blockStart < 2) return;
      const completed =
        statusOverride && statusOverride.blockStart === blockStart
          ? statusOverride.adsCompleted
          : (progressMap[blockStart]?.adsCompleted ?? 0);
      callbacksRef.current.onPause();
      setUnlockError(null);
      setGate({ targetEp, blockStart, adStep: completed >= 1 ? 2 : 1, forCurrent });
    },
    [progressMap]
  );

  // Load server status for the current playback; deep-linking into a
  // locked block (or opening a gated movie) opens the gate.
  useEffect(() => {
    if (!mediaKey || exempt) {
      setUnlockedBlocks([]);
      setProgressMap({});
      setStatusLoadedKey('');
      setGate(null);
      return;
    }
    if (adGateBlockStart(currentGateEpisode) < 2) {
      // Current playback is free (e.g. a movie turned out to be a
      // series at episode 1): drop any gate opened for it.
      setGate((prev) => (prev?.forCurrent ? null : prev));
    }
    let cancelled = false;
    void fetchAdUnlockStatus(mediaKey, currentGateEpisode).then((status) => {
      if (cancelled) return;
      applyStatus(status);
      if (
        needsAdGate(currentGateEpisode, status.unlockedBlocks, status.adsCompleted) &&
        dismissedRef.current !== `${mediaKey}:${status.blockStart}` &&
        !gateRef.current
      ) {
        openGate(currentGateEpisode, status, true);
      }
    });
    return () => {
      cancelled = true;
    };
    // openGate identity changes with progressMap; status fetch must
    // only rerun when the media or current episode changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaKey, currentGateEpisode, exempt]);

  const currentBlockStart = adGateBlockStart(currentGateEpisode);
  const currentAdsCompleted: 0 | 1 | 2 =
    currentBlockStart >= 2
      ? (progressMap[currentBlockStart]?.adsCompleted ?? 0)
      : 0;
  const currentGated = Boolean(
    mediaKey &&
      !exempt &&
      statusLoadedKey === mediaKey &&
      needsAdGate(currentGateEpisode, unlockedBlocks, currentAdsCompleted)
  );

  // Keep playback paused while the current block is locked.
  useEffect(() => {
    if (currentGated) callbacksRef.current.onPause();
  }, [currentGated]);

  /**
   * Attempt an episode change (next/prev, drawer, keyboard,
   * autoplay). Returns true when the change was committed or the
   * gate took over; the caller range-checks before calling.
   */
  const attemptEpisodeChange = useCallback(
    (targetEp: number) => {
      if (!mediaKey || exempt || adGateBlockStart(targetEp) < 2) {
        callbacksRef.current.onCommitEpisode(targetEp);
        return;
      }
      const blockStart = adGateBlockStart(targetEp);
      const knownCompleted = progressMap[blockStart]?.adsCompleted;
      if (
        statusLoadedKey === mediaKey &&
        !needsAdGate(targetEp, unlockedBlocks, knownCompleted)
      ) {
        callbacksRef.current.onCommitEpisode(targetEp);
        return;
      }
      // Locked (or status not loaded yet): show the gate right away,
      // then confirm against the server; if the block turns out to
      // be unlocked already, close and commit.
      dismissedRef.current = '';
      openGate(targetEp);
      void fetchAdUnlockStatus(mediaKey, targetEp).then((status) => {
        applyStatus(status);
        if (!needsAdGate(targetEp, status.unlockedBlocks, status.adsCompleted)) {
          setGate((prev) => (prev?.targetEp === targetEp ? null : prev));
          callbacksRef.current.onCommitEpisode(targetEp);
          return;
        }
        setGate((prev) =>
          prev?.targetEp === targetEp
            ? { ...prev, adStep: status.adsCompleted >= 1 ? 2 : 1 }
            : prev
        );
      });
    },
    [mediaKey, exempt, progressMap, statusLoadedKey, unlockedBlocks, openGate, applyStatus]
  );

  /** Anchor click handler: record the step on the server. */
  const confirmAdClick = useCallback(
    async (adUrl: string, adStep: 1 | 2) => {
      const active = gateRef.current;
      if (!active || unlocking) return;
      setUnlocking(true);
      setUnlockError(null);
      const res = await commitAdUnlockStep({
        mediaKey,
        episodeNumber: active.targetEp,
        adUrl,
        adStep,
      });
      setUnlocking(false);
      if (!res.ok) {
        setUnlockError(
          language === 'en'
            ? `Failed to verify Ad ${adStep}. Please click the ad again.`
            : language === 'ms'
              ? `Gagal mengesahkan Iklan ${adStep}. Sila klik iklan sekali lagi.`
              : `Gagal memverifikasi Iklan ${adStep}. Silakan klik iklan lagi.`
        );
        // Resync step from the server truth (e.g. step 1 expired).
        if (res.blockStart >= 2) {
          setProgressMap((prev) => ({
            ...prev,
            [res.blockStart]: {
              adsCompleted: res.adsCompleted,
              adUrls: res.adUrls,
            },
          }));
          setGate((prev) =>
            prev ? { ...prev, adStep: res.adsCompleted >= 1 ? 2 : 1 } : prev
          );
        }
        return;
      }
      setUnlockedBlocks(res.unlockedBlocks);
      if (res.blockStart >= 2) {
        setProgressMap((prev) => ({
          ...prev,
          [res.blockStart]: {
            adsCompleted: res.adsCompleted,
            adUrls: res.adUrls,
          },
        }));
      }
      setStatusLoadedKey(mediaKey);
      if (!res.allowed || res.adsCompleted < 2) {
        setGate((prev) => (prev ? { ...prev, adStep: 2 } : prev));
        return;
      }
      const target = active.targetEp;
      setGate(null);
      if (
        !active.forCurrent &&
        target !== callbacksRef.current.currentGateEpisode
      ) {
        callbacksRef.current.onCommitEpisode(target);
      } else {
        callbacksRef.current.onResume();
      }
    },
    [mediaKey, unlocking, language]
  );

  const cancelGate = useCallback(() => {
    const active = gateRef.current;
    if (active) {
      dismissedRef.current = `${mediaKey}:${active.blockStart}`;
    }
    setGate(null);
    setUnlockError(null);
  }, [mediaKey]);

  const reopenGate = useCallback(() => {
    dismissedRef.current = '';
    openGate(currentGateEpisode, undefined, true);
  }, [currentGateEpisode, openGate]);

  return {
    gate,
    unlocking,
    unlockError,
    currentGated,
    attemptEpisodeChange,
    confirmAdClick,
    cancelGate,
    reopenGate,
  };
}
