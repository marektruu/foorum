// Väike pakkimata (store) ZIP-kirjutaja, failinimed UTF-8-s.

const TABEL = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(baidid) {
  let c = 0xffffffff;
  for (let i = 0; i < baidid.length; i++) c = TABEL[(c ^ baidid[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosAeg(d) {
  const aasta = Math.max(d.getFullYear(), 1980);
  return {
    aeg: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    kuupaev: ((aasta - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

function plokk(valjad) {
  const baidid = new Uint8Array(valjad.reduce((s, [n]) => s + n, 0));
  const v = new DataView(baidid.buffer);
  let k = 0;
  for (const [suurus, vaartus] of valjad) {
    if (suurus === 2) v.setUint16(k, vaartus, true);
    else v.setUint32(k, vaartus, true);
    k += suurus;
  }
  return baidid;
}

/**
 * failid: [{nimi: string, andmed: Uint8Array, aeg?: Date}]
 * Tagastab tükkide massiivi, mille saab anda otse Blob-ile (andmeid ei kopeerita).
 */
export function looZip(failid) {
  if (failid.length > 0xffff) throw new Error('ZIP-i mahub kuni 65535 faili');
  const kodeerija = new TextEncoder();
  const tukid = [];
  const kataloog = [];
  let nihe = 0;

  for (const fail of failid) {
    const nimi = kodeerija.encode(fail.nimi);
    const andmed = fail.andmed;
    const crc = crc32(andmed);
    const { aeg, kuupaev } = dosAeg(fail.aeg ?? new Date());
    // Ühised väljad: versioon, lipud (bitt 11 = UTF-8), meetod 0, aeg, CRC, suurused, nime pikkus.
    const yhised = [[2, 20], [2, 0x0800], [2, 0], [2, aeg], [2, kuupaev], [4, crc],
      [4, andmed.length], [4, andmed.length], [2, nimi.length], [2, 0]];

    tukid.push(plokk([[4, 0x04034b50], ...yhised]), nimi, andmed);
    kataloog.push(
      plokk([[4, 0x02014b50], [2, 20], ...yhised, [2, 0], [2, 0], [2, 0], [4, 0], [4, nihe]]),
      nimi,
    );
    nihe += 30 + nimi.length + andmed.length;
    if (nihe > 0xffffffff) throw new Error('ZIP läheks üle 4 GB');
  }

  const kataloogiPikkus = kataloog.reduce((s, t) => s + t.length, 0);
  const lopp = plokk([[4, 0x06054b50], [2, 0], [2, 0], [2, failid.length], [2, failid.length],
    [4, kataloogiPikkus], [4, nihe], [2, 0]]);
  return [...tukid, ...kataloog, lopp];
}
