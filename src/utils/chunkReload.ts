// Reload-once recovery for stale lazy chunks after a deploy.
//
// After each deploy the hashed chunk filenames change and old chunks
// disappear from dist. A tab (or service-worker cached HTML) from
// before the deploy then fails its dynamic import and React shows the
// root error boundary ("Unable to render the catalog view"). A single
// automatic reload fetches fresh HTML + chunks and recovers. A
// sessionStorage timestamp guard prevents reload loops when the chunk
// is genuinely missing.

export const CHUNK_RELOAD_GUARD_KEY = 'kd_chunk_reload_at';
export const CHUNK_RELOAD_GUARD_WINDOW_MS = 30_000;

export function isChunkLoadError(error: unknown): boolean {
  if (!error) return false;
  const name = error instanceof Error ? error.name : '';
  const message = error instanceof Error ? error.message : String(error);
  return (
    name === 'ChunkLoadError' ||
    /Loading chunk [\w-]+ failed/i.test(message) ||
    /Failed to fetch dynamically imported module/i.test(message) ||
    /Importing a module script failed/i.test(message) ||
    /error loading dynamically imported module/i.test(message) ||
    /Unable to preload CSS/i.test(message)
  );
}

export interface ReloadGuardStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function shouldReloadForChunkError(
  error: unknown,
  storage: ReloadGuardStorage | null,
  now: number = Date.now()
): boolean {
  if (!isChunkLoadError(error)) return false;
  try {
    const last = Number(storage?.getItem(CHUNK_RELOAD_GUARD_KEY) || 0);
    if (
      Number.isFinite(last) &&
      last > 0 &&
      now - last < CHUNK_RELOAD_GUARD_WINDOW_MS
    ) {
      return false;
    }
    storage?.setItem(CHUNK_RELOAD_GUARD_KEY, String(now));
    return true;
  } catch {
    return true;
  }
}

let reloadTriggeredInPage = false;

export function maybeReloadOnceForChunkError(error: unknown): boolean {
  if (typeof window === 'undefined' || reloadTriggeredInPage) return false;
  let storage: ReloadGuardStorage | null = null;
  try {
    storage = window.sessionStorage;
  } catch {
    storage = null;
  }
  if (!shouldReloadForChunkError(error, storage)) return false;
  reloadTriggeredInPage = true;
  window.location.reload();
  return true;
}
