import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

process.env.KD_DISABLE_AUTO_LISTEN = '1';
process.env.SITE_URL = 'https://kano-drama.live';
delete process.env.DATABASE_URL;
delete process.env.GOOGLE_INDEXING_SERVICE_ACCOUNT_JSON;

import { Pool } from 'pg';
import {
  _setDbPoolForTest,
  bumpSitemapCatalogVersion,
  getSitemapBumpStats,
  getSitemapCatalogVersion,
  markMovieAvailability,
  upsertDramaCatalogBatchInDb,
  upsertMoviesBatchInDb,
  type CatalogUpsertItem,
  type MovieUpsertInput,
} from '../server/db.ts';
import {
  syncDramasToCatalogDb,
  type CachedDramaItem,
} from '../server/homeCache.ts';

// ---------------------------------------------------------------------------
// E: bump instrumentation records source + counters without changing the
// version semantics (exactly +1 per bump).
// ---------------------------------------------------------------------------
test('instrumentation: bump increments version by one and counts per source', () => {
  const before = getSitemapBumpStats();
  const returned = bumpSitemapCatalogVersion('test-probe');
  const after = getSitemapBumpStats();
  assert.equal(returned, before.version + 1);
  assert.equal(after.version, before.version + 1);
  assert.equal(after.total, before.total + 1);
  assert.equal(
    (after.bySource['test-probe'] || 0),
    (before.bySource['test-probe'] || 0) + 1
  );
});

// ---------------------------------------------------------------------------
// A: movie availability bumps only on real state transitions.
// ---------------------------------------------------------------------------
test('availability: re-marking the same state does not bump', () => {
  const slug = 'bump-availability-test-slug';
  const v0 = getSitemapCatalogVersion();

  markMovieAvailability(slug, false);
  assert.equal(getSitemapCatalogVersion(), v0 + 1, 'first unavailable mark bumps');
  markMovieAvailability(slug, false);
  assert.equal(getSitemapCatalogVersion(), v0 + 1, 'same unavailable mark is quiet');

  markMovieAvailability(slug, true);
  assert.equal(getSitemapCatalogVersion(), v0 + 2, 'back to available bumps');
  markMovieAvailability(slug, true);
  assert.equal(getSitemapCatalogVersion(), v0 + 2, 'same available mark is quiet');

  markMovieAvailability(slug, true, true);
  assert.equal(getSitemapCatalogVersion(), v0 + 3, 'becoming verified bumps');
  markMovieAvailability(slug, true, true);
  assert.equal(getSitemapCatalogVersion(), v0 + 3, 'same verified mark is quiet');

  markMovieAvailability(slug, false);
  assert.equal(
    getSitemapCatalogVersion(),
    v0 + 4,
    'unavailable transition bumps exactly once'
  );
  markMovieAvailability(slug, false);
  assert.equal(getSitemapCatalogVersion(), v0 + 4, 'repeat unavailable is quiet');
});

// ---------------------------------------------------------------------------
// A: slug-memory eviction must not cause false bumps. A slug missing from
// the bounded 10k memory (never seen, or evicted) with identical content
// is not a catalog change. Uses a fake pool whose upserts write nothing,
// isolating the in-memory indexed-drama path.
// ---------------------------------------------------------------------------
test('indexed memory: first-seen and evicted slugs do not bump on identical content', async (t) => {
  const fakePool: any = {
    query: async () => ({ rows: [], rowCount: 0 }),
    connect: async () => ({
      query: async () => ({ rows: [], rowCount: 0 }),
      release: () => {},
    }),
  };
  _setDbPoolForTest(fakePool);
  t.after(() => _setDbPoolForTest(null));

  const itemA: CachedDramaItem = {
    bookId: 'evict-test-alpha',
    title: 'Evict Test Alpha',
    slug: 'evict-test-alpha',
    cover: 'https://img.kano-drama.live/evict-alpha.jpg',
    description: 'Alpha synopsis for eviction test.',
    chapterCount: 10,
    tags: ['Romance'],
    isVip: false,
    provider: 'DramaBoxV2',
  };

  const v0 = getSitemapCatalogVersion();
  await syncDramasToCatalogDb([itemA], 'test-evict');
  assert.equal(
    getSitemapCatalogVersion(),
    v0,
    'first-seen slug with no DB write must not bump'
  );

  // Flood the 10k-entry memory so itemA is evicted.
  const flood: CachedDramaItem[] = Array.from({ length: 10_001 }, (_, i) => ({
    bookId: `evict-flood-${i}`,
    title: `Evict Flood ${i}`,
    slug: `evict-flood-${i}`,
    cover: 'https://img.kano-drama.live/flood.jpg',
    description: 'Flood synopsis.',
    chapterCount: 5,
    tags: [],
    isVip: false,
    provider: 'DramaBoxV2',
  }));
  await syncDramasToCatalogDb(flood, 'test-evict');
  assert.equal(
    getSitemapCatalogVersion(),
    v0,
    'flooding first-seen slugs must not bump'
  );

  // itemA was evicted; identical content returning must stay quiet.
  await syncDramasToCatalogDb([itemA], 'test-evict');
  assert.equal(
    getSitemapCatalogVersion(),
    v0,
    'evicted slug returning with identical content must not bump'
  );

  // A real improvement over the remembered item still bumps, labelled
  // with the indexed-memory source.
  const statsBefore = getSitemapBumpStats();
  await syncDramasToCatalogDb([{ ...itemA, chapterCount: 11 }], 'test-evict');
  assert.equal(
    getSitemapCatalogVersion(),
    v0 + 1,
    'chapter increase over remembered item bumps'
  );
  const statsAfter = getSitemapBumpStats();
  assert.equal(
    (statsAfter.bySource['test-evict:indexed-memory'] || 0),
    (statsBefore.bySource['test-evict:indexed-memory'] || 0) + 1
  );
});

// ---------------------------------------------------------------------------
// Guard: the change-detection predicates stay in the upsert SQL. Real
// behaviour is proven against scratch PostgreSQL below; this only stops
// accidental predicate removal.
// ---------------------------------------------------------------------------
test('sql shape: upserts carry IS DISTINCT FROM change detection', () => {
  const dbSource = fs.readFileSync(
    path.resolve(process.cwd(), 'server/db.ts'),
    'utf8'
  );
  assert.ok(dbSource.includes('drama_catalog.slug IS DISTINCT FROM EXCLUDED.slug'));
  assert.ok(dbSource.includes('EXCLUDED.chapter_count > drama_catalog.chapter_count'));
  assert.ok(dbSource.includes('IS DISTINCT FROM drama_catalog.drama_json'));
  assert.ok(dbSource.includes('IS DISTINCT FROM movies.movie_id'));
  assert.ok(dbSource.includes('movies.movie_json || EXCLUDED.movie_json'));
  assert.ok(dbSource.includes('is_available IS DISTINCT FROM $2'));
});

// ---------------------------------------------------------------------------
// A: real change detection against a scratch PostgreSQL cluster.
// Identical re-upserts must not bump (and must not rewrite updated_at);
// any real field change, and new rows, must bump exactly once per batch.
// Skipped when PostgreSQL server binaries are unavailable.
// ---------------------------------------------------------------------------

function findPgBin(name: string): string | null {
  for (const major of ['16', '15', '14', '17']) {
    const candidate = `/usr/lib/postgresql/${major}/bin/${name}`;
    if (fs.existsSync(candidate)) return candidate;
  }
  const which = spawnSync('which', [name], { encoding: 'utf8' });
  const found = which.stdout?.trim();
  return found && fs.existsSync(found) ? found : null;
}

const SCRATCH_DDL = `
CREATE TABLE drama_catalog (
  drama_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  cover TEXT NOT NULL DEFAULT '',
  chapter_count INTEGER NOT NULL DEFAULT 1,
  genres TEXT[] NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'Completed',
  popularity_score BIGINT NOT NULL DEFAULT 0,
  rating NUMERIC(3,2) NOT NULL DEFAULT 4.80,
  play_count TEXT,
  is_vip BOOLEAN NOT NULL DEFAULT FALSE,
  drama_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (drama_id, provider)
);
CREATE TABLE movies (
  slug TEXT PRIMARY KEY,
  movie_id TEXT NOT NULL,
  title TEXT NOT NULL,
  cover TEXT NOT NULL DEFAULT '',
  cover_hz TEXT NOT NULL DEFAULT '',
  poster TEXT NOT NULL DEFAULT '',
  synopsis TEXT NOT NULL DEFAULT '',
  year TEXT NOT NULL DEFAULT '',
  area TEXT NOT NULL DEFAULT '',
  director TEXT NOT NULL DEFAULT '',
  actors TEXT[] NOT NULL DEFAULT '{}',
  genres TEXT[] NOT NULL DEFAULT '{}',
  rating TEXT NOT NULL DEFAULT '',
  quality TEXT NOT NULL DEFAULT '',
  badge TEXT NOT NULL DEFAULT '',
  movie_type TEXT NOT NULL DEFAULT 'movie',
  update_info TEXT NOT NULL DEFAULT '',
  providers_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  recommendations_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  movie_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  popularity_score BIGINT NOT NULL DEFAULT 0,
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  detail_verified BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE lk21_cache (
  cache_key TEXT PRIMARY KEY,
  endpoint TEXT NOT NULL,
  payload_json JSONB NOT NULL,
  updated_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL
);
`;

async function startScratchPg(): Promise<{
  pool: Pool;
  stop: () => Promise<void>;
} | null> {
  const initdb = findPgBin('initdb');
  const pgCtl = findPgBin('pg_ctl');
  if (!initdb || !pgCtl) return null;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kd-bump-pg-'));
  const dataDir = path.join(dir, 'data');
  try {
    execFileSync(
      initdb,
      ['-D', dataDir, '-U', 'postgres', '--auth=trust', '--no-instructions'],
      { stdio: 'pipe' }
    );
    execFileSync(
      pgCtl,
      [
        '-D',
        dataDir,
        '-l',
        path.join(dir, 'pg.log'),
        '-o',
        `-k ${dir} -c listen_addresses='' -c fsync=off -c full_page_writes=off`,
        '-w',
        'start',
      ],
      { stdio: 'pipe' }
    );
  } catch {
    fs.rmSync(dir, { recursive: true, force: true });
    return null;
  }
  const pool = new Pool({ host: dir, user: 'postgres', database: 'postgres', max: 4 });
  await pool.query(SCRATCH_DDL);
  return {
    pool,
    stop: async () => {
      await pool.end().catch(() => {});
      try {
        execFileSync(pgCtl, ['-D', dataDir, '-m', 'immediate', 'stop'], {
          stdio: 'pipe',
        });
      } catch {
        // Already stopped.
      }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function dramaItem(overrides: Partial<CatalogUpsertItem> = {}): CatalogUpsertItem {
  return {
    dramaId: 'bump-test-1',
    provider: 'DramaBoxV2',
    slug: 'bump-test-drama-one',
    title: 'Bump Test Drama One',
    description: 'A synopsis used for bump change-detection tests.',
    cover: 'https://img.kano-drama.live/bump-test-1.jpg',
    chapterCount: 40,
    genres: ['Romance'],
    status: 'Completed',
    popularityScore: 12345,
    rating: 4.5,
    playCount: '100K',
    isVip: false,
    dramaJson: {
      bookId: 'bump-test-1',
      title: 'Bump Test Drama One',
      chapterCount: 40,
      rank: 3,
    },
    ...overrides,
  };
}

function movieItem(overrides: Partial<MovieUpsertInput> = {}): MovieUpsertInput {
  return {
    slug: 'bump-test-movie-one',
    movieId: 'bump-movie-1',
    title: 'Bump Test Movie One',
    cover: 'https://img.kano-drama.live/bump-movie-1.jpg',
    synopsis: 'A movie synopsis for bump tests.',
    year: '2026',
    genres: ['Drama'],
    rating: '7.5',
    movieType: 'movie',
    providers: [],
    recommendations: [],
    movieJson: { slug: 'bump-test-movie-one', title: 'Bump Test Movie One' },
    popularityScore: 5000,
    isAvailable: true,
    detailVerified: false,
    ...overrides,
  };
}

test('change detection: identical re-upserts do not bump; real changes and new rows do (scratch PostgreSQL)', async (t) => {
  const scratch = await startScratchPg();
  if (!scratch) {
    t.skip('PostgreSQL server binaries unavailable');
    return;
  }
  _setDbPoolForTest(scratch.pool as any);
  t.after(async () => {
    _setDbPoolForTest(null);
    await scratch.stop();
  });

  // --- Drama: new row bumps, identical re-upsert is quiet ---
  let v = getSitemapCatalogVersion();
  const insertNotes = await upsertDramaCatalogBatchInDb(
    [dramaItem()],
    'test-drama-source'
  );
  assert.equal(getSitemapCatalogVersion(), v + 1, 'new drama row bumps');
  assert.equal(insertNotes.length, 1);
  assert.equal(insertNotes[0].reason, 'new_drama');
  assert.equal(
    getSitemapBumpStats().bySource['test-drama-source'],
    1,
    'bump counted under its source label'
  );

  const updatedAtAfterInsert = (
    await scratch.pool.query(
      'SELECT updated_at FROM drama_catalog WHERE drama_id = $1',
      ['bump-test-1']
    )
  ).rows[0].updated_at as Date;

  v = getSitemapCatalogVersion();
  const identicalNotes = await upsertDramaCatalogBatchInDb([dramaItem()]);
  assert.equal(getSitemapCatalogVersion(), v, 'identical drama re-upsert must not bump');
  assert.equal(identicalNotes.length, 0);
  const updatedAtAfterIdentical = (
    await scratch.pool.query(
      'SELECT updated_at FROM drama_catalog WHERE drama_id = $1',
      ['bump-test-1']
    )
  ).rows[0].updated_at as Date;
  assert.equal(
    updatedAtAfterIdentical.getTime(),
    updatedAtAfterInsert.getTime(),
    'identical re-upsert must not rewrite updated_at'
  );

  // --- Drama: chapter increase bumps with new_episode notification ---
  const ep41 = dramaItem({
    chapterCount: 41,
    dramaJson: {
      bookId: 'bump-test-1',
      title: 'Bump Test Drama One',
      chapterCount: 41,
      rank: 3,
    },
  });
  const epNotes = await upsertDramaCatalogBatchInDb([ep41]);
  assert.equal(getSitemapCatalogVersion(), v + 1, 'chapter increase bumps');
  assert.equal(epNotes.length, 1);
  assert.equal(epNotes[0].reason, 'new_episode');

  v = getSitemapCatalogVersion();
  await upsertDramaCatalogBatchInDb([ep41]);
  assert.equal(getSitemapCatalogVersion(), v, 'identical after episode bump is quiet');

  // Lower chapter count (GREATEST keeps stored) + same json: quiet.
  await upsertDramaCatalogBatchInDb([{ ...ep41, chapterCount: 10 }]);
  assert.equal(
    getSitemapCatalogVersion(),
    v,
    'lower chapter count with identical content must not bump'
  );

  // Empty description merges to stored value: quiet.
  await upsertDramaCatalogBatchInDb([{ ...ep41, description: '' }]);
  assert.equal(
    getSitemapCatalogVersion(),
    v,
    'empty description merge must not bump'
  );

  // Genre change bumps.
  const genreChanged = { ...ep41, genres: ['Romance', 'CEO'] };
  await upsertDramaCatalogBatchInDb([genreChanged]);
  assert.equal(getSitemapCatalogVersion(), v + 1, 'genre change bumps');

  // drama_json-only change bumps (any written field change counts).
  v = getSitemapCatalogVersion();
  await upsertDramaCatalogBatchInDb([
    {
      ...genreChanged,
      dramaJson: { ...genreChanged.dramaJson, rank: 1 },
    },
  ]);
  assert.equal(getSitemapCatalogVersion(), v + 1, 'drama_json change bumps');

  // Batch with one identical + one new row bumps exactly once.
  v = getSitemapCatalogVersion();
  const batchNotes = await upsertDramaCatalogBatchInDb([
    {
      ...genreChanged,
      dramaJson: { ...genreChanged.dramaJson, rank: 1 },
    },
    dramaItem({
      dramaId: 'bump-test-2',
      slug: 'bump-test-drama-two',
      title: 'Bump Test Drama Two',
      dramaJson: { bookId: 'bump-test-2', title: 'Bump Test Drama Two', chapterCount: 40, rank: 3 },
    }),
  ]);
  assert.equal(getSitemapCatalogVersion(), v + 1, 'mixed batch bumps exactly once');
  assert.equal(batchNotes.length, 1);
  assert.equal(batchNotes[0].reason, 'new_drama');

  // --- Movie: new row bumps, identical re-upsert is quiet ---
  v = getSitemapCatalogVersion();
  const inserted = await upsertMoviesBatchInDb([movieItem()], 'test-movie-source');
  assert.equal(getSitemapCatalogVersion(), v + 1, 'new movie row bumps');
  assert.equal(inserted.length, 1);
  assert.equal(getSitemapBumpStats().bySource['test-movie-source'], 1);

  v = getSitemapCatalogVersion();
  const reinserted = await upsertMoviesBatchInDb([movieItem()]);
  assert.equal(getSitemapCatalogVersion(), v, 'identical movie re-upsert must not bump');
  assert.equal(reinserted.length, 0);

  // Lower popularity (GREATEST keeps stored): quiet.
  await upsertMoviesBatchInDb([movieItem({ popularityScore: 100 })]);
  assert.equal(getSitemapCatalogVersion(), v, 'lower popularity must not bump');

  // Synopsis change bumps.
  const synopsisChanged = movieItem({ synopsis: 'A changed movie synopsis.' });
  await upsertMoviesBatchInDb([synopsisChanged]);
  assert.equal(getSitemapCatalogVersion(), v + 1, 'synopsis change bumps');

  // Becoming detail-verified bumps.
  v = getSitemapCatalogVersion();
  const verified = { ...synopsisChanged, detailVerified: true };
  await upsertMoviesBatchInDb([verified]);
  assert.equal(getSitemapCatalogVersion(), v + 1, 'detail verification bumps');

  v = getSitemapCatalogVersion();
  await upsertMoviesBatchInDb([verified]);
  assert.equal(getSitemapCatalogVersion(), v, 'identical verified re-upsert is quiet');

  // Availability flip via verified upsert bumps.
  const unavailable = { ...verified, isAvailable: false };
  await upsertMoviesBatchInDb([unavailable]);
  assert.equal(getSitemapCatalogVersion(), v + 1, 'availability flip bumps');

  v = getSitemapCatalogVersion();
  await upsertMoviesBatchInDb([unavailable]);
  assert.equal(getSitemapCatalogVersion(), v, 'identical unavailable re-upsert is quiet');

  // Providers change bumps.
  await upsertMoviesBatchInDb([
    { ...unavailable, providers: [{ name: 'TestSrc', url: 'https://example.com/v' }] },
  ]);
  assert.equal(getSitemapCatalogVersion(), v + 1, 'providers change bumps');
});
