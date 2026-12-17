import { useCallback, useEffect, useRef, useState } from 'react';
import type { DramaItem } from '../types/drama';

export interface WatchlistEpisodeAlert {
  bookId: string;
  provider: string;
  title: string;
  previousChapters: number;
  latestChapters: number;
  seen: boolean;
}

const KNOWN_CHAPTERS_KEY = 'kd_watchlist_known_chapters_v1';
const PUSH_OPT_IN_KEY = 'kd_episode_push_optin_v1';

function readKnownChapters(): Record<string, number> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(KNOWN_CHAPTERS_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeKnownChapters(map: Record<string, number>): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(KNOWN_CHAPTERS_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function useWatchlistNotifications(watchlistItems: readonly DramaItem[]) {
  const [alerts, setAlerts] = useState<WatchlistEpisodeAlert[]>([]);
  const [checking, setChecking] = useState(false);
  const [pushEnabled, setPushEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return localStorage.getItem(PUSH_OPT_IN_KEY) === '1';
    } catch {
      return false;
    }
  });
  const checkedOnceRef = useRef(false);

  const checkForUpdates = useCallback(async () => {
    if (!watchlistItems || watchlistItems.length === 0) {
      setAlerts([]);
      return;
    }

    const knownMap = readKnownChapters();
    const payloadItems: Array<{
      bookId: string;
      provider: string;
      knownChapters: number;
      title: string;
    }> = [];

    for (const item of watchlistItems.slice(0, 30)) {
      if (!item.bookId || !item.provider) continue;
      const key = `${item.provider}:${item.bookId}`;
      const baseline = Math.max(
        knownMap[key] ?? 0,
        Number(item.chapterCount) || 1
      );
      if (!(key in knownMap)) {
        knownMap[key] = baseline;
      }
      payloadItems.push({
        bookId: item.bookId,
        provider: item.provider,
        knownChapters: baseline,
        title: item.title,
      });
    }
    writeKnownChapters(knownMap);

    if (payloadItems.length === 0) return;

    setChecking(true);
    try {
      const res = await fetch('/api/notifications/check-episodes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: payloadItems }),
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        ok?: boolean;
        updates?: Array<{
          bookId: string;
          provider: string;
          title: string;
          previousChapters: number;
          latestChapters: number;
        }>;
      };
      const updates = Array.isArray(data.updates) ? data.updates : [];
      if (updates.length > 0) {
        setAlerts(
          updates.map((u) => ({
            ...u,
            seen: false,
          }))
        );

        // Fire native browser notification if user opted in & granted permission
        if (
          pushEnabled &&
          typeof window !== 'undefined' &&
          'Notification' in window &&
          Notification.permission === 'granted'
        ) {
          const first = updates[0];
          const extraCount = updates.length - 1;
          const bodyText =
            extraCount > 0
              ? `${first.title} (Ep ${first.latestChapters}) dan ${extraCount} drama lainnya memiliki episode baru.`
              : `${first.title} kini tersedia hingga Episode ${first.latestChapters}.`;
          try {
            new Notification('KanoDrama — Episode Baru', {
              body: bodyText,
              icon: '/pwa-192x192.png',
            });
          } catch {
            // Ignore environments blocking direct Notification constructor
          }
        }
      }
    } catch {
      // Non-fatal
    } finally {
      setChecking(false);
    }
  }, [watchlistItems, pushEnabled]);

  useEffect(() => {
    if (watchlistItems.length === 0) return;
    if (checkedOnceRef.current) return;
    checkedOnceRef.current = true;
    const timer = window.setTimeout(() => {
      void checkForUpdates();
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [watchlistItems.length, checkForUpdates]);

  const markAllSeen = useCallback(() => {
    const knownMap = readKnownChapters();
    setAlerts((prev) =>
      prev.map((a) => {
        knownMap[`${a.provider}:${a.bookId}`] = Math.max(
          knownMap[`${a.provider}:${a.bookId}`] ?? 0,
          a.latestChapters
        );
        return { ...a, seen: true };
      })
    );
    writeKnownChapters(knownMap);
  }, []);

  const togglePushNotifications = useCallback(async (): Promise<boolean> => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return false;
    }
    if (pushEnabled) {
      setPushEnabled(false);
      try {
        localStorage.setItem(PUSH_OPT_IN_KEY, '0');
      } catch {
        // Ignore
      }
      return false;
    }
    let permission = Notification.permission;
    if (permission === 'default') {
      permission = await Notification.requestPermission();
    }
    if (permission === 'granted') {
      setPushEnabled(true);
      try {
        localStorage.setItem(PUSH_OPT_IN_KEY, '1');
      } catch {
        // Ignore
      }
      return true;
    }
    return false;
  }, [pushEnabled]);

  return {
    alerts,
    unreadCount: alerts.filter((a) => !a.seen).length,
    checking,
    pushEnabled,
    checkForUpdates,
    markAllSeen,
    togglePushNotifications,
  };
}
