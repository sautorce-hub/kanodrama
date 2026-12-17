import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  ArrowLeft,
  Bookmark,
  Check,
  ChevronDown,
  ChevronUp,
  Heart,
  Loader2,
  Play,
  Share2,
  SkipForward,
  Volume2,
  VolumeX,
  Wifi,
} from 'lucide-react';
import { getProviderAdapter } from '../services/dramaProviders';
import { useDramaContext } from '../context/DramaContext';
import { toBrowserPosterUrl } from '../utils/posterUrl';
import {
  detectNetworkSlowdownLevel,
  findLowerQualityOption,
  getEffectiveMaxTargetHeight,
  pickDefaultQuality,
} from '../utils/qualitySelection';
import { signPlaybackUrlCached } from '../utils/streamSigningCache';
import { reportProviderOutcome } from '../utils/providerCuration';
import type { DramaItem, StreamData, StreamQualityOption } from '../types/drama';

interface VerticalSwipeFeedProps {
  dramas: DramaItem[];
  onOpenFullDrama: (drama: DramaItem, episode?: number) => void;
  onOpenDetail: (drama: DramaItem) => void;
  onBack: () => void;
}

interface ResolvedReelStream {
  stream: StreamData;
  selectedQuality?: StreamQualityOption;
  playableUrl: string;
}

function isHlsSource(url: string, stream?: StreamData | null): boolean {
  return Boolean(
    stream?.isHls || /\.m3u8(?:$|\?)/i.test(url) || /\/proxy\/m3u8/i.test(url)
  );
}

export const VerticalSwipeFeed: React.FC<VerticalSwipeFeedProps> = ({
  dramas,
  onOpenFullDrama,
  onOpenDetail,
  onBack,
}) => {
  const {
    user,
    language,
    isDramaSaved,
    toggleMyList,
    isDramaLiked,
    toggleLikeDrama,
    pushToast,
  } = useDramaContext();

  const items = useMemo(
    () =>
      dramas
        .filter(
          (d) =>
            d &&
            d.bookId &&
            d.mediaType !== 'movie' &&
            d.provider !== 'LK21' &&
            d.provider !== 'LookSeries'
        )
        .slice(0, 24),
    [dramas]
  );

  const [activeIdx, setActiveIdx] = useState(0);
  const [episodeByIndex, setEpisodeByIndex] = useState<Record<number, number>>({});
  const [muted, setMuted] = useState(false);
  const [paused, setPaused] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [resolving, setResolving] = useState(true);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [autoQualityNotice, setAutoQualityNotice] = useState<string | null>(null);
  const [activeQualityLabel, setActiveQualityLabel] = useState<string>('Auto');
  const [activePlayableUrl, setActivePlayableUrl] = useState<string>('');
  const [activeStreamData, setActiveStreamData] = useState<StreamData | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const streamCacheRef = useRef<Map<string, ResolvedReelStream>>(new Map());
  const failedUrlsRef = useRef<Set<string>>(new Set());

  const currentDrama = items[activeIdx] ?? null;
  const currentEpisode = episodeByIndex[activeIdx] ?? 1;

  const resolveStreamForItem = useCallback(
    async (
      drama: DramaItem,
      epNumber: number
    ): Promise<ResolvedReelStream | null> => {
      const cacheKey = `${drama.provider}:${drama.bookId}:${epNumber}`;
      const cached = streamCacheRef.current.get(cacheKey);
      if (cached && cached.playableUrl) return cached;

      const started = performance.now();
      try {
        const adapter = getProviderAdapter(drama.provider as never);
        const stream = await adapter.fetchStream(drama.bookId, epNumber);
        const maxH = getEffectiveMaxTargetHeight(
          drama.provider,
          detectNetworkSlowdownLevel()
        );
        const picked = pickDefaultQuality(stream.qualities, drama.provider, {
          maxTargetHeight: maxH,
        });
        const rawUrl = picked?.url || stream.streamUrl;
        if (!rawUrl) {
          throw new Error('Stream URL unavailable');
        }
        const signed = await signPlaybackUrlCached(rawUrl, user?.uid);
        reportProviderOutcome(drama.provider, true, performance.now() - started);

        const resolved: ResolvedReelStream = {
          stream,
          selectedQuality: picked,
          playableUrl: signed,
        };
        streamCacheRef.current.set(cacheKey, resolved);
        return resolved;
      } catch (err) {
        reportProviderOutcome(
          drama.provider,
          false,
          performance.now() - started,
          err instanceof Error ? err.message : 'Stream fetch failed'
        );
        return null;
      }
    },
    [user?.uid]
  );

  // Load current active reel stream + preload next reel
  useEffect(() => {
    if (!currentDrama) return;
    let cancelled = false;
    setResolving(true);
    setVideoReady(false);
    setBuffering(false);
    setStreamError(null);
    setPaused(false);
    setAutoQualityNotice(null);
    failedUrlsRef.current.clear();

    void resolveStreamForItem(currentDrama, currentEpisode).then((res) => {
      if (cancelled) return;
      if (!res) {
        setResolving(false);
        setStreamError(
          language === 'id'
            ? 'Video sementara tidak tersedia. Geser ke drama berikutnya.'
            : 'Video unavailable right now. Swipe to continue.'
        );
        return;
      }
      setActiveStreamData(res.stream);
      setActivePlayableUrl(res.playableUrl);
      setActiveQualityLabel(res.selectedQuality?.quality || 'Auto');
      setResolving(false);
    });

    const nextItem = items[activeIdx + 1];
    if (nextItem) {
      const nextEp = episodeByIndex[activeIdx + 1] ?? 1;
      void resolveStreamForItem(nextItem, nextEp);
    }

    return () => {
      cancelled = true;
    };
  }, [activeIdx, currentDrama, currentEpisode, episodeByIndex, items, language, resolveStreamForItem]);

  // Attach HLS or progressive MP4 to <video>
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activePlayableUrl) return;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    const useHls = isHlsSource(activePlayableUrl, activeStreamData) && Hls.isSupported();
    if (useHls) {
      const netTier = detectNetworkSlowdownLevel();
      const hls = new Hls({
        startLevel: 0,
        capLevelToPlayerSize: true,
        abrEwmaDefaultEstimate:
          netTier === 'very-slow' ? 280_000 : netTier === 'slow' ? 650_000 : 1_400_000,
        abrBandWidthFactor: 0.8,
        abrBandWidthUpFactor: 0.55,
      });
      hlsRef.current = hls;
      hls.loadSource(activePlayableUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
        if (netTier !== 'normal' && data.levels.length > 1) {
          const maxH = netTier === 'very-slow' ? 360 : 480;
          let capIdx = 0;
          data.levels.forEach((lvl, i) => {
            if ((lvl.height || 0) <= maxH) capIdx = i;
          });
          hls.autoLevelCapping = capIdx;
        }
        void video.play().catch(() => {});
      });
      hls.on(Hls.Events.LEVEL_SWITCHED, (_e, data) => {
        const lvl = hls.levels[data.level];
        if (lvl?.height) {
          setActiveQualityLabel(`${lvl.height}p`);
        }
      });
    } else {
      video.src = activePlayableUrl;
      void video.play().catch(() => {});
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [activePlayableUrl, activeStreamData]);

  // Automatic downgrade on slow network or stall after 4s
  const triggerDowngrade = useCallback(async () => {
    const hls = hlsRef.current;
    if (hls && hls.levels.length > 1) {
      const cur = hls.currentLevel >= 0 ? hls.currentLevel : hls.loadLevel;
      if (cur > 0) {
        const nextIdx = cur - 1;
        hls.autoLevelCapping = nextIdx;
        hls.nextLevel = nextIdx;
        const h = hls.levels[nextIdx]?.height;
        setActiveQualityLabel(h ? `${h}p` : 'SD');
        setAutoQualityNotice(
          language === 'id'
            ? `Jaringan lambat • Resolusi diturunkan ke ${h ? `${h}p` : 'SD'}`
            : `Slow network • Quality lowered to ${h ? `${h}p` : 'SD'}`
        );
      }
      return;
    }

    if (!activeStreamData?.qualities || activeStreamData.qualities.length < 2) return;
    failedUrlsRef.current.add(activePlayableUrl);
    const lower = findLowerQualityOption(
      activeStreamData.qualities,
      activeQualityLabel,
      { excludeUrls: failedUrlsRef.current }
    );
    if (!lower) return;
    const signed = await signPlaybackUrlCached(lower.url, user?.uid);
    const prevTime = videoRef.current?.currentTime || 0;
    setActiveQualityLabel(lower.quality);
    setActivePlayableUrl(signed);
    setAutoQualityNotice(
      language === 'id'
        ? `Jaringan lambat • Resolusi diturunkan ke ${lower.quality}`
        : `Slow network • Quality lowered to ${lower.quality}`
    );
    window.setTimeout(() => {
      if (videoRef.current && prevTime > 0.5) {
        try {
          videoRef.current.currentTime = prevTime;
        } catch {
          // Ignore seek errors before ready
        }
      }
    }, 250);
  }, [activePlayableUrl, activeQualityLabel, activeStreamData, language, user?.uid]);

  useEffect(() => {
    if (!activePlayableUrl || videoReady) return;
    const delay = detectNetworkSlowdownLevel() === 'normal' ? 4500 : 3000;
    const timer = window.setTimeout(() => {
      void triggerDowngrade();
    }, delay);
    return () => window.clearTimeout(timer);
  }, [activePlayableUrl, videoReady, triggerDowngrade]);

  useEffect(() => {
    if (!buffering || !videoReady || paused) return;
    const timer = window.setTimeout(() => {
      void triggerDowngrade();
    }, 3200);
    return () => window.clearTimeout(timer);
  }, [buffering, videoReady, paused, triggerDowngrade]);

  const scrollToSlide = useCallback(
    (nextIndex: number) => {
      const clamped = Math.max(0, Math.min(items.length - 1, nextIndex));
      setActiveIdx(clamped);
      const container = containerRef.current;
      if (container) {
        container.scrollTo({
          top: clamped * container.clientHeight,
          behavior: 'smooth',
        });
      }
    },
    [items.length]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        scrollToSlide(activeIdx + 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        scrollToSlide(activeIdx - 1);
      } else if (e.key === 'Escape') {
        onBack();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeIdx, onBack, scrollToSlide]);

  const handleContainerScroll = () => {
    const el = containerRef.current;
    if (!el || el.clientHeight <= 0) return;
    const idx = Math.round(el.scrollTop / el.clientHeight);
    if (idx >= 0 && idx < items.length && idx !== activeIdx) {
      setActiveIdx(idx);
    }
  };

  const togglePlayPause = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play().catch(() => {});
      setPaused(false);
    } else {
      video.pause();
      setPaused(true);
    }
  };

  if (items.length === 0) {
    return (
      <div className="min-h-[80dvh] flex flex-col items-center justify-center px-6 text-center space-y-4">
        <p className="text-base font-semibold text-white">
          {language === 'id'
            ? 'Katalog drama vertikal sedang dimuat.'
            : 'Short drama feed is loading.'}
        </p>
        <button
          type="button"
          onClick={onBack}
          className="px-5 py-2.5 min-h-[44px] rounded-xl cd-accent-bg text-sm font-semibold text-white"
        >
          {language === 'id' ? 'Kembali ke Beranda' : 'Back to Home'}
        </button>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 bg-[#050507] flex items-center justify-center select-none">
      {/* Top Floating Back + Feed Label */}
      <div className="fixed top-3 left-3 right-3 sm:left-6 sm:right-6 z-30 flex items-center justify-between pointer-events-none">
        <button
          type="button"
          onClick={onBack}
          className="pointer-events-auto inline-flex items-center gap-2 px-3.5 py-2 min-h-[44px] rounded-full bg-black/65 backdrop-blur-md border border-white/15 text-xs font-semibold text-white hover:bg-black/85 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{language === 'id' ? 'Keluar Reels' : 'Exit Reels'}</span>
        </button>

        <div className="pointer-events-auto inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-black/65 backdrop-blur-md border border-white/15 text-xs font-medium text-white tabular-nums">
          <span>
            {activeIdx + 1} / {items.length}
          </span>
          <span className="text-white/40" aria-hidden="true">·</span>
          <span className="text-[#A1A1AA]">{activeQualityLabel}</span>
        </div>
      </div>

      {/* Auto-downgrade toast pill */}
      {autoQualityNotice && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-30 pointer-events-none inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-amber-500/20 backdrop-blur-md border border-amber-400/40 text-xs font-semibold text-amber-200 whitespace-nowrap">
          <Wifi className="w-3.5 h-3.5 shrink-0" />
          <span>{autoQualityNotice}</span>
        </div>
      )}

      {/* Desktop Prev/Next Navigation Controls */}
      <div className="hidden md:flex flex-col gap-3 fixed right-8 top-1/2 -translate-y-1/2 z-30">
        <button
          type="button"
          onClick={() => scrollToSlide(activeIdx - 1)}
          disabled={activeIdx <= 0}
          aria-label="Drama sebelumnya"
          className="w-11 h-11 rounded-full bg-white/10 hover:bg-white/20 disabled:opacity-30 border border-white/15 flex items-center justify-center text-white transition-colors"
        >
          <ChevronUp className="w-5 h-5" />
        </button>
        <button
          type="button"
          onClick={() => scrollToSlide(activeIdx + 1)}
          disabled={activeIdx >= items.length - 1}
          aria-label="Drama berikutnya"
          className="w-11 h-11 rounded-full bg-white/10 hover:bg-white/20 disabled:opacity-30 border border-white/15 flex items-center justify-center text-white transition-colors"
        >
          <ChevronDown className="w-5 h-5" />
        </button>
      </div>

      {/* Snap Vertical Feed Viewport */}
      <div
        ref={containerRef}
        onScroll={handleContainerScroll}
        className="w-full max-w-[460px] h-[100dvh] sm:h-[calc(100dvh-2rem)] sm:rounded-3xl overflow-y-auto snap-y snap-mandatory scrollbar-none bg-black sm:border sm:border-white/10 relative"
      >
        {items.map((drama, idx) => {
          const isActive = idx === activeIdx;
          const ep = episodeByIndex[idx] ?? 1;
          const posterUrl = toBrowserPosterUrl(drama.cover, drama.provider, {
            bookId: drama.bookId,
          });
          const saved = isDramaSaved(drama.bookId, drama.provider);
          const liked = isDramaLiked(drama.bookId, drama.provider);
          const maxEp = Math.max(1, drama.chapterCount || 1);

          return (
            <section
              key={`${drama.provider}:${drama.bookId}`}
              className="relative w-full h-[100dvh] sm:h-[calc(100dvh-2rem)] snap-start snap-always overflow-hidden bg-black flex items-center justify-center"
            >
              {/* Poster Backdrop */}
              {posterUrl && (
                <img
                  src={posterUrl}
                  alt={drama.title}
                  referrerPolicy="no-referrer"
                  className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ${
                    isActive && videoReady ? 'opacity-0' : 'opacity-100'
                  }`}
                />
              )}

              {/* Active Video Element */}
              {isActive && (
                <video
                  ref={videoRef}
                  playsInline
                  muted={muted}
                  preload="auto"
                  onClick={togglePlayPause}
                  onCanPlay={() => {
                    setVideoReady(true);
                    setBuffering(false);
                  }}
                  onPlaying={() => {
                    setVideoReady(true);
                    setBuffering(false);
                    setPaused(false);
                  }}
                  onWaiting={() => setBuffering(true)}
                  onEnded={() => {
                    if (ep < maxEp) {
                      setEpisodeByIndex((prev) => ({ ...prev, [idx]: ep + 1 }));
                    } else if (idx < items.length - 1) {
                      scrollToSlide(idx + 1);
                    }
                  }}
                  className="relative z-10 w-full h-full object-cover cursor-pointer"
                />
              )}

              {/* Loading / Buffering Overlay */}
              {isActive && (resolving || !videoReady || buffering) && !streamError && (
                <div className="absolute inset-0 z-20 pointer-events-none flex flex-col items-center justify-center gap-2 bg-black/35">
                  <div className="w-12 h-12 rounded-full bg-black/75 border border-white/15 flex items-center justify-center">
                    <Loader2 className="w-6 h-6 cd-accent-text animate-spin" />
                  </div>
                  <span className="px-3 py-1 rounded-full bg-black/75 text-[11px] font-semibold text-white">
                    {resolving
                      ? language === 'id'
                        ? 'Menyiapkan video...'
                        : 'Preparing stream...'
                      : language === 'id'
                        ? 'Memuat frame...'
                        : 'Buffering...'}
                  </span>
                </div>
              )}

              {/* Tap Pause Indicator */}
              {isActive && paused && videoReady && (
                <button
                  type="button"
                  onClick={togglePlayPause}
                  aria-label="Play video"
                  className="absolute inset-0 z-20 flex items-center justify-center bg-black/25"
                >
                  <span className="w-16 h-16 rounded-full bg-black/70 border border-white/25 flex items-center justify-center text-white">
                    <Play className="w-7 h-7 fill-white ml-0.5" />
                  </span>
                </button>
              )}

              {/* Error State */}
              {isActive && streamError && (
                <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 px-6 text-center bg-black/75">
                  <p className="text-sm font-medium text-white">{streamError}</p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => scrollToSlide(idx + 1)}
                      className="px-4 py-2 min-h-[44px] rounded-xl cd-accent-bg text-xs font-semibold text-white"
                    >
                      {language === 'id' ? 'Drama Berikutnya' : 'Next Drama'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenDetail(drama)}
                      className="px-4 py-2 min-h-[44px] rounded-xl bg-white/10 border border-white/20 text-xs font-semibold text-white"
                    >
                      {language === 'id' ? 'Buka Detail' : 'View Detail'}
                    </button>
                  </div>
                </div>
              )}

              {/* Contrast Scrim */}
              <div
                className="absolute inset-x-0 bottom-0 h-72 bg-gradient-to-t from-black/95 via-black/55 to-transparent z-20 pointer-events-none"
                aria-hidden="true"
              />

              {/* Right Thumb-Zone Action Rail */}
              <div className="absolute right-3 bottom-24 z-30 flex flex-col items-center gap-4">
                <button
                  type="button"
                  onClick={() => toggleLikeDrama(drama)}
                  aria-label="Suka"
                  className="min-w-[44px] min-h-[44px] flex flex-col items-center justify-center gap-1 text-white"
                >
                  <span
                    className={`w-11 h-11 rounded-full flex items-center justify-center backdrop-blur-md border transition-colors ${
                      liked
                        ? 'cd-accent-bg border-[var(--cd-accent)]'
                        : 'bg-black/55 border-white/15 hover:bg-black/75'
                    }`}
                  >
                    <Heart className={`w-5 h-5 ${liked ? 'fill-white' : ''}`} />
                  </span>
                  <span className="text-[10px] font-medium">
                    {language === 'id' ? 'Suka' : 'Like'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => toggleMyList(drama)}
                  aria-label="Simpan Watchlist"
                  className="min-w-[44px] min-h-[44px] flex flex-col items-center justify-center gap-1 text-white"
                >
                  <span
                    className={`w-11 h-11 rounded-full flex items-center justify-center backdrop-blur-md border transition-colors ${
                      saved
                        ? 'bg-emerald-600 border-emerald-400'
                        : 'bg-black/55 border-white/15 hover:bg-black/75'
                    }`}
                  >
                    {saved ? (
                      <Check className="w-5 h-5" />
                    ) : (
                      <Bookmark className="w-5 h-5" />
                    )}
                  </span>
                  <span className="text-[10px] font-medium">
                    {saved
                      ? language === 'id'
                        ? 'Tersimpan'
                        : 'Saved'
                      : language === 'id'
                        ? 'Simpan'
                        : 'Save'}
                  </span>
                </button>

                {ep < maxEp && (
                  <button
                    type="button"
                    onClick={() =>
                      setEpisodeByIndex((prev) => ({ ...prev, [idx]: ep + 1 }))
                    }
                    aria-label="Episode selanjutnya"
                    className="min-w-[44px] min-h-[44px] flex flex-col items-center justify-center gap-1 text-white"
                  >
                    <span className="w-11 h-11 rounded-full bg-black/55 hover:bg-black/75 border border-white/15 flex items-center justify-center backdrop-blur-md">
                      <SkipForward className="w-5 h-5" />
                    </span>
                    <span className="text-[10px] font-medium tabular-nums">
                      Ep {ep + 1}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setMuted((m) => !m)}
                  aria-label={muted ? 'Nyalakan suara' : 'Bisukan'}
                  className="min-w-[44px] min-h-[44px] flex flex-col items-center justify-center gap-1 text-white"
                >
                  <span className="w-11 h-11 rounded-full bg-black/55 hover:bg-black/75 border border-white/15 flex items-center justify-center backdrop-blur-md">
                    {muted ? (
                      <VolumeX className="w-5 h-5" />
                    ) : (
                      <Volume2 className="w-5 h-5" />
                    )}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const url = window.location.href;
                    if (navigator.clipboard) {
                      void navigator.clipboard.writeText(url);
                    }
                    pushToast(
                      language === 'id' ? 'Link drama disalin' : 'Drama link copied',
                      'gold'
                    );
                  }}
                  aria-label="Bagikan"
                  className="min-w-[44px] min-h-[44px] flex flex-col items-center justify-center gap-1 text-white"
                >
                  <span className="w-11 h-11 rounded-full bg-black/55 hover:bg-black/75 border border-white/15 flex items-center justify-center backdrop-blur-md">
                    <Share2 className="w-5 h-5" />
                  </span>
                </button>
              </div>

              {/* Bottom Left Drama Metadata & Full Episode CTA */}
              <div className="absolute left-4 right-20 bottom-6 z-30 space-y-2.5">
                <div className="flex items-center gap-2 text-xs text-[#D4D4D8]">
                  <span className="font-semibold text-white">{drama.provider}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    Ep {ep} / {maxEp}
                  </span>
                  {drama.isVip && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-amber-300">VIP</span>
                    </>
                  )}
                </div>

                <h2 className="text-base sm:text-lg font-bold text-white leading-snug line-clamp-2">
                  {drama.title}
                </h2>

                {drama.description && (
                  <p className="text-xs text-[#D4D4D8] line-clamp-2 leading-relaxed">
                    {drama.description}
                  </p>
                )}

                <div className="flex items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => onOpenFullDrama(drama, ep)}
                    className="inline-flex items-center gap-2 px-4 py-2 min-h-[44px] rounded-xl cd-accent-bg text-xs font-semibold text-white shadow-lg"
                  >
                    <Play className="w-3.5 h-3.5 fill-white" />
                    <span>
                      {language === 'id'
                        ? 'Tonton Full & Episode'
                        : 'Full Player & Episodes'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenDetail(drama)}
                    className="px-3.5 py-2 min-h-[44px] rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-medium text-white"
                  >
                    {language === 'id' ? 'Detail' : 'Details'}
                  </button>
                </div>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
};
