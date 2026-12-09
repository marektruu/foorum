// Rakenduse failide muutmisel SUURENDA VERSIOONI, muidu jäävad telefoni vanad failid.
const VERSIOON = 'v4';
const PUHVER = `foorum-${VERSIOON}`;

const KOHUSTUSLIKUD = [
  './', './index.html', './style.css', './app.js', './loogika.js', './zip.js', './db.js',
  './kava.json', './manifest.webmanifest',
];
// Nende puudumine ei tohi võrguta tööd katki teha.
const VALIKULISED = ['./taust.json', './kokkuvote.md', './apple-touch-icon.png', './icon-192.png', './icon-512.png'];
// Andmefailid võetakse võimalusel võrgust, et parandused jõuaksid kohale ka ilma uue versioonita.
const ANDMED = ['kava.json', 'taust.json', 'kokkuvote.md'];

const varske = (tee) => new Request(tee, { cache: 'reload' });

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const puhver = await caches.open(PUHVER);
    await puhver.addAll(KOHUSTUSLIKUD.map(varske));
    await Promise.allSettled(VALIKULISED.map((tee) => puhver.add(varske(tee))));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const nimi of await caches.keys()) {
      if (nimi.startsWith('foorum-') && nimi !== PUHVER) await caches.delete(nimi);
    }
    await self.clients.claim();
  })());
});

async function vorkEnne(paring) {
  const puhver = await caches.open(PUHVER);
  const katkesta = new AbortController();
  const taimer = setTimeout(() => katkesta.abort(), 2500);
  try {
    const vastus = await fetch(paring.url, { cache: 'no-cache', signal: katkesta.signal });
    if (vastus.ok) {
      await puhver.put(paring, vastus.clone());
      return vastus;
    }
    return (await puhver.match(paring)) ?? vastus;
  } catch {
    return (await puhver.match(paring)) ?? Response.error();
  } finally {
    clearTimeout(taimer);
  }
}

async function puhverEnne(paring) {
  const puhver = await caches.open(PUHVER);
  const leitud = paring.mode === 'navigate'
    ? await puhver.match('./index.html')
    : await puhver.match(paring, { ignoreSearch: true });
  return leitud ?? fetch(paring);
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(ANDMED.some((n) => url.pathname.endsWith(`/${n}`)) ? vorkEnne(e.request) : puhverEnne(e.request));
});
