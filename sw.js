/*
  Service worker do launcher.
  Guarda apenas a "casca" do app. Catálogo, jogos e runtime P2P são
  verificados e guardados pelo próprio launcher no IndexedDB.
*/
'use strict';

const VERSAO = 'v1';
const CACHE = 'catalogo-shell-' + VERSAO;
const BASE = new URL('./', self.location.href).href;

const SHELL = [
  BASE,
  BASE + 'index.html',
  BASE + 'manifest.webmanifest',
  BASE + 'icones/icone-180.png',
  BASE + 'icones/icone-192.png',
  BASE + 'icones/icone-512.png',
  BASE + 'icones/icone-512-maskable.png'
];

const IGNORAR = [
  BASE + 'catalogo.json',
  BASE + 'catalogo.sig',
  BASE + 'jogos/',
  BASE + 'p2p/runtime.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((nomes) => Promise.all(nomes.filter((n) => n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (IGNORAR.some((prefixo) => url.href === prefixo || url.href.startsWith(prefixo))) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((resp) => {
          if (resp && resp.ok) {
            const copia = resp.clone();
            caches.open(CACHE).then((cache) => cache.put(BASE + 'index.html', copia)).catch(() => {});
          }
          return resp;
        })
        .catch(() => caches.match(BASE + 'index.html').then((r) => r || caches.match(BASE)))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cacheado) => {
      if (cacheado) return cacheado;
      return fetch(req).then((resp) => {
        if (resp && resp.ok && resp.type === 'basic') {
          const copia = resp.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copia)).catch(() => {});
        }
        return resp;
      });
    })
  );
});
