// Puhas loogika (ilma DOM-ita), et seda saaks node --test abil kontrollida.

export function minutiteks(kell) {
  const [h, m] = kell.split(':').map(Number);
  return h * 60 + m;
}

/** Hetk antud ajavööndis (vaikimisi Tallinn), sõltumata telefoni ajavööndist. */
export function ajaOsad(hetk, ajavoond = 'Europe/Tallinn') {
  const osad = {};
  const vorming = new Intl.DateTimeFormat('en-GB', {
    timeZone: ajavoond, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  for (const o of vorming.formatToParts(hetk)) osad[o.type] = o.value;
  return {
    kuupaev: `${osad.year}-${osad.month}-${osad.day}`,
    kell: `${osad.hour}:${osad.minute}`,
    sekunditega: `${osad.hour}:${osad.minute}:${osad.second}`,
    minutid: Number(osad.hour) * 60 + Number(osad.minute),
  };
}

/**
 * Käimasolev ja järgmine kavapunkt kella järgi.
 * autoId on punkt, mida näidata automaatrežiimis: käimasolev, vaheajal järgmine,
 * enne konverentsi esimene ja pärast viimane.
 */
export function seisKellaJargi(andmed, hetk) {
  const kava = andmed.kava;
  const { kuupaev, minutid } = ajaOsad(hetk, andmed.ajavoond);
  const esimene = kava[0];
  const viimane = kava[kava.length - 1];
  let faas = 'ajal';
  let praegune = null;
  let jargmine = null;

  if (kuupaev < andmed.kuupaev || (kuupaev === andmed.kuupaev && minutid < minutiteks(esimene.algus))) {
    faas = 'enne';
    jargmine = esimene;
  } else if (kuupaev > andmed.kuupaev || minutid >= minutiteks(viimane.lopp)) {
    faas = 'parast';
  } else {
    praegune = kava.find((p) => minutiteks(p.algus) <= minutid && minutid < minutiteks(p.lopp)) ?? null;
    jargmine = kava.find((p) => minutiteks(p.algus) > minutid) ?? null;
  }

  const autoId = (praegune ?? jargmine ?? viimane).id;
  return { faas, praegune, jargmine, autoId, kuupaev };
}

/**
 * Punkt, mis avatakse rakenduse käivitamisel: täna kinnitatud, selle puudumisel kella järgi.
 * Edasi vahetub ettekanne ainult kasutaja kinnitusel.
 */
export function algValik(andmed, seis, kinnitatud) {
  if (kinnitatud?.kuupaev === seis.kuupaev && andmed.kava.some((p) => p.id === kinnitatud.id)) {
    return kinnitatud.id;
  }
  return seis.autoId;
}

/** Failinimeks sobiv tekst; täpitähed jäävad alles. */
export function ohutuNimi(tekst, pikkus = 50) {
  const puhas = String(tekst)
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(puhas).slice(0, pikkus).join('').replace(/[. ]+$/, '') || 'nimeta';
}

export function kaustaNimi(punkt) {
  return `${punkt.id} ${punkt.algus.replace(':', '-')} ${ohutuNimi(punkt.pealkiri)}`;
}

const ajaJargi = (vali) => (a, b) => String(a[vali]).localeCompare(String(b[vali]));

function lokaalne(iso, ajavoond) {
  const o = ajaOsad(new Date(iso), ajavoond);
  return `${o.kuupaev} ${o.sekunditega}`;
}

/**
 * Koostab markmed.md ja markmed.json sisu ning fotode asukohad ZIP-is.
 * fotod: [{id, ettekanneId, tehtud, laiend}]
 */
export function koostaEksport(andmed, markmed, fotod, hetk) {
  const tz = andmed.ajavoond;
  const teada = new Set(andmed.kava.map((p) => p.id));
  const punktid = [...andmed.kava];
  if ([...markmed, ...fotod].some((k) => !teada.has(k.ettekanneId))) {
    punktid.push({ id: 'muu', algus: '00:00', lopp: '00:00', liik: 'muu', pealkiri: 'Muu', esinejad: [] });
  }
  const kuulub = (kirje, punkt) =>
    punkt.id === 'muu' ? !teada.has(kirje.ettekanneId) : kirje.ettekanneId === punkt.id;

  const md = [
    `# ${andmed.nimi}`,
    '',
    `Kuupäev: ${andmed.kuupaev}  `,
    `Koht: ${andmed.koht}  `,
    `Eksporditud: ${lokaalne(hetk, tz)} (${tz})`,
    '',
  ];
  const ettekanded = [];
  const failid = [];

  for (const punkt of punktid) {
    const m = markmed.filter((k) => kuulub(k, punkt) && k.tekst.trim()).sort(ajaJargi('loodud'));
    const f = fotod.filter((k) => kuulub(k, punkt)).sort(ajaJargi('tehtud'));
    if (punkt.liik !== 'ettekanne' && !m.length && !f.length) continue;

    const kaust = `fotod/${kaustaNimi(punkt)}`;
    const jsonFotod = f.map((foto, i) => {
      const nimi = `${lokaalne(foto.tehtud, tz).replace(/:/g, '-').replace(' ', '_')}_${String(i + 1).padStart(2, '0')}.${foto.laiend || 'jpg'}`;
      const tee = `${kaust}/${nimi}`;
      failid.push({ id: foto.id, tee, tehtud: foto.tehtud });
      return { fail: tee, tehtud: foto.tehtud };
    });

    md.push(punkt.id === 'muu' ? '## Muu' : `## ${punkt.algus}–${punkt.lopp} ${punkt.pealkiri}`, '');
    if (punkt.esinejad?.length) {
      md.push(`Esinejad: ${punkt.esinejad.map((e) => `${e.nimi} (${e.asutus})`).join(', ')}`, '');
    }
    if (punkt.osalised?.length) {
      md.push(...punkt.osalised.map((o) => `- ${o.roll}: ${o.kes}`), '');
    }
    if (m.length) {
      md.push('### Märkmed', '');
      for (const marge of m) {
        md.push(`**${lokaalne(marge.loodud, tz)}**`, '', marge.tekst.trim(), '');
      }
    }
    if (f.length) {
      md.push('### Fotod', '');
      for (const foto of jsonFotod) md.push(`![${lokaalne(foto.tehtud, tz)}](<${foto.fail}>)`, '');
    }
    if (!m.length && !f.length) md.push('_Märkmeid ega fotosid ei ole._', '');

    ettekanded.push({
      id: punkt.id,
      algus: punkt.algus,
      lopp: punkt.lopp,
      liik: punkt.liik,
      pealkiri: punkt.pealkiri,
      esinejad: punkt.esinejad ?? [],
      osalised: punkt.osalised ?? [],
      markmed: m.map((k) => ({ tekst: k.tekst, loodud: k.loodud, muudetud: k.muudetud })),
      fotod: jsonFotod,
    });
  }

  const json = {
    konverents: { nimi: andmed.nimi, kuupaev: andmed.kuupaev, koht: andmed.koht, ajavoond: tz },
    eksporditud: new Date(hetk).toISOString(),
    ettekanded,
  };
  return { md: md.join('\n'), json, failid };
}

/** Kavapunktiga seotud taustakirjed taust.json-ist (võib puududa või olla poolik). */
export function leiaTaust(punkt, taust) {
  const tekstid = (punkt.osalised ?? []).map((o) => o.kes);
  const leia = (kogu, otsesed) => {
    if (!kogu || typeof kogu !== 'object') return [];
    const nimed = new Set(otsesed);
    for (const nimi of Object.keys(kogu)) {
      if (tekstid.some((t) => t.includes(nimi))) nimed.add(nimi);
    }
    return [...nimed]
      .filter((n) => Object.hasOwn(kogu, n) && typeof kogu[n]?.kirjeldus === 'string')
      .map((n) => ({
        nimi: n,
        kirjeldus: kogu[n].kirjeldus,
        allikad: (Array.isArray(kogu[n].allikad) ? kogu[n].allikad : [])
          .filter((a) => typeof a === 'string' && /^https?:\/\//i.test(a)),
      }));
  };
  const esinejad = punkt.esinejad ?? [];
  return [
    ...leia(taust?.isikud, esinejad.map((e) => e.nimi)),
    ...leia(taust?.asutused, esinejad.map((e) => e.asutus)),
  ];
}

/** Pildistamise aeg JPEG-i EXIF-ist (DateTimeOriginal) või null. */
export function exifAeg(puhver) {
  try {
    const v = new DataView(puhver);
    if (v.getUint16(0) !== 0xffd8) return null;
    let koht = 2;
    while (koht + 4 <= v.byteLength) {
      const marker = v.getUint16(koht);
      if ((marker & 0xff00) !== 0xff00 || marker === 0xffda) return null;
      if (marker === 0xffe1 && v.getUint32(koht + 4) === 0x45786966) return loeTiff(v, koht + 10);
      koht += 2 + v.getUint16(koht + 2);
    }
  } catch {
    // vigane EXIF: kasutame faili aega
  }
  return null;
}

function loeTiff(v, algus) {
  const le = v.getUint16(algus) === 0x4949;
  const u16 = (k) => v.getUint16(algus + k, le);
  const u32 = (k) => v.getUint32(algus + k, le);
  const kirjed = (ifd) => {
    const tulemus = new Map();
    for (let i = 0; i < u16(ifd); i++) {
      const k = ifd + 2 + i * 12;
      tulemus.set(u16(k), k);
    }
    return tulemus;
  };
  const tekst = (k) => {
    const n = u32(k + 4);
    const koht = n > 4 ? u32(k + 8) : k + 8;
    let s = '';
    for (let i = 0; i < n; i++) {
      const c = v.getUint8(algus + koht + i);
      if (!c) break;
      s += String.fromCharCode(c);
    }
    return s;
  };

  const peamine = kirjed(u32(4));
  if (!peamine.has(0x8769)) return null;
  const exif = kirjed(u32(peamine.get(0x8769) + 8));
  if (!exif.has(0x9003)) return null;
  const m = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(tekst(exif.get(0x9003)));
  if (!m) return null;
  const nihe = exif.has(0x9011) ? tekst(exif.get(0x9011)) : '';
  // Ilma nihketa tõlgendatakse aega telefoni kohaliku ajana.
  const aeg = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${/^[+-]\d\d:\d\d$/.test(nihe) ? nihe : ''}`);
  return Number.isNaN(aeg.getTime()) ? null : aeg;
}
