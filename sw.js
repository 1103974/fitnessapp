// Service Worker: speichert die App-Dateien, damit sie ohne Internet startet.
// Strategie: sofort aus dem Cache laden, im Hintergrund aktualisieren.
// Neue Versionen erscheinen dadurch beim nächsten Öffnen der App.
// Alle Apps unter 1103974.github.io teilen sich den Cache-Speicher. Deshalb trägt der Name das Präfix
// der App, und es werden nur eigene Caches angefasst.
const VERSION = 'v34';
const PREFIX = 'fitnessapp-';
const CACHE = PREFIX + VERSION;
const SCOPE = self.registration.scope; // https://…/fitnessapp/
const FILES = [
  './', 'index.html', 'styles.css', 'db.js', 'workout.js', 'stats.js', 'goals.js', 'planupdate.js', 'backup.js', 'app.js', 'manifest.webmanifest',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  // cache: 'reload' umgeht den HTTP-Cache, damit wirklich die neuen Dateien gespeichert werden
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

// Bis v33 hießen die Caches nur „v33“ usw. So könnte auch der Cache einer anderen App heißen,
// deshalb nur die Einträge dieser App entfernen und den Cache erst löschen, wenn er dadurch leer ist.
async function removeLegacy(name) {
  const cache = await caches.open(name);
  const own = (await cache.keys()).filter((r) => r.url.startsWith(SCOPE));
  if (!own.length) return;
  await Promise.all(own.map((r) => cache.delete(r)));
  if (!(await cache.keys()).length) await caches.delete(name);
}

async function cleanUp() {
  const names = await caches.keys();
  await Promise.all(names.map((n) => {
    if (n.startsWith(PREFIX + 'v') && n !== CACHE) return caches.delete(n);
    if (/^v\d+$/.test(n)) return removeLegacy(n);
  }));
}

self.addEventListener('activate', (e) => {
  e.waitUntil(
    cleanUp()
      .catch(() => {}) // Aufräumen darf das Update nicht verhindern
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(SCOPE)) return;
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const hit = await cache.match(e.request, { ignoreSearch: true });
      const update = fetch(e.request)
        .then((res) => { if (res.ok) cache.put(e.request, res.clone()); return res; })
        .catch(() => hit);
      if (hit) { e.waitUntil(update); return hit; }
      return update;
    })
  );
});
