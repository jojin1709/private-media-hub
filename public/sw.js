const CACHE_NAME = 'jojin-stream-v2';
const ASSETS = [
    '/manifest.json',
    '/icon.png'
];

self.addEventListener('install', (event) => {
    self.skipWaiting(); // Force the new service worker to activate immediately
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) => {
            return cache.addAll(ASSETS);
        })
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((cacheNames) => {
            return Promise.all(
                cacheNames.map((cacheName) => {
                    if (cacheName !== CACHE_NAME) {
                        return caches.delete(cacheName); // Clear the old broken v1 cache
                    }
                })
            );
        }).then(() => self.clients.claim()) // Take over the pages immediately
    );
});

self.addEventListener('fetch', (event) => {
    // Let movie streams, api, and auth routes strictly bypass service worker caching
    if (event.request.url.includes('/storage/') || event.request.url.includes('/api/') || event.request.method !== 'GET') {
        return;
    }
    
    // Network First strategy for all HTML and navigation
    event.respondWith(
        fetch(event.request).then((networkResponse) => {
            return caches.open(CACHE_NAME).then((cache) => {
                if (event.request.url.startsWith('http')) {
                    cache.put(event.request, networkResponse.clone());
                }
                return networkResponse;
            });
        }).catch(() => {
            // If offline, try to return from cache
            return caches.match(event.request);
        })
    );
});
