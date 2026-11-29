/* =========================================================
   캐스팅 보드 — service worker
   · data/auditions.json : Network-First (온라인이면 항상 최신, 실패 시 캐시)
   · 그 외 정적 파일     : Cache-First + 백그라운드 갱신
   ========================================================= */
'use strict';

var VERSION = 'casting-board-v1';
var CORE = [
  './',
  './index.html',
  './css/style.css',
  './js/app.js',
  './manifest.json',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
  './data/auditions.json'
];

var DATA_PATH = '/data/auditions.json';
var DATA_KEY = './data/auditions.json';

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(VERSION).then(function (cache) {
      return Promise.all(CORE.map(function (url) {
        return cache.add(url).catch(function () { /* 개별 실패는 무시 */ });
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k !== VERSION) return caches.delete(k);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

function isDataRequest(url) {
  return url.pathname.indexOf(DATA_PATH) !== -1;
}

/* 공고 JSON: 네트워크 우선 */
function dataNetworkFirst(event) {
  event.respondWith(
    fetch(event.request.url, { cache: 'no-store' }).then(function (res) {
      if (res && res.ok) {
        var copy = res.clone();
        caches.open(VERSION).then(function (c) { c.put(DATA_KEY, copy); });
      }
      return res;
    }).catch(function () {
      return caches.match(DATA_KEY).then(function (cached) {
        if (cached) return cached;
        return new Response(
          JSON.stringify({ version: 0, updatedAt: '', auditions: [], offline: true }),
          { headers: { 'Content-Type': 'application/json; charset=utf-8' }, status: 200 }
        );
      });
    })
  );
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;

  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;

  if (isDataRequest(url)) {
    dataNetworkFirst(e);
    return;
  }

  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req).then(function (res) {
        var copy = res.clone();
        caches.open(VERSION).then(function (c) { c.put(req, copy); });
        return res;
      }).catch(function () {
        return caches.match(req).then(function (cached) {
          return cached || caches.match('./index.html') || caches.match('./');
        });
      })
    );
    return;
  }

  e.respondWith(
    caches.match(req).then(function (cached) {
      if (cached) {
        fetch(req).then(function (res) {
          if (res && res.ok) caches.open(VERSION).then(function (c) { c.put(req, res); });
        }).catch(function () {});
        return cached;
      }
      return fetch(req).then(function (res) {
        if (res && res.ok && res.type === 'basic') {
          var copy = res.clone();
          caches.open(VERSION).then(function (c) { c.put(req, copy); });
        }
        return res;
      }).catch(function () { return caches.match('./index.html'); });
    })
  );
});
