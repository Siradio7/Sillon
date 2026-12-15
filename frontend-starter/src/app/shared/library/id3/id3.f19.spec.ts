import { describe, it, expect, vi, afterEach } from 'vitest';
import { id3v2Size, parseId3, parseId3v1, readId3, suggestedTitle } from './id3';
import { apic, buf, cat, frame, latin, ss, tag, text, utf16be, utf16le, utf8, v1 } from './id3-builder';

/** Unsynchronisation (encodage) : FF suivi de 00 ou ≥ E0, ou FF final → FF 00. */
function unsync(b: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < b.length; i++) {
    out.push(b[i]);
    if (b[i] === 0xff && (i + 1 === b.length || b[i + 1] === 0 || b[i + 1] >= 0xe0)) out.push(0);
  }
  return Uint8Array.from(out);
}
const tit = (v: 2 | 3 | 4, s: string) => frame(v, v === 2 ? 'TT2' : 'TIT2', text(0, latin(s)));
const tpe = (v: 2 | 3 | 4, s: string) => frame(v, v === 2 ? 'TP1' : 'TPE1', text(0, latin(s)));
const audio = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 37 + 11) & 0x7f);

describe('F19 adverse — parseId3 : tampons dégénérés', () => {
  it('tampons de 0 à 10 octets (y compris « ID3 » tronqué) : null, sans exception', () => {
    for (let n = 0; n <= 10; n++) {
      const b = cat(latin('ID3'), [4, 0, 0, 0, 0, 0, 0]).subarray(0, n);
      expect(parseId3(buf(b))).toBeNull();
      expect(id3v2Size(b)).toBe(n < 10 ? 0 : 10);
    }
    expect(parseId3(new ArrayBuffer(0), new ArrayBuffer(0))).toBeNull();
  });

  it('taille syncsafe invalide (octet ≥ 0x80) : en-tête ignoré, repli ID3v1 possible', () => {
    const bad = cat(latin('ID3'), [3, 0, 0], [0, 0, 0x81, 0], tit(3, 'X'));
    expect(id3v2Size(bad)).toBe(0);
    expect(parseId3(buf(bad))).toBeNull();
    const withV1 = cat(bad, audio(200), v1('V1', 'Art', 'Alb', '1990'));
    expect(parseId3(buf(withV1))).toEqual({ title: 'V1', artist: 'Art', album: 'Alb', year: '1990' });
  });

  it('version 2.5 / 2.1 / 0xFF : pas de lecture v2, repli ID3v1', () => {
    for (const major of [5, 1, 0]) {
      const t = tag(3, tit(3, 'Ignoré'));
      t[3] = major;
      expect(parseId3(buf(t))).toBeNull();
      expect(parseId3(buf(t), buf(v1('Repli', '', '', '')))).toEqual({ title: 'Repli' });
    }
    const ff = tag(3, tit(3, 'X'));
    ff[3] = 0xff;
    expect(id3v2Size(ff)).toBe(0);
  });

  it('fichiers non MP3 (PNG, WAV, octets aléatoires) : null', () => {
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...audio(300)]);
    const wav = cat(latin('RIFF'), [0, 0, 0, 0], latin('WAVEfmt '), audio(300));
    expect(parseId3(buf(png))).toBeNull();
    expect(parseId3(buf(wav))).toBeNull();
  });

  it('fuzz : 3 000 tags aléatoires (v2.2–2.4, drapeaux variés) analysés sans exception ni boucle infinie', () => {
    let seed = 42;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const t0 = performance.now();
    for (let k = 0; k < 3000; k++) {
      const len = Math.floor(rnd() * 400);
      const body = Uint8Array.from({ length: len }, () => {
        const r = rnd();
        return r < 0.3 ? 0x54 : r < 0.4 ? 0 : r < 0.5 ? 0xff : Math.floor(rnd() * 256);
      });
      const head = cat(latin('ID3'), [2 + Math.floor(rnd() * 3), 0, Math.floor(rnd() * 256) & 0xf0], ss(len), body);
      expect(() => parseId3(buf(head), buf(body))).not.toThrow();
    }
    expect(performance.now() - t0).toBeLessThan(5000);
  });
});

describe('F19 adverse — parseId3 : structure des frames', () => {
  it('frame dont la taille dépasse le tag : frames précédentes conservées', () => {
    const big = cat(latin('TALB'), [0x7f, 0x7f, 0x7f, 0x7f], [0, 0], [0], latin('abc'));
    const t = tag(4, cat(tit(4, 'Avant'), big));
    expect(parseId3(buf(t))).toEqual({ title: 'Avant' });
  });

  it('remplissage (padding) important après les frames', () => {
    const t = tag(3, cat(tit(3, 'T'), tpe(3, 'A')), 0, 4096);
    expect(parseId3(buf(t))).toEqual({ title: 'T', artist: 'A' });
  });

  it('remplissage non nul (octets parasites) : arrêt propre', () => {
    const t = tag(3, cat(tit(3, 'T'), latin('xxÿÿ')));
    expect(parseId3(buf(t))).toEqual({ title: 'T' });
  });

  it('non-régression : une frame vide (taille 0, ex. TCON vide) interrompt la lecture des frames suivantes', () => {
    const empty = cat(latin('TCON'), [0, 0, 0, 0], [0, 0]);
    const t = tag(3, cat(tit(3, 'T'), empty, tpe(3, 'Artiste après')));
    expect(parseId3(buf(t))?.artist).toBe('Artiste après');
  });

  it('en-tête étendu de taille absurde (v2.3 et v2.4) : pas d’exception, pas de tags', () => {
    const e3 = cat(latin('ID3'), [3, 0, 0x40], ss(20), [0x7f, 0xff, 0xff, 0xff], tit(3, 'X').subarray(0, 16));
    expect(parseId3(buf(e3))).toBeNull();
    const e4 = cat(latin('ID3'), [4, 0, 0x40], ss(20), [0x7f, 0x7f, 0x7f, 0x7f], tit(4, 'X').subarray(0, 16));
    expect(parseId3(buf(e4))).toBeNull();
    const e4bad = cat(latin('ID3'), [4, 0, 0x40], ss(20), [0x80, 0, 0, 0], tit(4, 'X').subarray(0, 16));
    expect(parseId3(buf(e4bad))).toBeNull();
  });

  it('en-tête étendu valide v2.3 (taille hors champ de taille) et v2.4 (taille incluse)', () => {
    const ext3 = cat([0, 0, 0, 6], [0, 0], [0, 0, 0, 0]);
    expect(parseId3(buf(tag(3, cat(ext3, tit(3, 'Ext3')), 0x40)))).toEqual({ title: 'Ext3' });
    const ext4 = cat(ss(6), [1, 0]);
    expect(parseId3(buf(tag(4, cat(ext4, tit(4, 'Ext4')), 0x40)))).toEqual({ title: 'Ext4' });
  });

  it('frames v2.3 compressées/chiffrées ignorées, frames suivantes lues', () => {
    const t = tag(3, cat(frame(3, 'TIT2', text(0, latin('zip')), 0x0080), tpe(3, 'A')));
    expect(parseId3(buf(t))).toEqual({ artist: 'A' });
  });

  it('v2.4 : identité de groupe + indicateur de longueur + unsynchronisation par frame', () => {
    const raw = text(0, latin('ÿàTitre'));
    const body = cat([7], ss(raw.length), unsync(raw));
    const t = tag(4, frame(4, 'TIT2', body, 0x0040 | 0x0002 | 0x0001));
    expect(parseId3(buf(t))).toEqual({ title: 'ÿàTitre' });
  });

  it('v2.3 : unsynchronisation globale avec FF final (FF 00 en fin de tag) et FF E0 dans l’image', () => {
    const img = [0xff, 0xd8, 0xff, 0xe0, 1, 2, 0xff];
    const frames = cat(tit(3, 'S'), frame(3, 'APIC', apic(3, 'image/jpeg', img)));
    const enc = unsync(frames);
    expect(enc.length).toBeGreaterThan(frames.length);
    const t = cat(latin('ID3'), [3, 0, 0x80], ss(enc.length), enc);
    const r = parseId3(buf(t))!;
    expect(r.title).toBe('S');
    expect([...r.picture!.data]).toEqual(img);
  });

  it('v2.4 : unsynchronisation globale (drapeau d’en-tête) appliquée frame par frame', () => {
    const img = [0xff, 0xe1, 0xff, 0x00, 9];
    const body = unsync(apic(3, 'image/jpeg', img));
    const t = tag(4, cat(frame(4, 'APIC', body), tit(4, 'G')), 0x80);
    const r = parseId3(buf(t))!;
    expect(r.title).toBe('G');
    expect([...r.picture!.data]).toEqual(img);
  });

  it('v2.4 avec pied (footer) : taille comptée, tags lus', () => {
    const t = tag(4, tit(4, 'Pied'), 0x10);
    const withFooter = cat(t, latin('3DI'), t.subarray(3, 10));
    expect(id3v2Size(withFooter)).toBe(t.length + 10);
    expect(parseId3(buf(withFooter))).toEqual({ title: 'Pied' });
  });

  it('ID3v2 seulement en fin de fichier (pied « 3DI », tag ajouté) : ignoré sans exception', () => {
    const t = tag(4, tit(4, 'Fin'), 0x10);
    const appended = cat(audio(500), t, latin('3DI'), t.subarray(3, 10));
    expect(() => parseId3(buf(appended))).not.toThrow();
    expect(parseId3(buf(appended))).toBeNull();
  });
});

describe('F19 adverse — parseId3 : encodages de texte', () => {
  const one = (enc: number, bytes: Uint8Array | number[], v: 3 | 4 = 4) =>
    parseId3(buf(tag(v, frame(v, 'TIT2', cat([enc], bytes)))))?.title;

  it('ISO-8859-1 : é, ÿ, ß', () => {
    expect(one(0, latin('été ÿ ß'))).toBe('été ÿ ß');
  });

  it('UTF-16 sans BOM (petit-boutiste supposé), BOM inversé (gros-boutiste)', () => {
    expect(one(1, utf16le('Éloïse', false))).toBe('Éloïse');
    expect(one(1, cat([0xfe, 0xff], utf16be('Éloïse')))).toBe('Éloïse');
  });

  it('UTF-16 : nombre impair d’octets et surrogate isolé → pas d’exception', () => {
    expect(one(1, cat(utf16le('Abc'), [0x41]))).toBe('Abc');
    const lone = cat([0xff, 0xfe], [0x00, 0xd8], utf16le('x', false));
    expect(one(1, lone)).toMatch(/x$/);
  });

  it('UTF-16 : valeurs multiples, séparateur 00 00 aligné (pas de coupure sur 41 00 | 00 01)', () => {
    const body = cat(utf16le('AĀ'), [0, 0], utf16le('B'));
    expect(one(1, body)).toBe('AĀ/B');
    const body2 = cat(utf16le('Un'), [0, 0], utf16le('Deux'), [0, 0]);
    expect(one(1, body2)).toBe('Un/Deux');
  });

  it('UTF-16BE (enc 2) et UTF-8 (enc 3) multi-valeurs', () => {
    expect(one(2, cat(utf16be('Ü1'), [0, 0], utf16be('Ü2')))).toBe('Ü1/Ü2');
    expect(one(3, cat(utf8('日本'), [0], utf8('Ç')))).toBe('日本/Ç');
  });

  it('UTF-8 invalide : caractère de remplacement, pas d’exception', () => {
    expect(one(3, [0x41, 0xc3, 0x28, 0xff, 0x42])).toMatch(/^A.*B$/);
  });

  it('encodage inconnu (7) : valeur ignorée', () => {
    expect(one(7, latin('x'))).toBeUndefined();
  });

  it('texte uniquement d’espaces / BOM : absent (le titre ID3v1 prend le relais)', () => {
    const t = tag(4, cat(frame(4, 'TIT2', text(0, latin('   \u0000  '))), frame(4, 'TPE1', text(1, utf16le('')))));
    expect(parseId3(buf(t))).toBeNull();
    expect(parseId3(buf(t), buf(v1('Repli v1', 'A', '', '')))).toEqual({ title: 'Repli v1', artist: 'A' });
  });

  it('TPE1 « Artist1\\0Artist2 » → « Artist1/Artist2 » ; terminateur final ignoré', () => {
    const t = tag(4, cat(frame(4, 'TPE1', text(0, latin('Artist1\u0000Artist2\u0000'))), tit(4, 'T')));
    expect(parseId3(buf(t))?.artist).toBe('Artist1/Artist2');
  });

  it('TYER puis TDRC / TDRC seul « 2019-05-04 » → année sur 4 caractères', () => {
    const both = tag(3, cat(frame(3, 'TYER', text(0, latin('1987'))), frame(3, 'TDRC', text(0, latin('2019-05-04')))));
    expect(parseId3(buf(both))?.year).toBe('1987');
    const drc = tag(4, frame(4, 'TDRC', text(0, latin('2019-05-04T10:00'))));
    expect(parseId3(buf(drc))?.year).toBe('2019');
  });

  it('frame texte de 1 octet (encodage seul) : ignorée', () => {
    expect(parseId3(buf(tag(3, cat(frame(3, 'TIT2', Uint8Array.from([1])), tpe(3, 'A')))))).toEqual({ artist: 'A' });
  });
});

describe('F19 adverse — parseId3 : images (APIC / PIC)', () => {
  const pic = (body: Uint8Array, v: 2 | 3 | 4 = 3) => parseId3(buf(tag(v, frame(v, v === 2 ? 'PIC' : 'APIC', body))))?.picture;

  it('description UTF-16 (terminateur 00 00 aligné) : données intactes, même si elles commencent par 00', () => {
    const data = [0x00, 0x00, 0x89, 0x50, 0xff];
    const body = cat([1], latin('image/png'), [0], [3], utf16le('dé'), [0, 0], data);
    const p = pic(body)!;
    expect(p.mime).toBe('image/png');
    expect(p.type).toBe(3);
    expect([...p.data]).toEqual(data);
  });

  it('description UTF-16 contenant U+0100 (octets 00 01) : pas de coupure désalignée', () => {
    const data = [0xaa, 0xbb];
    const body = cat([1], latin('image/jpeg'), [0], [3], utf16le('AĀ'), [0, 0], data);
    expect([...pic(body)!.data]).toEqual(data);
  });

  it('mime vide → reniflage PNG ; « JPG » → image/jpeg ; « png » → image/png', () => {
    expect(pic(apic(3, '', [0x89, 0x50, 0x4e, 0x47]))!.mime).toBe('image/png');
    expect(pic(apic(3, '', [0xff, 0xd8]))!.mime).toBe('image/jpeg');
    expect(pic(apic(3, 'JPG', [1]))!.mime).toBe('image/jpeg');
    expect(pic(apic(3, 'png', [1]))!.mime).toBe('image/png');
  });

  it('mime « image/JPG » : mis en minuscules (forme non standard « image/jpg » conservée)', () => {
    expect(pic(apic(3, 'image/JPG', [1]))!.mime).toBe('image/jpg');
  });

  it('données d’image vides / frame tronquée / lien « --> » : pas de pochette', () => {
    expect(pic(apic(3, 'image/png', []))).toBeUndefined();
    expect(pic(cat([0], latin('image/png')))).toBeUndefined();
    expect(pic(cat([0], latin('image/png'), [0]))).toBeUndefined();
    expect(pic(apic(3, '-->', latin('http://x/y.png') as unknown as number[]))).toBeUndefined();
    expect(pic(cat([0], latin('-->'), [3], [0], latin('url')), 2)).toBeUndefined();
  });

  it('plusieurs APIC : la couverture avant (type 3) est préférée, sinon la première', () => {
    const frames = cat(
      frame(3, 'APIC', apic(4, 'image/png', [4])),
      frame(3, 'APIC', apic(3, 'image/png', [])),
      frame(3, 'APIC', apic(3, 'image/png', [3])),
      frame(3, 'APIC', apic(3, 'image/png', [33])),
    );
    expect([...parseId3(buf(tag(3, frames)))!.picture!.data]).toEqual([3]);
    const noFront = cat(frame(3, 'APIC', apic(0, 'image/png', [0])), frame(3, 'APIC', apic(4, 'image/png', [4])));
    expect([...parseId3(buf(tag(3, noFront)))!.picture!.data]).toEqual([0]);
  });

  it('PIC v2.2 format « PNG » / « jpg »', () => {
    expect(pic(cat([0], latin('PNG'), [3], [0], [1, 2]), 2)!.mime).toBe('image/png');
    expect(pic(cat([0], latin('jpg'), [3], [0], [1, 2]), 2)!.mime).toBe('image/jpeg');
  });

  it('image seule (sans texte) : tags non nuls', () => {
    const r = parseId3(buf(tag(3, frame(3, 'APIC', apic(3, 'image/png', [1])))));
    expect(r?.picture?.data.length).toBe(1);
    expect(r?.title).toBeUndefined();
  });
});

describe('F19 adverse — ID3v1', () => {
  it('ID3v1.1 (piste dans le commentaire) et genre : champs principaux lus', () => {
    const t = v1('Titre', 'Artiste', 'Album', '2003');
    t[125] = 0;
    t[126] = 7;
    t[127] = 17;
    expect(parseId3v1(t)).toEqual({ title: 'Titre', artist: 'Artiste', album: 'Album', year: '2003' });
  });

  it('champs complétés par des espaces ou des \\0 ; accents ISO-8859-1', () => {
    const t = v1('Café      ', 'ÿves', '', '    ');
    expect(parseId3v1(t)).toEqual({ title: 'Café', artist: 'ÿves' });
  });

  it('non-régression : octets résiduels après le \\0 d’un champ ID3v1 joints au titre (« Hello/xyz »)', () => {
    const t = v1('Hello\u0000xyz', 'A', '', '');
    expect(parseId3v1(t)?.title).toBe('Hello');
  });

  it('v2 prioritaire, v1 complète les champs manquants', () => {
    const t = cat(tag(3, tit(3, 'V2')), audio(100), v1('V1', 'Art1', 'Alb1', '1999'));
    expect(parseId3(buf(t))).toEqual({ title: 'V2', artist: 'Art1', album: 'Alb1', year: '1999' });
  });

  it('moins de 128 octets ou sans « TAG » : null', () => {
    expect(parseId3v1(latin('TAG'))).toBeNull();
    expect(parseId3v1(new Uint8Array(128))).toBeNull();
  });
});

describe('F19 adverse — taille et performances', () => {
  it('tag annonçant ~256 Mo dans un petit tampon : rapide, sans exception', () => {
    const t = cat(latin('ID3'), [4, 0, 0], [0x7f, 0x7f, 0x7f, 0x7f], tit(4, 'Big'));
    const t0 = performance.now();
    expect(parseId3(buf(t))).toEqual({ title: 'Big' });
    expect(performance.now() - t0).toBeLessThan(100);
  });

  it('1 Mo de frames minuscules (~90 000) : analyse < 3 s', () => {
    const f = frame(3, 'TXXX', Uint8Array.from([0]));
    const n = Math.floor((1 << 20) / f.length);
    const frames = new Uint8Array(n * f.length);
    for (let i = 0; i < n; i++) frames.set(f, i * f.length);
    const t0 = performance.now();
    expect(parseId3(buf(tag(3, cat(frames, tit(3, 'Fin')))))?.title).toBe('Fin');
    expect(performance.now() - t0).toBeLessThan(3000);
  });
});

describe('F19 adverse — readId3', () => {
  afterEach(() => vi.restoreAllMocks());

  /** Blob factice : enregistre les tranches demandées. */
  function fakeBlob(content: Uint8Array, size = content.length) {
    const slices: [number, number][] = [];
    const real = new Blob([buf(content)]);
    const blob = {
      size,
      slice(a = 0, b = size) {
        const start = a < 0 ? Math.max(0, size + a) : a;
        const end = Math.min(b, size);
        slices.push([start, end]);
        // Hors du contenu réel : zéros (fichier « audio »).
        if (start >= content.length) return new Blob([new Uint8Array(Math.max(0, end - start))]);
        return real.slice(start, Math.min(end, content.length));
      },
    } as unknown as Blob;
    return { blob, slices };
  }

  it('fichier < 128 octets : v2 lu, pas de lecture de queue', async () => {
    const t = tag(3, tit(3, 'Petit'));
    expect(t.length).toBeLessThan(128);
    expect(await readId3(new Blob([buf(t)]))).toEqual({ title: 'Petit' });
    expect(await readId3(new Blob([]))).toBeNull();
    expect(await readId3(new Blob([buf(latin('TAG'))]))).toBeNull();
  });

  it('ne lit que l’en-tête, le bloc ID3v2 et les 128 derniers octets d’un fichier de 300 Mo', async () => {
    const t = tag(3, tit(3, 'Gros'));
    const { blob, slices } = fakeBlob(t, 300 * 1024 * 1024);
    expect(await readId3(blob)).toEqual({ title: 'Gros' });
    const read = slices.reduce((n, [a, b]) => n + (b - a), 0);
    expect(read).toBeLessThan(t.length + 10 + 128 + 1);
  });

  it('en-tête annonçant ~256 Mo : lecture plafonnée à 16 Mo', async () => {
    const t = cat(latin('ID3'), [4, 0, 0], [0x7f, 0x7f, 0x7f, 0x7f], tit(4, 'X'));
    const { blob, slices } = fakeBlob(t, 400 * 1024 * 1024);
    const r = await readId3(blob);
    expect(r).toEqual({ title: 'X' });
    for (const [a, b] of slices) expect(b - a).toBeLessThanOrEqual(16 * 1024 * 1024);
  });

  it('Blob dont la lecture échoue (arrayBuffer rejeté / slice qui lève) : null', async () => {
    const rejecting = { size: 1000, slice: () => ({ arrayBuffer: () => Promise.reject(new Error('NotReadable')) }) } as unknown as Blob;
    expect(await readId3(rejecting)).toBeNull();
    const throwing = {
      size: 1000,
      slice: () => {
        throw new Error('boom');
      },
    } as unknown as Blob;
    expect(await readId3(throwing)).toBeNull();
  });

  it('fichier sans ID3v2 mais avec ID3v1 en queue', async () => {
    const f = cat(audio(5000), v1('Queue', 'Art', '', '2000'));
    const { blob, slices } = fakeBlob(f);
    expect(await readId3(blob)).toEqual({ title: 'Queue', artist: 'Art', year: '2000' });
    expect(slices.every(([a, b]) => b - a <= 128)).toBe(true);
  });
});

describe('F19 adverse — suggestedTitle', () => {
  it('artiste / titre vides ou absents', () => {
    expect(suggestedTitle(null)).toBeNull();
    expect(suggestedTitle({})).toBeNull();
    expect(suggestedTitle({ artist: 'Seul' })).toBeNull();
    expect(suggestedTitle({ title: 'T', artist: '' })).toBe('T');
  });

  it('titres très longs : conservés tels quels (aucune borne)', () => {
    const long = 'x'.repeat(10_000);
    expect(suggestedTitle({ title: long, artist: 'A' })!.length).toBe(10_004);
  });

  it('artiste identique au titre : « X – X » (pas de dédoublonnage)', () => {
    expect(suggestedTitle({ title: 'X', artist: 'X' })).toBe('X – X');
  });

  it('non-régression : caractères de contrôle (\\n, \\t, BEL) des tags conservés dans le titre proposé', () => {
    const t = tag(3, cat(tit(3, 'Ligne1\nLigne2\u0007'), tpe(3, 'Art\tiste')));
    const proposed = suggestedTitle(parseId3(buf(t)));
    // eslint-disable-next-line no-control-regex
    expect(proposed).not.toMatch(/[\u0000-\u001f\u007f]/);
  });
});
