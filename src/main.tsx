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
// On a cold cache the module bundle can execute before that stylesheet
// is applied, replacing the skeleton with unstyled text. Keep the
// skeleton on screen until the stylesheet has loaded (bounded wait so
// a failed CSS request can never strand the user on the skeleton).
function waitForMainStylesheet(timeoutMs = 1500): Promise<void> {
  if (typeof document === 'undefined') return Promise.resolve();
  const link = document.querySelector<HTMLLinkElement>(
    'link[rel="stylesheet"][href*="/assets/"]'
  );
  if (!link) return Promise.resolve();
  try {
    if (link.sheet && link.sheet.cssRules.length > 0) return Promise.resolve();
  } catch {
    // Cross-origin or not-yet-loaded sheet: fall through to listeners.
  }
  return new Promise((resolve) => {
    const timer = window.setTimeout(resolve, timeoutMs);
    const done = () => {
      window.clearTimeout(timer);
      resolve();
    };
    link.addEventListener('load', done, { once: true });
    link.addEventListener('error', done, { once: true });
  });
}

void waitForMainStylesheet().then(() => {
  createRoot(document.getElementById('root')!).render(
    <RootErrorBoundary>
      <DramaProvider>
        <App />
      </DramaProvider>
    </RootErrorBoundary>
  );
});
