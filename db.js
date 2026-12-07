// IndexedDB: markmed, fotod (andmed + pisipilt), pildid (täissuuruses), seaded.
// Binaarandmed hoitakse ArrayBufferina (iOS-is töökindlam kui Blob).

let uhendus = null;

function ava() {
  uhendus ??= new Promise((valmis, viga) => {
    const p = indexedDB.open('foorum', 1);
    p.onupgradeneeded = () => {
      for (const nimi of ['markmed', 'fotod', 'pildid']) p.result.createObjectStore(nimi, { keyPath: 'id' });
      p.result.createObjectStore('seaded');
    };
    p.onsuccess = () => {
      p.result.onclose = () => { uhendus = null; };
      p.result.onversionchange = () => { p.result.close(); uhendus = null; };
      valmis(p.result);
    };
    p.onerror = () => viga(p.error);
  }).catch((e) => {
    uhendus = null;
    throw e;
  });
  return uhendus;
}

async function tehing(hoidlad, viis, tegevus, korda = true) {
  try {
    const db = await ava();
    return await new Promise((valmis, viga) => {
      const t = db.transaction(hoidlad, viis);
      const paring = tegevus(t);
      t.oncomplete = () => valmis(paring?.result);
      t.onabort = t.onerror = () => viga(t.error ?? new Error('Andmebaasi tehing katkes'));
    });
  } catch (e) {
    // iOS võib taustale minnes ühenduse sulgeda: proovime korra uuesti.
    if (!korda || e?.name === 'QuotaExceededError') throw e;
    uhendus = null;
    return tehing(hoidlad, viis, tegevus, false);
  }
}

export const koik = (hoidla) => tehing([hoidla], 'readonly', (t) => t.objectStore(hoidla).getAll());
export const loe = (hoidla, voti) => tehing([hoidla], 'readonly', (t) => t.objectStore(hoidla).get(voti));
export const pane = (hoidla, kirje) => tehing([hoidla], 'readwrite', (t) => t.objectStore(hoidla).put(kirje));
export const kustuta = (hoidla, id) => tehing([hoidla], 'readwrite', (t) => t.objectStore(hoidla).delete(id));
export const paneSeade = (voti, vaartus) =>
  tehing(['seaded'], 'readwrite', (t) => t.objectStore('seaded').put(vaartus, voti));

export const paneFoto = (kirje, pilt) =>
  tehing(['fotod', 'pildid'], 'readwrite', (t) => {
    t.objectStore('fotod').put(kirje);
    t.objectStore('pildid').put({ id: kirje.id, puhver: pilt });
  });

export const kustutaFoto = (id) =>
  tehing(['fotod', 'pildid'], 'readwrite', (t) => {
    t.objectStore('fotod').delete(id);
    t.objectStore('pildid').delete(id);
  });
