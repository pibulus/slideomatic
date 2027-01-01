// Placeholder value in git: scripts/stamp-sw-version.mjs overwrites this
// with the real deploy's commit hash as Netlify's build command, so the
// service worker's fetch handler is guaranteed to change on every deploy
// and returning visitors' browsers actually notice new CSS/JS.
const CACHE_VERSION = 'slideomatic-audit-tlc-v2';
const SHELL_CACHE = `${CACHE_VERSION}-shell`;
const RUNTIME_CACHE = `${CACHE_VERSION}-runtime`;

const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/deck.html',
  '/collections.html',
  '/branding/index.html',
  '/manifest.webmanifest',
  '/css/main.css',
  '/css/variables.css',
  '/css/base.css',
  '/css/layout.css',
  '/css/slides.css',
  '/css/ui.css',
  '/css/modals.css',
  '/css/z-layers.css',
  '/css/animations.css',
  '/css/edit-drawer.css',
  '/css/deck-panel.css',
  '/css/landing.css',
  '/css/collections.css',
  '/css/accordion.css',
  '/css/custom-select.css',
  '/css/passport-card.css',
  '/css/passport-modal.css',
  '/css/print.css',
  '/main.js',
  '/modules/accordion.js',
  '/modules/base64-tokens.js',
  '/modules/cheat-codes.js',
  '/modules/constants.js',
  '/modules/custom-select.js',
  '/modules/deck-panel.js',
  '/modules/deck-persistence.js',
  '/modules/dom-refs.js',
  '/modules/drawer-base.js',
  '/modules/edit-drawer.js',
  '/modules/edit-drawer-forms.js',
  '/modules/haptics.js',
  '/modules/hud.js',
  '/modules/icons.js',
  '/modules/image-ai.js',
  '/modules/image-render.js',
  '/modules/image-search-ui.js',
  '/modules/image-upload.js',
  '/modules/image-utils.js',
  '/modules/keyboard-nav.js',
  '/modules/lazy-images.js',
  '/modules/local-assets.js',
  '/modules/navigation.js',
  '/modules/onboarding.js',
  '/modules/passport-vault.js',
  '/modules/passport-modal.js',
  '/modules/pdf-export.js',
  '/modules/pwa.js',
  '/modules/radio-dock.js',
  '/modules/radio.js',
  '/modules/settings-modal.js',
  '/modules/share-modal.js',
  '/modules/share-password-modal.js',
  '/modules/slide-actions.js',
  '/modules/slide-frames.js',
  '/modules/slide-image-ui.js',
  '/modules/slide-index.js',
  '/modules/slide-rendering.js',
  '/modules/slide-templates.js',
  '/modules/speaker-notes.js',
  '/modules/state.js',
  '/modules/theme-drawer.js',
  '/modules/theme-manager.js',
  '/modules/touch-nav.js',
  '/modules/utils.js',
  '/modules/validation.js',
  '/modules/voice-modes.js',
  '/modules/z-layers.js',
  '/modules/vendor/browser-image-compression.js',
  '/modules/vendor/html2canvas.esm.js',
  '/modules/vendor/jspdf.umd.min.js',
  '/modules/vendor/passport-runtime.js',
  '/autolinks.json',
  '/decks/guide.json',
  '/favicon.svg',
  '/decks/slides.json',
  '/decks/demo-deck.json',
  '/decks/design-resources.json',
  '/theme.json',
  '/themes/vaporwave.json',
  '/themes/slack.json',
  '/themes/gameboy.json',
  '/templates/the-pitch.json',
  '/templates/the-talk.json',
  '/templates/show-and-tell.json',
  '/templates/the-weird-one.json',
  '/deck-collections.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-192-maskable.png',
  '/icons/icon-512-maskable.png',
  '/icons/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => Promise.allSettled(SHELL_ASSETS.map((asset) => cache.add(asset))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith('slideomatic-') && !key.startsWith(CACHE_VERSION))
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/version.json') return;

  // Cache shared blob images and Netlify Image CDN thumbnails for crisp offline viewing
  if (url.pathname === '/.netlify/functions/asset' || url.pathname === '/.netlify/images') {
    event.respondWith(staleWhileRevalidate(request));
    return;
  }
  if (url.pathname.startsWith('/.netlify/functions/')) return;

  if (request.mode === 'navigate') {
    const prettyFallback =
      url.pathname === '/collections' || url.pathname === '/collections/'
        ? '/collections.html'
        : url.pathname === '/deck' || url.pathname.startsWith('/s/')
          ? '/deck.html'
          : '/index.html';
    event.respondWith(networkFirst(request, prettyFallback));
    return;
  }

  if (isCodeAsset(url.pathname)) {
    event.respondWith(networkFirst(request));
    return;
  }

  if (isMediaAsset(url.pathname)) {
    event.respondWith(staleWhileRevalidate(request));
  }
});

function isCodeAsset(pathname) {
  return /\.(?:css|js|mjs|json|webmanifest)$/i.test(pathname);
}

function isMediaAsset(pathname) {
  return /\.(?:png|jpg|jpeg|webp|avif|gif|svg|ico|woff2?)$/i.test(pathname);
}

async function networkFirst(request, fallbackUrl) {
  const cache = await caches.open(RUNTIME_CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) {
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    return (await caches.match(request)) ||
      (request.mode === 'navigate' ? await caches.match(request, { ignoreSearch: true }) : null) ||
      (fallbackUrl ? await caches.match(fallbackUrl) : null) ||
      Response.error();
  }
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(RUNTIME_CACHE);
  const cached = await caches.match(request);
  const fresh = fetch(request).then((response) => {
    if (response.ok) {
      cache.put(request, response.clone());
    }
    return response;
  }).catch(() => null);

  return cached || (await fresh) || Response.error();
}
