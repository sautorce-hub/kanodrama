import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import {
  getAdminPayoutSecret,
  getAuthSessionSecret,
} from '../config.ts';
import {
  dbQuery,
  getDatabaseStatus,
  isDatabaseEnabled,
} from '../db.ts';
import { getHomeCacheStatus } from '../homeCache.ts';

export interface ProviderHealthEntry {
  provider: string;
  successCount: number;
  errorCount: number;
  consecutiveErrors: number;
  avgLatencyMs: number;
  lastError: string | null;
  lastUpdatedAt: number;
  circuitOpenUntil: number;
}

const MAX_TRACKED_PROVIDERS = 100;
const providerHealthMap = new Map<string, ProviderHealthEntry>();
const CIRCUIT_BREAKER_THRESHOLD = 4;
const CIRCUIT_BREAKER_OPEN_MS = 3 * 60 * 1000;

let inMemoryClaimedPasscodeHash: string | null = null;
const ADMIN_HASH_CACHE_KEY = 'kd_admin_passcode_hash_v1';

function cleanStr(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val.trim() : fallback;
}

function hashPasscodeWithSalt(passcode: string, saltHex?: string): string {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPasscodeAgainstHash(passcode: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return false;
  try {
    const derived = crypto.scryptSync(passcode, parts[0], 64);
    const expected = Buffer.from(parts[1], 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

async function readClaimedPasscodeHash(): Promise<string | null> {
  if (inMemoryClaimedPasscodeHash) return inMemoryClaimedPasscodeHash;
  if (!isDatabaseEnabled()) return null;
  try {
    const res = await dbQuery<{ payload_json: { hash?: string } }>(
      `SELECT payload_json FROM api_response_cache WHERE cache_key = $1 LIMIT 1`,
      [ADMIN_HASH_CACHE_KEY]
    );
    const stored = res?.rows?.[0]?.payload_json?.hash;
    if (typeof stored === 'string' && stored.includes(':')) {
      inMemoryClaimedPasscodeHash = stored;
      return stored;
    }
  } catch {
    // Ignore read error when table is unavailable
  }
  return null;
}

async function persistClaimedPasscodeHash(hash: string): Promise<void> {
  inMemoryClaimedPasscodeHash = hash;
  if (!isDatabaseEnabled()) return;
  try {
    await dbQuery(
      `INSERT INTO api_response_cache (cache_key, payload_json, updated_at, expires_at)
       VALUES ($1, $2::jsonb, NOW(), NOW() + INTERVAL '3650 days')
       ON CONFLICT (cache_key) DO UPDATE
       SET payload_json = EXCLUDED.payload_json, updated_at = NOW(), expires_at = EXCLUDED.expires_at`,
      [ADMIN_HASH_CACHE_KEY, JSON.stringify({ hash })]
    );
  } catch {
    // Keep in memory if DB write fails
  }
}

function signAdminToken(expMs: number): string {
  const signingKey = getAdminPayoutSecret() || getAuthSessionSecret();
  const payload = Buffer.from(JSON.stringify({ role: 'admin', exp: expMs })).toString(
    'base64url'
  );
  const sig = crypto
    .createHmac('sha256', signingKey)
    .update(payload)
    .digest('base64url');
  return `kdadm.${payload}.${sig}`;
}

export function verifyAdminToken(token: string): boolean {
  if (!token.startsWith('kdadm.')) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [, payload, sig] = parts;
  if (!payload || !sig) return false;
  const signingKey = getAdminPayoutSecret() || getAuthSessionSecret();
  const expectedSig = crypto
    .createHmac('sha256', signingKey)
    .update(payload)
    .digest('base64url');
  try {
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length) return false;
    if (!crypto.timingSafeEqual(sigBuf, expBuf)) return false;
    const parsed = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8')
    ) as { role?: string; exp?: number };
    if (parsed.role !== 'admin') return false;
    if (!parsed.exp || Date.now() > parsed.exp) return false;
    return true;
  } catch {
    return false;
  }
}

export function recordProviderHealthReport(input: {
  provider: string;
  ok: boolean;
  latencyMs?: number;
  error?: string;
}): ProviderHealthEntry | null {
  const provider = cleanStr(input.provider).slice(0, 48);
  if (!provider || !/^[a-zA-Z0-9_-]+$/.test(provider)) return null;

  const now = Date.now();
  const latency =
    typeof input.latencyMs === 'number' &&
    Number.isFinite(input.latencyMs) &&
    input.latencyMs >= 0
      ? Math.min(60_000, Math.round(input.latencyMs))
      : 0;

  let entry = providerHealthMap.get(provider);
  if (!entry) {
    if (providerHealthMap.size >= MAX_TRACKED_PROVIDERS) {
      const oldest = providerHealthMap.keys().next().value;
      if (oldest) providerHealthMap.delete(oldest);
    }
    entry = {
      provider,
      successCount: 0,
      errorCount: 0,
      consecutiveErrors: 0,
      avgLatencyMs: latency,
      lastError: null,
      lastUpdatedAt: now,
      circuitOpenUntil: 0,
    };
  }

  if (input.ok) {
    entry.successCount += 1;
    entry.consecutiveErrors = 0;
    entry.circuitOpenUntil = 0;
    if (latency > 0) {
      entry.avgLatencyMs =
        entry.avgLatencyMs > 0
          ? Math.round(entry.avgLatencyMs * 0.7 + latency * 0.3)
          : latency;
    }
  } else {
    entry.errorCount += 1;
    entry.consecutiveErrors += 1;
    entry.lastError = cleanStr(input.error).slice(0, 140) || 'Request failed';
    if (entry.consecutiveErrors >= CIRCUIT_BREAKER_THRESHOLD) {
      entry.circuitOpenUntil = now + CIRCUIT_BREAKER_OPEN_MS;
    }
  }
  entry.lastUpdatedAt = now;
  providerHealthMap.set(provider, entry);
  return entry;
}

export function getProviderHealthSnapshot(): {
  providers: ProviderHealthEntry[];
  degradedProviders: string[];
} {
  const now = Date.now();
  const list = Array.from(providerHealthMap.values()).sort(
    (a, b) => b.errorCount - a.errorCount || b.avgLatencyMs - a.avgLatencyMs
  );
  const degradedProviders = list
    .filter((entry) => entry.circuitOpenUntil > now)
    .map((entry) => entry.provider);
  return { providers: list, degradedProviders };
}

async function verifyAdminRequest(
  req: Request,
  res: Response
): Promise<boolean> {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');

  const authHeader = cleanStr(req.headers.authorization);
  const bearer = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const headerSecret = cleanStr(req.headers['x-admin-secret']);

  if (bearer && verifyAdminToken(bearer)) {
    return true;
  }

  const candidate = headerSecret || bearer;
  const envSecret = getAdminPayoutSecret();
  if (envSecret) {
    if (!candidate) {
      res.status(401).json({ ok: false, error: 'Missing admin authorization' });
      return false;
    }
    const exp = crypto.createHash('sha256').update(envSecret).digest();
    const got = crypto.createHash('sha256').update(candidate).digest();
    if (!crypto.timingSafeEqual(exp, got)) {
      res.status(401).json({ ok: false, error: 'Invalid admin credentials' });
      return false;
    }
    return true;
  }

  const claimedHash = await readClaimedPasscodeHash();
  if (!claimedHash) {
    res.status(428).json({
      ok: false,
      needsSetup: true,
      error: 'Admin passcode not yet initialized',
    });
    return false;
  }
  if (!candidate || !verifyPasscodeAgainstHash(candidate, claimedHash)) {
    res.status(401).json({ ok: false, error: 'Invalid admin passcode' });
    return false;
  }
  return true;
}

export function registerAdminRoutes(app: Express): void {
  // Public-safe provider telemetry & circuit breaker status
  app.post('/api/provider-health/report', (req: Request, res: Response) => {
    const provider = cleanStr(req.body?.provider);
    const ok = Boolean(req.body?.ok);
    const latencyMs =
      typeof req.body?.latencyMs === 'number' ? req.body.latencyMs : undefined;
    const error = typeof req.body?.error === 'string' ? req.body.error : undefined;

    const entry = recordProviderHealthReport({ provider, ok, latencyMs, error });
    if (!entry) {
      res.status(400).json({ ok: false, error: 'Invalid provider identifier' });
      return;
    }
    res.json({ ok: true, entry });
  });

  app.get('/api/provider-health/status', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const snap = getProviderHealthSnapshot();
    res.json({ ok: true, ...snap });
  });

  app.get('/api/admin/auth-mode', async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const configuredViaEnv = Boolean(getAdminPayoutSecret());
    const claimed = configuredViaEnv || Boolean(await readClaimedPasscodeHash());
    res.json({
      ok: true,
      configuredViaEnv,
      claimed,
    });
  });

  app.post('/api/admin/claim-passcode', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (getAdminPayoutSecret()) {
      res.status(409).json({
        ok: false,
        error: 'Admin secret is already configured on the server environment',
      });
      return;
    }
    const existing = await readClaimedPasscodeHash();
    if (existing) {
      res.status(409).json({
        ok: false,
        error: 'Admin passcode has already been claimed',
      });
      return;
    }
    const passcode = cleanStr(req.body?.passcode);
    if (passcode.length < 8 || passcode.length > 128) {
      res.status(400).json({
        ok: false,
        error: 'Passcode must be between 8 and 128 characters',
      });
      return;
    }
    const hash = hashPasscodeWithSalt(passcode);
    await persistClaimedPasscodeHash(hash);
    const token = signAdminToken(Date.now() + 4 * 60 * 60 * 1000);
    res.status(201).json({ ok: true, token });
  });

  app.post('/api/admin/login', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const passcode = cleanStr(req.body?.passcode);
    if (!passcode) {
      res.status(400).json({ ok: false, error: 'Passcode is required' });
      return;
    }

    const envSecret = getAdminPayoutSecret();
    if (envSecret) {
      const exp = crypto.createHash('sha256').update(envSecret).digest();
      const got = crypto.createHash('sha256').update(passcode).digest();
      if (!crypto.timingSafeEqual(exp, got)) {
        res.status(401).json({ ok: false, error: 'Invalid admin passcode' });
        return;
      }
      const token = signAdminToken(Date.now() + 4 * 60 * 60 * 1000);
      res.json({ ok: true, token });
      return;
    }

    const claimedHash = await readClaimedPasscodeHash();
    if (!claimedHash) {
      res.status(428).json({
        ok: false,
        needsSetup: true,
        error: 'Admin passcode not yet initialized',
      });
      return;
    }
    if (!verifyPasscodeAgainstHash(passcode, claimedHash)) {
      res.status(401).json({ ok: false, error: 'Invalid admin passcode' });
      return;
    }
    const token = signAdminToken(Date.now() + 4 * 60 * 60 * 1000);
    res.json({ ok: true, token });
  });

  app.get('/api/admin/overview', async (req: Request, res: Response) => {
    if (!(await verifyAdminRequest(req, res))) return;
    const dbHealth = getDatabaseStatus();
    const homeCache = await getHomeCacheStatus().catch(() => null);
    const providerHealth = getProviderHealthSnapshot();

    let pendingPayouts = 0;
    let totalComments = 0;
    let catalogTitles = 0;

    if (isDatabaseEnabled()) {
      const [payoutRes, commentRes, catalogRes] = await Promise.all([
        dbQuery<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM payout_requests WHERE status = 'pending'`
        ),
        dbQuery<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM comments`),
        dbQuery<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM drama_catalog`
        ),
      ]);
      pendingPayouts = Number(payoutRes?.rows?.[0]?.cnt || 0);
      totalComments = Number(commentRes?.rows?.[0]?.cnt || 0);
      catalogTitles = Number(catalogRes?.rows?.[0]?.cnt || 0);
    }

    res.json({
      ok: true,
      db: dbHealth,
      homeCache,
      counts: {
        pendingPayouts,
        totalComments,
        catalogTitles,
      },
      providerHealth,
    });
  });

  app.get('/api/admin/comments', async (req: Request, res: Response) => {
    if (!(await verifyAdminRequest(req, res))) return;
    if (!isDatabaseEnabled()) {
      res.json({ ok: true, dbConnected: false, items: [] });
      return;
    }
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 40));
    const search = cleanStr(req.query.q);
    try {
      const result = search
        ? await dbQuery<{
            id: string;
            drama_id: string;
            provider: string;
            episode_number: number;
            author_name: string;
            content: string;
            created_at: Date;
          }>(
            `SELECT id, drama_id, provider, episode_number, author_name, content, created_at
             FROM comments
             WHERE content ILIKE $1 OR author_name ILIKE $1
             ORDER BY created_at DESC
             LIMIT $2`,
            [`%${search}%`, limit]
          )
        : await dbQuery<{
            id: string;
            drama_id: string;
            provider: string;
            episode_number: number;
            author_name: string;
            content: string;
            created_at: Date;
          }>(
            `SELECT id, drama_id, provider, episode_number, author_name, content, created_at
             FROM comments
             ORDER BY created_at DESC
             LIMIT $1`,
            [limit]
          );

      const items = (result?.rows || []).map((row) => ({
        id: row.id,
        dramaId: row.drama_id,
        provider: row.provider,
        episodeNumber: Number(row.episode_number) || 1,
        authorName: row.author_name,
        content: row.content,
        createdAt: new Date(row.created_at).getTime(),
      }));
      res.json({ ok: true, dbConnected: true, items });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load comments',
      });
    }
  });

  app.delete('/api/admin/comments/:id', async (req: Request, res: Response) => {
    if (!(await verifyAdminRequest(req, res))) return;
    const id = cleanStr(req.params.id);
    if (!id || id.length > 120) {
      res.status(400).json({ ok: false, error: 'Invalid comment id' });
      return;
    }
    if (!isDatabaseEnabled()) {
      res.status(503).json({ ok: false, error: 'Database unavailable' });
      return;
    }
    try {
      const result = await dbQuery<{ id: string }>(
        `DELETE FROM comments WHERE id = $1 RETURNING id`,
        [id]
      );
      if (!result || result.rows.length === 0) {
        res.status(404).json({ ok: false, error: 'Comment not found' });
        return;
      }
      res.json({ ok: true, deletedId: id });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to delete comment',
      });
    }
  });
}
