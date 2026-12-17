import type { Express, Request, Response } from 'express';
import { dbQuery, isDatabaseEnabled } from '../db.ts';
import { peekCachedHomeDataForSsr } from '../homeCache.ts';

interface EpisodeWatchCheckItem {
  bookId: string;
  provider: string;
  knownChapters: number;
  title?: string;
}

export interface EpisodeUpdateAlert {
  bookId: string;
  provider: string;
  title: string;
  previousChapters: number;
  latestChapters: number;
}

export function registerNotificationRoutes(app: Express): void {
  app.post('/api/notifications/check-episodes', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
    const items: EpisodeWatchCheckItem[] = [];

    for (const raw of rawItems.slice(0, 30)) {
      if (!raw || typeof raw !== 'object') continue;
      const bookId =
        typeof (raw as { bookId?: unknown }).bookId === 'string'
          ? (raw as { bookId: string }).bookId.trim()
          : '';
      const provider =
        typeof (raw as { provider?: unknown }).provider === 'string'
          ? (raw as { provider: string }).provider.trim()
          : '';
      const knownChapters = Math.max(
        1,
        Math.floor(Number((raw as { knownChapters?: unknown }).knownChapters) || 1)
      );
      const title =
        typeof (raw as { title?: unknown }).title === 'string'
          ? (raw as { title: string }).title.trim()
          : undefined;
      if (!bookId || !provider || bookId.length > 160 || provider.length > 64) {
        continue;
      }
      items.push({ bookId, provider, knownChapters, title });
    }

    if (items.length === 0) {
      res.json({ ok: true, updates: [] });
      return;
    }

    const updatesMap = new Map<string, EpisodeUpdateAlert>();

    // 1. Check DB catalog if connected (fast batched parameterized query)
    if (isDatabaseEnabled()) {
      try {
        const ids = items.map((item) => item.bookId);
        const dbRes = await dbQuery<{
          drama_id: string;
          provider: string;
          title: string;
          chapter_count: number;
        }>(
          `SELECT drama_id, provider, title, chapter_count
           FROM drama_catalog
           WHERE drama_id = ANY($1::text[])`,
          [ids]
        );
        if (dbRes && dbRes.rows.length > 0) {
          const rowMap = new Map<string, { title: string; chapters: number }>();
          for (const row of dbRes.rows) {
            rowMap.set(`${row.provider}:${row.drama_id}`, {
              title: row.title,
              chapters: Number(row.chapter_count) || 0,
            });
          }
          for (const item of items) {
            const match = rowMap.get(`${item.provider}:${item.bookId}`);
            if (match && match.chapters > item.knownChapters) {
              updatesMap.set(`${item.provider}:${item.bookId}`, {
                bookId: item.bookId,
                provider: item.provider,
                title: item.title || match.title,
                previousChapters: item.knownChapters,
                latestChapters: match.chapters,
              });
            }
          }
        }
      } catch {
        // Non-fatal fallback to home snapshot
      }
    }

    // 2. Also cross-check live home catalog snapshot (handles DB-less mode cleanly)
    const homeSnap = await peekCachedHomeDataForSsr('id').catch(() => null);
    if (homeSnap) {
      const allHome = [
        ...(homeSnap.heroSpotlights ?? []),
        ...(homeSnap.trendingTop ?? []),
        ...(homeSnap.hotReleases ?? []),
        ...(homeSnap.catalogGrid ?? []),
      ];
      const homeByKey = new Map<string, { title: string; chapters: number }>();
      for (const entry of allHome) {
        homeByKey.set(`${entry.provider}:${entry.bookId}`, {
          title: entry.title,
          chapters: Number(entry.chapterCount) || 0,
        });
      }
      for (const item of items) {
        const key = `${item.provider}:${item.bookId}`;
        if (updatesMap.has(key)) continue;
        const hit = homeByKey.get(key);
        if (hit && hit.chapters > item.knownChapters) {
          updatesMap.set(key, {
            bookId: item.bookId,
            provider: item.provider,
            title: item.title || hit.title,
            previousChapters: item.knownChapters,
            latestChapters: hit.chapters,
          });
        }
      }
    }

    res.json({ ok: true, updates: Array.from(updatesMap.values()) });
  });
}
