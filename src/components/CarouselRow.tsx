import React from 'react';
import { AlertCircle, RotateCcw, Loader2 } from 'lucide-react';
import { DramaCard } from './DramaCard';
import { SkeletonCard } from './SkeletonCard';
import { useDramaContext } from '../context/DramaContext';
import { DEFAULT_SITE_ORIGIN } from '../i18n/helpers';
import type { BadgeStyle, DramaItem } from '../types/drama';

interface CarouselRowProps {
  title: string;
  icon?: React.ReactNode;
  items: DramaItem[];
  loading: boolean;
  loadingMore?: boolean;
  error: string | null;
  hasMore?: boolean;
  ranked?: boolean;
  badgeStyle?: BadgeStyle;
  subBadgeText?: string;
  continueEpisodesMap?: Record<
    string,
    { episode: number; currentTime?: number; progress: number }
  >;
  myListIds: string[];
  onRetry: () => void;
  onLoadMore?: () => void;
  onSeeAll?: () => void;
  seeAllHref?: string;
  onSelectDrama: (drama: DramaItem) => void;
  onQuickPlay: (drama: DramaItem) => void;
  onToggleMyList: (drama: DramaItem) => void;
  onRemoveHistory?: (drama: DramaItem) => void;
}

export const CarouselRow: React.FC<CarouselRowProps> = ({
  title,
  icon,
  items,
  loading,
  loadingMore = false,
  error,
  hasMore = false,
  ranked = false,
  badgeStyle = 'none',
  subBadgeText,
  continueEpisodesMap,
  myListIds,
  onRetry,
  onLoadMore,
  onSeeAll,
  seeAllHref,
  onSelectDrama,
  onQuickPlay,
  onToggleMyList,
  onRemoveHistory,
}) => {
  const { t } = useDramaContext();

  return (
    <section
      className="max-w-[1440px] mx-auto px-0 md:px-8 py-4"
      aria-label={title}
    >
      {/* Row Header */}
      <div className="flex items-center justify-between gap-3 mb-3 px-4 md:px-0">
        <h2 className="text-base sm:text-xl font-bold tracking-tight text-white flex items-center gap-2 min-w-0 truncate">
          {icon}
          <span className="truncate">{title}</span>
        </h2>

        <div className="flex items-center gap-2.5 shrink-0">
          {onLoadMore && hasMore && !loading && (
            <button
              type="button"
              onClick={onLoadMore}
              disabled={loadingMore}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[var(--cd-surface)] border border-[var(--cd-border)] hover:border-[var(--cd-accent)] text-xs font-medium text-[#A1A1AA] hover:text-white transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              {loadingMore && <Loader2 className="w-3 h-3 animate-spin" />}
              {loadingMore ? t.sections.loading : t.sections.loadMore}
            </button>
          )}
          {onSeeAll && (
            seeAllHref ? (
              <a
                href={
                  seeAllHref.startsWith('http')
                    ? seeAllHref
                    : `${DEFAULT_SITE_ORIGIN}${seeAllHref}`
                }
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  onSeeAll();
                }}
                className="text-xs font-semibold cd-accent-text hover:opacity-80 transition-opacity whitespace-nowrap"
              >
                {t.sections.viewAll}
              </a>
            ) : (
              <button
                type="button"
                onClick={onSeeAll}
                className="text-xs font-semibold cd-accent-text hover:opacity-80 transition-opacity whitespace-nowrap"
              >
                {t.sections.viewAll}
              </button>
            )
          )}
        </div>
      </div>

      {error && items.length === 0 ? (
        <div className="mx-4 md:mx-0 p-5 rounded-xl bg-[var(--cd-surface)] border border-white/15 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-white">
                {t.ui.failedToLoadSection} {title}
              </p>
              <p className="text-xs text-[#A1A1AA] mt-0.5">{error}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg cd-accent-bg text-xs font-semibold text-white shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            {t.ui.reloadCatalog}
          </button>
        </div>
      ) : (
        /* Catalog grid: 4 per row on phones, more on wider screens */
        <div className="grid grid-cols-4 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8 gap-x-2 gap-y-4 sm:gap-x-4 sm:gap-y-6 px-3.5 md:px-0 py-1">
          {loading && items.length === 0
            ? Array.from({ length: 8 }).map((_, idx) => (
                <SkeletonCard key={idx} ranked={ranked} fluid />
              ))
            : items.map((drama, idx) => {
                const itemKey = `${drama.provider}:${drama.bookId}`;
                const cont = continueEpisodesMap?.[itemKey];
                return (
                  <DramaCard
                    key={`${title}-${drama.provider}-${drama.bookId}`}
                    drama={drama}
                    rank={ranked ? idx + 1 : undefined}
                    badgeStyle={badgeStyle}
                    subBadgeText={subBadgeText}
                    continueEpisode={cont?.episode}
                    continueCurrentTime={cont?.currentTime}
                    continueProgress={cont?.progress}
                    isSaved={myListIds.includes(itemKey)}
                    fluid
                    onSelect={onSelectDrama}
                    onQuickPlay={onQuickPlay}
                    onToggleMyList={onToggleMyList}
                    onRemoveHistory={onRemoveHistory}
                  />
                );
              })}
        </div>
      )}
    </section>
  );
};
