// L0 Static Shell Service Worker for Image Studio PWA.
// SECURITY REDLINE: Caches ONLY L0 public static shell assets.
// NEVER intercepts or caches /api/*, /s/*, or any user/project media payloads.

const CACHE_NAME = 'image-studio-shell-v9'
const SHELL_ASSETS = ['/', '/index.html', '/manifest.webmanifest', '/favicon.svg', '/apple-touch-icon.png']

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).catch(() => {}),
  )
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))),
    ),
  )
  self.clients.claim()
})

self.addEventListener('message', (event) => {
  const msg = event.data
  if (!msg || typeof msg !== 'object') return
  if (msg.type === 'PURGE_AND_ACTIVATE') {
    event.waitUntil(
      caches.keys()
        .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
        .then(() => self.skipWaiting())
        .then(() => {
          event.ports?.[0]?.postMessage({ ok: true })
        })
        .catch(() => {
          event.ports?.[0]?.postMessage({ ok: false })
        }),
    )
  }
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  // Strictly bypass API routes, public share snapshots, and service worker itself.
  if (url.pathname === '/ops' || url.pathname.startsWith('/ops/') || url.pathname.startsWith('/api/') || url.pathname === '/api' || url.pathname.startsWith('/s/') || url.pathname === '/sw.js') {
    return
  }

  // Fingerprinted Vite bundles: cache-first
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached
        return fetch(request).then((response) => {
          if (response.ok) {
            const copy = response.clone()
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {})
          }
          return response
        })
      }),
    )
    return
  }

  // HTML / shell navigation: network-first with offline shell fallback
  if (request.mode === 'navigate' || url.pathname === '/' || url.pathname === '/index.html') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone()
            caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', copy)).catch(() => {})
          }
          return response
        })
        .catch(() => caches.match('/index.html')),
    )
  }
})
