import React from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { DramaProvider } from './context/DramaContext.tsx';
import { maybeReloadOnceForChunkError } from './utils/chunkReload.ts';
import './index.css';

class RootErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch(error: unknown) {
    console.error('[KanoDrama] Render error caught by RootErrorBoundary:', error);
    // Stale lazy chunk after a deploy: one automatic reload recovers
    // with fresh HTML/chunks instead of stranding the user here.
    maybeReloadOnceForChunkError(error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#090706] text-[#FAFAFA] flex items-center justify-center p-6 text-center">
          <div className="max-w-md space-y-4">
            <h1 className="text-xl font-bold">KanoDrama</h1>
            <p className="text-sm text-[#A1A1AA]">
              Unable to render the catalog view. Please reload to continue.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-5 py-2.5 rounded-full bg-[#EF4444] text-white text-sm font-semibold"
            >
              Reload
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

try {
  if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
    const expectedSwPath = import.meta.env.DEV ? '/dev-sw.js' : '/pwa-sw-v2.js';

    registerSW({
      immediate: true,
      onRegisteredSW(_swUrl, registration) {
        if (registration) {
          void registration.update().catch(() => {});
        }
      },
    });

    // Ensure any legacy service workers (e.g. old /sw.js or push workers) are replaced cleanly
    void navigator.serviceWorker
      .getRegistrations()
      .then((registrations) =>
        Promise.all(
          registrations.map(async (registration) => {
            const scriptUrl =
              registration.active?.scriptURL ||
              registration.waiting?.scriptURL ||
              registration.installing?.scriptURL ||
              '';
            if (!scriptUrl) return;
            try {
              const parsedPath = new URL(scriptUrl).pathname;
              if (parsedPath !== expectedSwPath) {
                await registration.unregister();
              } else {
                await registration.update();
              }
            } catch {
              // Ignore malformed script URLs or transient SW update errors
            }
          })
        )
      )
      .catch(() => {});
  }
} catch {
  // Ignore service worker security/storage restrictions in Incognito or embedded contexts
}

if (typeof window !== 'undefined') {
  window.addEventListener('unhandledrejection', (event) => {
    maybeReloadOnceForChunkError(event.reason);
  });
  window.addEventListener('error', (event) => {
    maybeReloadOnceForChunkError(event.error ?? event.message);
  });
}

// First-visit text flash guard: the boot shell is styled by inline
// critical CSS, but the React app needs the main Tailwind stylesheet.
// The previous guard only waited up to 1.5s for the stylesheet link,
// then rendered anyway; on a slow phone network (or when the load
// event fired before the listener attached) that uncovered raw
// unstyled text for a blink on first visit / hard refresh. Now the
// skeleton is cloned into a fixed overlay, the app renders beneath
// it, and the overlay is only lifted once Tailwind is *proven*
// applied (a probe element using a Tailwind utility class), with a
// bounded safety removal so a failed CSS request can never strand
// the user on the skeleton.
function tailwindApplied(): boolean {
  if (typeof document === 'undefined' || !document.body) return false;
  const probe = document.createElement('span');
  probe.className = 'hidden';
  probe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(probe);
  const applied = window.getComputedStyle(probe).display === 'none';
  probe.remove();
  return applied;
}

function waitForMainStylesheet(timeoutMs = 6000): Promise<boolean> {
  if (typeof document === 'undefined') return Promise.resolve(true);
  if (tailwindApplied()) return Promise.resolve(true);
  const link = document.querySelector<HTMLLinkElement>(
    'link[rel="stylesheet"][href*="/assets/"]'
  );
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const finish = (ok: boolean) => {
      window.clearInterval(poll);
      resolve(ok);
    };
    const poll = window.setInterval(() => {
      if (tailwindApplied()) finish(true);
      else if (Date.now() - startedAt >= timeoutMs) finish(false);
    }, 50);
    if (link) {
      link.addEventListener('load', () => {
        if (tailwindApplied()) finish(true);
      });
    }
  });
}

function mountApp() {
  const rootEl = document.getElementById('root');
  if (!rootEl) return;

  // Hold a clone of the server boot skeleton over the app while it
  // mounts, so replacing #root can never flash unstyled markup.
  let overlay: HTMLDivElement | null = null;
  const bootShell = rootEl.querySelector('.kd-boot-root');
  if (bootShell && document.body) {
    overlay = document.createElement('div');
    overlay.className = 'kd-boot-overlay';
    overlay.setAttribute('aria-hidden', 'true');
    overlay.appendChild(bootShell.cloneNode(true));
    document.body.appendChild(overlay);
  }

  createRoot(rootEl).render(
    <RootErrorBoundary>
      <DramaProvider>
        <App />
      </DramaProvider>
    </RootErrorBoundary>
  );

  if (!overlay) return;
  const liftOverlay = () => {
    if (!overlay || !overlay.isConnected) return;
    overlay.classList.add('kd-boot-done');
    const el = overlay;
    window.setTimeout(() => el.remove(), 240);
  };
  // Safety: never strand the user on the skeleton.
  window.setTimeout(liftOverlay, 7000);
  void waitForMainStylesheet().then(() => {
    // Two frames so the styled app has actually painted underneath.
    requestAnimationFrame(() => requestAnimationFrame(liftOverlay));
  });
}

mountApp();
