import { ajaOsad, seisKellaJargi, algValik, koostaEksport, leiaTaust, exifAeg } from './loogika.js';
import { looZip } from './zip.js';
import * as db from './db.js';

const PIKIM_KYLG = 2560;
const $ = (id) => document.getElementById(id);

let andmed = null;
let taust = null;
let seis = null;
let kinnitatud = null; // {id, kuupaev}: viimati kinnitatud punkt, kehtib samal päeval
let pakutud = null; // kella järgi pakutav punkt, mida pole veel kinnitatud
let naidatud = null; // ees oleva kavapunkti id
let mustand = null; // redaktoris olev märge
let taimer = null;
let jarjekord = Promise.resolve();
let fotoSiht = null;
let eksport = null; // valmis ZIP-fail
let viimaneEksport = null;
const markmed = new Map();
const fotod = new Map();
const pisipildid = new Map(); // foto id -> object URL

// ---------- abid ----------

function el(silt, omadused = {}, ...lapsed) {
  const e = document.createElement(silt);
  for (const [voti, v] of Object.entries(omadused)) {
    if (voti === 'class') e.className = v;
    else if (voti === 'text') e.textContent = v;
    else if (voti.startsWith('on')) e.addEventListener(voti.slice(2), v);
    else e.setAttribute(voti, v);
  }
  e.append(...lapsed.filter(Boolean));
  return e;
}

const uusId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const kell = (iso) => ajaOsad(new Date(iso), andmed.ajavoond).kell;
const paevJaKell = (iso) => {
  const o = ajaOsad(new Date(iso), andmed.ajavoond);
  const [, kuu, paev] = o.kuupaev.split('-');
  return `${paev}.${kuu} ${o.kell}`;
};
const punkt = (id) => andmed.kava.find((p) => p.id === id);

let teateTaimer;
function teade(tekst) {
  $('teade').textContent = tekst;
  $('teade').hidden = false;
  clearTimeout(teateTaimer);
  teateTaimer = setTimeout(() => { $('teade').hidden = true; }, 3500);
}

function viga(tekst, pohjus) {
  console.error(tekst, pohjus);
  $('viga').textContent = `${tekst}${pohjus?.message ? ` (${pohjus.message})` : ''} Puuduta, et sulgeda.`;
  $('viga').hidden = false;
}

/** Kirjutamised tehakse järjest, et hilisem seis ei jääks varasema alla. */
function kirjuta(tegevus) {
  const tulemus = jarjekord.then(tegevus);
  jarjekord = tulemus.catch((e) => viga('SALVESTAMINE EBAÕNNESTUS! Kontrolli telefoni vaba ruumi.', e));
  return tulemus;
}

function andmedMuutusid() {
  eksport = null;
  $('jaga').hidden = true;
  $('laadi').hidden = true;
  renderKava();
  renderEksport();
}

// ---------- aeg ja valik ----------

function vaata() {
  const nyyd = new Date();
  seis = seisKellaJargi(andmed, nyyd);
  $('kell').textContent = ajaOsad(nyyd, andmed.ajavoond).kell;
  if (!naidatud) kinnita(algValik(andmed, seis, kinnitatud));

  // Kell ainult pakub; ettekannet vahetab kasutaja.
  const pakkumine = seis.autoId === naidatud ? null : seis.autoId;
  $('ootel').hidden = !pakkumine;
  if (pakkumine) {
    const p = punkt(pakkumine);
    const silt = seis.praegune?.id === pakkumine ? 'Kava järgi käib nüüd' : 'Kava järgi järgmine';
    $('ootel-tekst').textContent = `${silt}: ${p.algus} ${p.pealkiri}`;
    if (pakkumine !== pakutud) teade(`${silt}: ${p.pealkiri}`);
  }
  pakutud = pakkumine;
  renderOlek();
  renderKava();
}

/** Näitab punkti ja jätab selle meelde, et ka uuesti avamisel see ei vahetuks. */
function kinnita(id) {
  naita(id);
  kinnitatud = { id, kuupaev: seis.kuupaev };
  kirjuta(() => db.paneSeade('kinnitatud', kinnitatud)).catch(() => {});
}

function vali(id) {
  if (id !== naidatud) kinnita(id);
  vaata();
}

function renderOlek() {
  const kaib = seis.praegune?.id === naidatud;
  let silt;
  if (kaib) silt = '● KÄIB PRAEGU';
  else if (seis.faas === 'enne') silt = 'Konverents pole veel alanud';
  else if (seis.faas === 'parast') silt = 'Konverents on lõppenud';
  else if (punkt(naidatud).lopp <= ajaOsad(new Date(), andmed.ajavoond).kell) silt = 'Kava järgi juba lõppenud';
  else silt = 'Kava järgi pole veel alanud';

  $('olek-silt').textContent = silt;
  $('olek').className = `olek${kaib ? ' kaib' : ''}`;
  $('jargmine').textContent = seis.jargmine
    ? `Järgmine:${seis.kuupaev === andmed.kuupaev ? '' : ` ${andmed.kuupaev.split('-').reverse().join('.')}`} ${seis.jargmine.algus} ${seis.jargmine.pealkiri}`
    : '';
}

// ---------- vaated ----------

function ava(vaade) {
  for (const v of document.querySelectorAll('.vaade')) v.hidden = v.id !== `vaade-${vaade}`;
  for (const n of document.querySelectorAll('nav button')) {
    n.setAttribute('aria-current', String(n.dataset.vaade === vaade));
  }
  $('tegevused').hidden = vaade !== 'ettekanne';
  if (vaade === 'eksport') renderEksport();
  if (vaade === 'kokkuvote') laeKokkuvote();
  window.scrollTo(0, 0);
}

function renderKava() {
  const loendur = (kogu, id) => [...kogu.values()].filter((k) => k.ettekanneId === id).length;
  $('kava').replaceChildren(...andmed.kava.map((p) => {
    const praegu = seis?.praegune?.id === p.id;
    const jargmine = seis?.jargmine?.id === p.id;
    const m = loendur(markmed, p.id);
    const f = loendur(fotod, p.id);
    const klassid = ['punkt', p.liik, praegu && 'kaib', jargmine && 'jargmine', naidatud === p.id && 'valitud'];
    return el('li', {}, el('button', {
      type: 'button',
      class: klassid.filter(Boolean).join(' '),
      onclick: () => { vali(p.id); ava('ettekanne'); },
    },
    el('span', { class: 'aeg', text: `${p.algus}–${p.lopp}` }),
    praegu && el('span', { class: 'margis', text: 'PRAEGU' }),
    jargmine && el('span', { class: 'margis hall', text: 'JÄRGMINE' }),
    el('span', { class: 'pealkiri', text: p.pealkiri }),
    p.esinejad.length && el('span', { class: 'kes', text: p.esinejad.map((e) => `${e.nimi}, ${e.asutus}`).join(' · ') }),
    (m || f) && el('span', { class: 'arvud', text: [m && `✏️ ${m}`, f && `📷 ${f}`].filter(Boolean).join('  ') }),
    ));
  }));
}

function naita(id) {
  lopetaMarge();
  naidatud = id;
  const p = punkt(id);
  $('aeg').textContent = `${p.algus}–${p.lopp}`;
  $('pealkiri').textContent = p.pealkiri;
  $('esinejad').replaceChildren(...p.esinejad.map((e) =>
    el('li', {}, el('strong', { text: e.nimi }), `, ${e.asutus}`)));

  const taustakirjed = leiaTaust(p, taust);
  const osalised = p.osalised ?? [];
  $('osalised-plokk').hidden = !osalised.length;
  $('osalised-plokk').open = false;
  $('osalised').replaceChildren(...osalised.flatMap((o) => [el('dt', { text: o.roll }), el('dd', { text: o.kes })]));
  $('taust-plokk').hidden = !taustakirjed.length;
  $('taust-plokk').open = false;
  $('taust').replaceChildren(...taustakirjed.map((t) => el('div', { class: 'taustakirje' },
    el('h3', { text: t.nimi }),
    el('p', { text: t.kirjeldus }),
    ...t.allikad.map((a, i) => el('a', {
      href: a, target: '_blank', rel: 'noopener noreferrer', text: `Allikas ${i + 1}: ${a}`,
    })),
  )));
  renderKirjed();
}

function renderKirjed() {
  const minu = (kogu, vali_) => [...kogu.values()]
    .filter((k) => k.ettekanneId === naidatud)
    .sort((a, b) => a[vali_].localeCompare(b[vali_]));

  const m = minu(markmed, 'loodud').filter((k) => k.id !== mustand?.id);
  $('markmed').replaceChildren(...m.map((k) => el('li', { class: 'marge' },
    el('time', { text: paevJaKell(k.loodud) }),
    el('p', { text: k.tekst }),
    el('div', { class: 'nupurida' },
      el('button', { type: 'button', text: 'Muuda', onclick: () => muudaMarget(k.id) }),
      el('button', { type: 'button', text: 'Tõsta', onclick: () => tostaMarge(k.id) }),
      el('button', { type: 'button', class: 'oht', text: 'Kustuta', onclick: () => kustutaMarge(k.id) }),
    ),
  )));

  const f = minu(fotod, 'tehtud');
  $('fotod').replaceChildren(...f.map((k) => {
    if (!pisipildid.has(k.id)) {
      pisipildid.set(k.id, URL.createObjectURL(new Blob([k.pisi], { type: k.tyyp })));
    }
    return el('button', { type: 'button', class: 'pisipilt', onclick: () => avaFoto(k.id) },
      el('img', { src: pisipildid.get(k.id), alt: `Foto ${paevJaKell(k.tehtud)}` }),
      el('span', { text: paevJaKell(k.tehtud) }));
  }));
  $('fotosid-pole').hidden = f.length > 0;
}

// ---------- märkmed ----------

function salvestaMarge() {
  clearTimeout(taimer);
  if (!mustand) return;
  const tekst = $('redaktor').value;
  if (!tekst.trim() || tekst === markmed.get(mustand.id)?.tekst) return;
  const kirje = { ...mustand, tekst, muudetud: new Date().toISOString() };
  markmed.set(kirje.id, kirje);
  $('salvestatud').textContent = 'Salvestan…';
  kirjuta(() => db.pane('markmed', kirje)).then(
    () => { $('salvestatud').textContent = `Salvestatud ${kell(kirje.muudetud)}`; },
    () => { $('salvestatud').textContent = 'SALVESTAMATA! Kopeeri tekst mujale.'; },
  );
  andmedMuutusid();
}

/** Salvestab redaktori sisu ja tühjendab selle. */
function lopetaMarge() {
  salvestaMarge();
  if (mustand && !$('redaktor').value.trim() && markmed.has(mustand.id)) {
    if (mustand.uus) eemaldaMarge(mustand.id);
    else teade('Tühja teksti ei salvestata. Kustutamiseks vajuta "Kustuta".');
  }
  mustand = null;
  $('redaktor').value = '';
  $('salvestatud').textContent = '';
  $('redaktori-silt').textContent = 'Uus märge';
  $('valmis').hidden = true;
}

function trykkimine() {
  mustand ??= { id: uusId(), ettekanneId: naidatud, loodud: new Date().toISOString(), uus: true };
  $('valmis').hidden = false;
  clearTimeout(taimer);
  taimer = setTimeout(salvestaMarge, 400);
}

function muudaMarget(id) {
  lopetaMarge();
  const k = markmed.get(id);
  mustand = { id: k.id, ettekanneId: k.ettekanneId, loodud: k.loodud, uus: false };
  $('redaktor').value = k.tekst;
  $('redaktori-silt').textContent = `Muudad märget (${paevJaKell(k.loodud)})`;
  $('valmis').hidden = false;
  renderKirjed();
  $('redaktor').focus();
}

function eemaldaMarge(id) {
  markmed.delete(id);
  kirjuta(() => db.kustuta('markmed', id)).catch(() => {});
  andmedMuutusid();
}

function kustutaMarge(id) {
  if (!confirm('Kas kustutada see märge?')) return;
  eemaldaMarge(id);
  renderKirjed();
}

function tostaMarge(id) {
  valiSiht(markmed.get(id).ettekanneId, (siht) => {
    const kirje = { ...markmed.get(id), ettekanneId: siht, muudetud: new Date().toISOString() };
    markmed.set(id, kirje);
    kirjuta(() => db.pane('markmed', kirje)).catch(() => {});
    andmedMuutusid();
    renderKirjed();
    teade(`Tõstetud: ${punkt(siht).pealkiri}`);
  });
}

function valiSiht(praeguneId, jatka) {
  $('sihid').replaceChildren(...andmed.kava
    .filter((p) => p.id !== praeguneId)
    .map((p) => el('button', {
      type: 'button',
      text: `${p.algus} ${p.pealkiri}`,
      onclick: () => { $('tostmine').close(); jatka(p.id); },
    })));
  $('tostmine').showModal();
}

// ---------- fotod ----------

function pildiElement(fail) {
  return new Promise((valmis, nurjus) => {
    const url = URL.createObjectURL(fail);
    const pilt = new Image();
    pilt.onload = () => { URL.revokeObjectURL(url); valmis(pilt); };
    pilt.onerror = () => { URL.revokeObjectURL(url); nurjus(new Error('Pilti ei saa avada')); };
    pilt.src = url;
  });
}

async function vahenda(pilt, pikim, kvaliteet) {
  const tegur = Math.min(1, pikim / Math.max(pilt.naturalWidth, pilt.naturalHeight));
  const louend = document.createElement('canvas');
  louend.width = Math.max(1, Math.round(pilt.naturalWidth * tegur));
  louend.height = Math.max(1, Math.round(pilt.naturalHeight * tegur));
  const ctx = louend.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, louend.width, louend.height);
  ctx.drawImage(pilt, 0, 0, louend.width, louend.height);
  const blob = await new Promise((v) => louend.toBlob(v, 'image/jpeg', kvaliteet));
  louend.width = louend.height = 0; // vabastab iOS-is lõuendi mälu
  if (!blob) throw new Error('JPEG-i loomine ebaõnnestus');
  return blob.arrayBuffer();
}

async function lisaFoto(fail, ettekanneId) {
  const originaal = await fail.arrayBuffer();
  const tehtud = exifAeg(originaal) ?? new Date(fail.lastModified || Date.now());
  let tais = originaal;
  let pisi = originaal;
  let tyyp = fail.type || 'image/jpeg';
  try {
    const pilt = await pildiElement(fail);
    tais = await vahenda(pilt, PIKIM_KYLG, 0.85);
    pisi = await vahenda(pilt, 360, 0.7);
    tyyp = 'image/jpeg';
  } catch (e) {
    viga('Fotot ei õnnestunud vähendada, salvestan originaali.', e);
  }
  const laiend = tyyp === 'image/jpeg' ? 'jpg' : (tyyp.split('/')[1] || 'bin').replace(/[^a-z0-9]/gi, '');
  const kirje = {
    id: uusId(), ettekanneId, tyyp, laiend, pisi,
    tehtud: tehtud.toISOString(), lisatud: new Date().toISOString(),
  };
  await kirjuta(() => db.paneFoto(kirje, tais));
  fotod.set(kirje.id, kirje);
}

async function fotodValitud(sisend) {
  const failid = [...sisend.files];
  sisend.value = '';
  // Siht jäeti meelde nupule vajutades: kaamera ajal võib kell järgmisele punktile liikuda.
  const siht = fotoSiht ?? naidatud;
  let lisatud = 0;
  for (const [i, fail] of failid.entries()) {
    teade(`Salvestan fotot ${i + 1}/${failid.length}…`);
    try {
      await lisaFoto(fail, siht);
      lisatud++;
    } catch (e) {
      viga('FOTOT EI SALVESTATUD!', e);
    }
  }
  if (lisatud) {
    teade(`${lisatud} foto(t) salvestatud: ${punkt(siht).pealkiri}`);
    andmedMuutusid();
    renderKirjed();
  }
}

let vaadatavUrl = null;
async function avaFoto(id) {
  const k = fotod.get(id);
  try {
    const pilt = await db.loe('pildid', id);
    vaadatavUrl = URL.createObjectURL(new Blob([pilt.puhver], { type: k.tyyp }));
  } catch (e) {
    viga('Fotot ei saa avada.', e);
    return;
  }
  $('suur-pilt').src = vaadatavUrl;
  $('foto-aeg').textContent = paevJaKell(k.tehtud);
  $('foto-tosta').onclick = () => {
    $('foto').close();
    valiSiht(k.ettekanneId, async (siht) => {
      try {
        const uus = { ...k, ettekanneId: siht, muudetud: new Date().toISOString() };
        await kirjuta(() => db.pane('fotod', uus));
        fotod.set(id, uus);
        andmedMuutusid();
        renderKirjed();
        teade(`Tõstetud: ${punkt(siht).pealkiri}`);
      } catch (e) {
        viga('Fotot ei õnnestunud tõsta.', e);
      }
    });
  };
  $('foto-kustuta').onclick = async () => {
    if (!confirm('Kas kustutada see foto? Seda ei saa tagasi võtta.')) return;
    $('foto').close();
    try {
      await kirjuta(() => db.kustutaFoto(id));
      fotod.delete(id);
      URL.revokeObjectURL(pisipildid.get(id));
      pisipildid.delete(id);
      andmedMuutusid();
      renderKirjed();
    } catch (e) {
      viga('Fotot ei õnnestunud kustutada.', e);
    }
  };
  $('foto').showModal();
}

// ---------- eksport ----------

async function koostaZip() {
  $('koosta').disabled = true;
  $('eksport-olek').textContent = 'Koostan ZIP-faili…';
  try {
    salvestaMarge();
    await jarjekord;
    const nyyd = new Date();
    const sisu = koostaEksport(andmed, [...markmed.values()], [...fotod.values()], nyyd);
    const kodeerija = new TextEncoder();
    const failid = [
      { nimi: 'markmed.md', andmed: kodeerija.encode(sisu.md), aeg: nyyd },
      { nimi: 'markmed.json', andmed: kodeerija.encode(JSON.stringify(sisu.json, null, 2)), aeg: nyyd },
    ];
    for (const f of sisu.failid) {
      const pilt = await db.loe('pildid', f.id);
      if (!pilt) throw new Error(`Foto puudub andmebaasist: ${f.tee}`);
      failid.push({ nimi: f.tee, andmed: new Uint8Array(pilt.puhver), aeg: new Date(f.tehtud) });
    }
    const o = ajaOsad(nyyd, andmed.ajavoond);
    eksport = new File(looZip(failid), `foorum-${o.kuupaev}_${o.kell.replace(':', '')}.zip`, { type: 'application/zip' });
    const saabJagada = Boolean(navigator.canShare?.({ files: [eksport] }));
    $('jaga').hidden = !saabJagada;
    $('laadi').hidden = false;
    $('eksport-olek').textContent =
      `Valmis: ${eksport.name} (${(eksport.size / 1048576).toFixed(1)} MB). ${saabJagada ? 'Vajuta "Jaga".' : 'Vajuta "Laadi alla".'}`;
  } catch (e) {
    $('eksport-olek').textContent = '';
    viga('Eksport ebaõnnestus.', e);
  }
  $('koosta').disabled = false;
}

function marguEksport() {
  viimaneEksport = new Date().toISOString();
  kirjuta(() => db.paneSeade('viimaneEksport', viimaneEksport)).catch(() => {});
  renderEksport();
}

// share() peab käivituma otse puudutusest, seetõttu on koostamine eraldi samm.
async function jaga() {
  try {
    await navigator.share({ files: [eksport] });
    marguEksport();
  } catch (e) {
    if (e.name !== 'AbortError') viga('Jagamine ebaõnnestus, proovi "Laadi alla".', e);
  }
}

function laadiAlla() {
  const url = URL.createObjectURL(eksport);
  const link = el('a', { href: url, download: eksport.name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  marguEksport();
}

function renderEksport() {
  $('kokku').textContent = `Märkmeid: ${markmed.size}, fotosid: ${fotod.size}`;
  let tekst = 'Veel ei ole eksporditud.';
  if (viimaneEksport) {
    const uusi = [...markmed.values()].filter((k) => k.muudetud > viimaneEksport).length
      + [...fotod.values()].filter((k) => (k.muudetud ?? k.lisatud) > viimaneEksport).length;
    tekst = `Viimati eksporditud: ${paevJaKell(viimaneEksport)}.`
      + (uusi ? ` Pärast seda lisatud või muudetud: ${uusi}.` : '');
  }
  $('viimati').textContent = tekst;
}

// ---------- kokkuvõte ----------

/** Lihtne Markdown: pealkirjad (#, ##) ja loendid (-); kõik tekst läheb textContent'i. */
function renderMd(tekst) {
  const sisu = [];
  let loend = null;
  for (const rida of tekst.split(/\r?\n/)) {
    const m = /^(#{1,3})\s+(.*)$/.exec(rida);
    const l = /^(\s*)-\s+(.*)$/.exec(rida);
    if (l) {
      if (!loend) { loend = el('ul'); sisu.push(loend); }
      loend.append(el('li', { text: l[2], class: l[1] ? 'sisu' : '' }));
      continue;
    }
    loend = null;
    if (m) sisu.push(el(m[1].length === 1 ? 'h2' : 'h3', { text: m[2] }));
    else if (rida.trim()) sisu.push(el('p', { text: rida.replace(/^_|_$/g, '') }));
  }
  return sisu;
}

let kokkuvoteLaetud = false;
async function laeKokkuvote() {
  if (kokkuvoteLaetud) return;
  try {
    const vastus = await fetch('./kokkuvote.md');
    if (!vastus.ok) throw new Error(String(vastus.status));
    $('kokkuvote').replaceChildren(...renderMd(await vastus.text()));
    kokkuvoteLaetud = true;
  } catch {
    $('kokkuvote').replaceChildren(el('p', { class: 'vaike', text: 'Kokkuvõtet ei õnnestunud laadida. Proovi võrguühendusega uuesti.' }));
  }
}

// ---------- käivitus ----------

async function loeJson(tee) {
  const vastus = await fetch(tee);
  if (!vastus.ok) throw new Error(`${tee}: ${vastus.status}`);
  return vastus.json();
}

async function laeSalvestatud() {
  const [m, f, valik, viimati] = await Promise.all([
    db.koik('markmed'), db.koik('fotod'), db.loe('seaded', 'kinnitatud'), db.loe('seaded', 'viimaneEksport'),
  ]);
  for (const k of m) markmed.set(k.id, k);
  for (const k of f) fotod.set(k.id, k);
  kinnitatud = valik ?? null;
  viimaneEksport = viimati ?? null;
}

async function pysivus() {
  let tekst = 'Brauser ei võimalda püsivat salvestust küsida. Ekspordi märkmed samal päeval.';
  try {
    if (navigator.storage?.persist) {
      tekst = (await navigator.storage.persist())
        ? 'Püsiv salvestus: lubatud.'
        : 'Püsivat salvestust ei lubatud. Ekspordi märkmed samal päeval.';
    }
  } catch { /* jääb vaiketekst */ }
  $('pysivus').textContent = tekst;
}

function serviceWorker() {
  if (!('serviceWorker' in navigator)) {
    $('vorguta').textContent = 'Võrguta töö pole saadaval (vajalik on HTTPS).';
    return;
  }
  const oliJuba = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (oliJuba) $('uuendus').hidden = false;
  });
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((reg) => {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) reg.update().catch(() => {});
    });
    return navigator.serviceWorker.ready;
  }).then(
    () => { $('vorguta').textContent = '✓ Võrguta kasutamiseks valmis.'; },
    (e) => { $('vorguta').textContent = `Võrguta töö ei käivitunud: ${e.message}`; },
  );
}

function seoSundmused() {
  for (const n of document.querySelectorAll('nav button')) n.onclick = () => ava(n.dataset.vaade);
  $('viga').onclick = () => { $('viga').hidden = true; };
  $('uuendus').onclick = () => { lopetaMarge(); jarjekord.then(() => location.reload()); };
  $('liigu').onclick = () => { $('redaktor').blur(); vali(seis.autoId); };

  $('redaktor').addEventListener('input', trykkimine);
  $('redaktor').addEventListener('focus', () => document.body.classList.add('kirjutab'));
  $('redaktor').addEventListener('blur', () => {
    salvestaMarge();
    // Viivitus, et puudutatud nupp saaks enne vaate vahetust oma töö teha.
    setTimeout(() => {
      if (document.activeElement === $('redaktor')) return;
      document.body.classList.remove('kirjutab');
      vaata();
    }, 400);
  });
  $('valmis').onclick = () => { lopetaMarge(); $('redaktor').blur(); renderKirjed(); };

  const valiFoto = (sisend) => () => { fotoSiht = naidatud; $(sisend).click(); };
  $('pildista').onclick = valiFoto('kaamera');
  $('galeriist').onclick = valiFoto('galerii');
  for (const id of ['kaamera', 'galerii']) $(id).onchange = (e) => fotodValitud(e.target);
  $('kirjuta').onclick = () => $('redaktor').focus();

  $('tostmine-sulge').onclick = () => $('tostmine').close();
  $('foto-sulge').onclick = () => $('foto').close();
  $('foto').addEventListener('close', () => {
    $('suur-pilt').removeAttribute('src');
    URL.revokeObjectURL(vaadatavUrl);
  });

  $('koosta').onclick = koostaZip;
  $('jaga').onclick = jaga;
  $('laadi').onclick = laadiAlla;

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) salvestaMarge();
    else vaata();
  });
  window.addEventListener('pagehide', salvestaMarge);
  setInterval(vaata, 10000);
}

async function start() {
  serviceWorker();
  try {
    andmed = await loeJson('./kava.json');
  } catch (e) {
    viga('Ajakava ei õnnestunud laadida. Ava leht võrguühendusega uuesti.', e);
    return;
  }
  taust = await loeJson('./taust.json').catch(() => null);
  try {
    await laeSalvestatud();
  } catch (e) {
    viga('Salvestusruum ei avane (privaatne sirvimine?). Märkmed EI salvestu!', e);
  }

  $('nimi').textContent = andmed.nimi;
  $('koht').textContent = `${andmed.kuupaev.split('-').reverse().join('.')} · ${andmed.koht}`;
  const avaekraanil = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  $('avaekraan-hoiatus').hidden = Boolean(avaekraanil);
  $('avaekraan-hoiatus').onclick = () => ava('juhis');

  seoSundmused();
  ava('ettekanne');
  vaata();
  renderEksport();
  pysivus();
}

start();
