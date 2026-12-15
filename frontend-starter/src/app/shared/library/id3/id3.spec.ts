import { describe, it, expect } from 'vitest';
import { parseId3, readId3, suggestedTitle, id3v2Size } from './id3';
import { apic, buf, cat, frame, latin, ss, tag, text, utf16be, utf16le, utf8, v1 } from './id3-builder';

describe('parseId3', () => {
  it('ID3v2.3 : TIT2/TPE1/TALB/TYER en ISO-8859-1', () => {
    const t = tag(
      3,
      cat(
        frame(3, 'TIT2', text(0, latin('Café'))),
        frame(3, 'TPE1', text(0, latin('Artiste'))),
        frame(3, 'TALB', text(0, latin('Album'))),
        frame(3, 'TYER', text(0, latin('1999'))),
      ),
      0,
      20,
    );
    expect(parseId3(buf(t))).toEqual({ title: 'Café', artist: 'Artiste', album: 'Album', year: '1999' });
  });

  it('ID3v2.2 : TT2/TP1/TAL/TYE et PIC', () => {
    const pic = cat([0], latin('PNG'), [3], latin('d'), [0], [0x89, 0x50, 1, 2]);
    const t = tag(
      2,
      cat(
        frame(2, 'TT2', text(0, latin('T'))),
        frame(2, 'TP1', text(0, latin('A'))),
        frame(2, 'TAL', text(0, latin('B'))),
        frame(2, 'TYE', text(0, latin('2001'))),
        frame(2, 'PIC', pic),
      ),
    );
    const r = parseId3(buf(t))!;
    expect(r).toMatchObject({ title: 'T', artist: 'A', album: 'B', year: '2001' });
    expect(r.picture?.mime).toBe('image/png');
    expect([...r.picture!.data]).toEqual([0x89, 0x50, 1, 2]);
  });

  it('ID3v2.4 : tailles syncsafe (> 127 octets) et TDRC', () => {
    const long = 'x'.repeat(300);
    const t = tag(4, cat(frame(4, 'TIT2', text(3, utf8(long))), frame(4, 'TDRC', text(3, utf8('2020-05-01')))));
    const r = parseId3(buf(t))!;
    expect(r.title).toBe(long);
    expect(r.year).toBe('2020');
  });

  it('encodages UTF-16 avec BOM (LE et BE), UTF-16BE, UTF-8', () => {
    const be = cat([0xfe, 0xff], utf16be('Élan'));
    const t = tag(
      3,
      cat(
        frame(3, 'TIT2', text(1, utf16le('Été'))),
        frame(3, 'TPE1', text(1, be)),
        frame(3, 'TALB', text(1, utf16le('ü'))),
      ),
    );
    expect(parseId3(buf(t))).toMatchObject({ title: 'Été', artist: 'Élan', album: 'ü' });
    const t4 = tag(4, cat(frame(4, 'TIT2', text(2, utf16be('Ñandú'))), frame(4, 'TPE1', text(3, utf8('日本 ')))));
    expect(parseId3(buf(t4))).toMatchObject({ title: 'Ñandú', artist: '日本' });
  });

  it('valeurs multiples séparées par \\0 → « / », texte nettoyé', () => {
    const t = tag(
      4,
      cat(
        frame(4, 'TPE1', text(3, utf8(' A \0B\0'))),
        frame(4, 'TIT2', text(1, cat(utf16le('X'), [0, 0], utf16le('Y')))),
      ),
    );
    expect(parseId3(buf(t))).toMatchObject({ artist: 'A/B', title: 'X/Y' });
  });

  it('APIC : préfère la couverture avant (type 3), ignore les URL « --> »', () => {
    const t = tag(
      3,
      cat(
        frame(3, 'APIC', apic(3, '-->', [...latin('http://x')])),
        frame(3, 'APIC', apic(0, 'image/png', [1])),
        frame(3, 'APIC', apic(3, 'image/jpeg', [0xff, 0xd8, 9], 'front')),
      ),
    );
    const p = parseId3(buf(t))!.picture!;
    expect(p.type).toBe(3);
    expect(p.mime).toBe('image/jpeg');
    expect([...p.data]).toEqual([0xff, 0xd8, 9]);
    const only = tag(3, frame(3, 'APIC', apic(8, 'image/png', [7])));
    expect(parseId3(buf(only))!.picture).toMatchObject({ type: 8, mime: 'image/png' });
  });

  it('APIC avec description UTF-16', () => {
    const body = cat([1], latin('image/png'), [0, 3], utf16le('d'), [0, 0], [5, 6]);
    expect([...parseId3(buf(tag(3, frame(3, 'APIC', body))))!.picture!.data]).toEqual([5, 6]);
  });

  it('unsynchronisation globale (v2.3) et par frame (v2.4)', () => {
    // Image contenant FF 00 après désynchronisation : FF 00 00.
    const raw = frame(3, 'APIC', apic(3, 'image/jpeg', [0xff, 0x00, 0xff, 0xe0]));
    // Applique la désynchronisation à la main (FF suivi de 00 ou ≥ E0 → insérer 00).
    const out: number[] = [];
    raw.forEach((b, i) => {
      out.push(b);
      if (b === 0xff && (raw[i + 1] === 0 || raw[i + 1] >= 0xe0)) out.push(0);
    });
    const t3 = cat(latin('ID3'), [3, 0, 0x80], ss(out.length), out);
    expect([...parseId3(buf(t3))!.picture!.data]).toEqual([0xff, 0x00, 0xff, 0xe0]);
    const body = cat([0], latin('A'), [0xff, 0x00, 0x42]);
    const t4 = tag(4, frame(4, 'TIT2', body, 0x0002));
    expect(parseId3(buf(t4))!.title).toBe('AÿB');
  });

  it('v2.4 : indicateur de longueur des données, en-tête étendu et pied', () => {
    const body = cat(ss(2), text(0, latin('Z')));
    const frames = frame(4, 'TIT2', body, 0x0001);
    const ext = cat(ss(6), [1, 0]);
    const inner = cat(ext, frames);
    const t = cat(latin('ID3'), [4, 0, 0x40 | 0x10], ss(inner.length), inner, latin('3DI'), [4, 0, 0x50], ss(inner.length));
    expect(parseId3(buf(t))!.title).toBe('Z');
    expect(id3v2Size(t)).toBe(t.length);
  });

  it('v2.3 : en-tête étendu', () => {
    const frames = frame(3, 'TIT2', text(0, latin('E')));
    const inner = cat([0, 0, 0, 6], [0, 0, 0, 0, 0, 0], frames);
    const t = cat(latin('ID3'), [3, 0, 0x40], ss(inner.length), inner);
    expect(parseId3(buf(t))!.title).toBe('E');
  });

  it('données tronquées ou corrompues : ne lance jamais', () => {
    const t = tag(3, cat(frame(3, 'TIT2', text(0, latin('Ok'))), frame(3, 'APIC', apic(3, 'image/png', [1, 2, 3, 4]))));
    for (let n = 0; n <= t.length; n++) {
      expect(() => parseId3(buf(t.subarray(0, n)))).not.toThrow();
    }
    expect(parseId3(buf(t.subarray(0, 25)))?.title).toBe('Ok');
    // Taille de frame démesurée
    const bad = cat(latin('ID3'), [3, 0, 0], ss(20), latin('TIT2'), [0x7f, 0xff, 0xff, 0xff, 0, 0], [0, 65]);
    expect(parseId3(buf(bad))).toBeNull();
    // Taille syncsafe invalide
    expect(parseId3(buf(cat(latin('ID3'), [3, 0, 0, 0x80, 0, 0, 0])))).toBeNull();
    // Octets aléatoires
    let seed = 7;
    const rnd = Uint8Array.from({ length: 2000 }, () => (seed = (seed * 1103515245 + 12345) & 0xff));
    rnd.set(latin('ID3'), 0);
    rnd.set([4, 0, 0, 0, 0, 0x0f, 0x00], 3);
    expect(() => parseId3(buf(rnd))).not.toThrow();
  });

  it('absence de tags → null', () => {
    expect(parseId3(new ArrayBuffer(0))).toBeNull();
    expect(parseId3(buf(new Uint8Array(500)))).toBeNull();
    expect(parseId3(buf(tag(3, new Uint8Array(0), 0, 40)))).toBeNull();
  });

  it('ID3v1 en repli (fin de fichier), v2 prioritaire', () => {
    const audio = new Uint8Array(1000);
    const file = cat(audio, v1('Titre1', 'Art1', 'Alb1', '1985'));
    expect(parseId3(buf(file))).toEqual({ title: 'Titre1', artist: 'Art1', album: 'Alb1', year: '1985' });
    const both = tag(3, frame(3, 'TIT2', text(0, latin('V2'))));
    expect(parseId3(buf(both), buf(v1('V1', 'A1', '', '')))).toEqual({ title: 'V2', artist: 'A1' });
  });

  it('readId3 lit un Blob (en-tête + fin)', async () => {
    const t = tag(3, frame(3, 'TIT2', text(0, latin('Blob'))));
    const blob = new Blob([buf(cat(t, new Uint8Array(5000), v1('', 'ArtV1', '', '')))]);
    expect(await readId3(blob)).toEqual({ title: 'Blob', artist: 'ArtV1' });
    expect(await readId3(new Blob([]))).toBeNull();
  });

  it('suggestedTitle', () => {
    expect(suggestedTitle({ title: 'T', artist: 'A' })).toBe('A – T');
    expect(suggestedTitle({ title: 'T' })).toBe('T');
    expect(suggestedTitle({ artist: 'A' })).toBeNull();
    expect(suggestedTitle(null)).toBeNull();
  });
});
