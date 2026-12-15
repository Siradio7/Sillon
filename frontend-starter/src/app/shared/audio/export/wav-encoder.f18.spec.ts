import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeWav, encodeWavBytes, floatToInt16, normalizePeak, pcmFromAudioBuffer, WAV_HEADER_BYTES } from './wav-encoder';
import { downloadBlob, exportFileName } from './export-file-name';

/** Tests adverses F18 : encodeur WAV, normalisation, nom de fichier. */

const bytesOf = (buf: ArrayBuffer, from: number, n: number) => Array.from(new Uint8Array(buf, from, n));
const le32 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
const le16 = (n: number) => [n & 0xff, (n >>> 8) & 0xff];
const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));

describe('F18 wav-encoder (adverse)', () => {
  it('en-tête octet par octet (2 canaux, 44,1 kHz, 3 trames)', () => {
    const buf = encodeWavBytes({ sampleRate: 44100, channels: [new Float32Array(3), new Float32Array(3)] });
    const dataBytes = 3 * 2 * 2;
    expect(buf.byteLength).toBe(44 + dataBytes);
    expect(bytesOf(buf, 0, 44)).toEqual([
      ...ascii('RIFF'),
      ...le32(36 + dataBytes),
      ...ascii('WAVE'),
      ...ascii('fmt '),
      ...le32(16),
      ...le16(1),
      ...le16(2),
      ...le32(44100),
      ...le32(44100 * 4),
      ...le16(4),
      ...le16(16),
      ...ascii('data'),
      ...le32(dataBytes),
    ]);
  });

  it('tampon vide (0 trame) : fichier de 44 octets valide', () => {
    const buf = encodeWavBytes({ sampleRate: 8000, channels: [new Float32Array(0)] });
    const v = new DataView(buf);
    expect(buf.byteLength).toBe(WAV_HEADER_BYTES);
    expect(v.getUint32(4, true)).toBe(36);
    expect(v.getUint32(40, true)).toBe(0);
  });

  it('aucun canal : RangeError', () => {
    expect(() => encodeWavBytes({ sampleRate: 44100, channels: [] })).toThrow(RangeError);
  });

  it.each([1, 2, 6])('%i canal(aux) : entrelacement correct', (n) => {
    const frames = 4;
    const channels = Array.from({ length: n }, (_, c) => Float32Array.from({ length: frames }, (_, i) => (c * 10 + i) / 1000));
    const v = new DataView(encodeWavBytes({ sampleRate: 48000, channels }));
    expect(v.getUint16(22, true)).toBe(n);
    expect(v.getUint16(32, true)).toBe(n * 2);
    expect(v.getUint32(28, true)).toBe(48000 * n * 2);
    for (let i = 0; i < frames; i++) {
      for (let c = 0; c < n; c++) {
        expect(v.getInt16(44 + (i * n + c) * 2, true)).toBe(floatToInt16(channels[c][i]));
      }
    }
  });

  it('canaux de longueurs différentes : RangeError', () => {
    expect(() => encodeWavBytes({ sampleRate: 44100, channels: [new Float32Array(3), new Float32Array(4)] })).toThrow(RangeError);
    expect(() => encodeWavBytes({ sampleRate: 44100, channels: [new Float32Array(4), new Float32Array(3)] })).toThrow(RangeError);
  });

  it.each([0, -44100, 44100.5, NaN, Infinity])('fréquence invalide %s : RangeError', (sr) => {
    expect(() => encodeWavBytes({ sampleRate: sr, channels: [new Float32Array(1)] })).toThrow(RangeError);
  });

  it('non-régression : fréquence ≥ 2^32 non refusée (en-tête tronqué silencieusement par setUint32)', () => {
    // Attendu : RangeError ; observé : sampleRate écrit modulo 2^32 (= 0), fichier corrompu.
    expect(() => encodeWavBytes({ sampleRate: 2 ** 32, channels: [new Float32Array(1)] })).toThrow(RangeError);
  });

  it('valeurs limites : NaN, ±Infinity, ±1, ±0.5, ±0, hors bornes', () => {
    expect(floatToInt16(NaN)).toBe(0);
    expect(floatToInt16(Infinity)).toBe(32767);
    expect(floatToInt16(-Infinity)).toBe(-32768);
    expect(floatToInt16(1)).toBe(32767);
    expect(floatToInt16(-1)).toBe(-32768);
    expect(floatToInt16(1.5)).toBe(32767);
    expect(floatToInt16(-7)).toBe(-32768);
    expect(floatToInt16(0.5)).toBe(16384); // round(16383.5)
    expect(floatToInt16(-0.5)).toBe(-16384);
    expect(Object.is(floatToInt16(0), 0)).toBe(true);
    const v = new DataView(encodeWavBytes({ sampleRate: 8000, channels: [Float32Array.of(-0, NaN, Infinity, -Infinity)] }));
    expect([0, 1, 2, 3].map((i) => v.getInt16(44 + i * 2, true))).toEqual([0, 0, 32767, -32768]);
  });

  it('arrondi : aucun résultat hors [-32768, 32767] et monotone sur [-1, 1]', () => {
    let prev = -Infinity;
    for (let i = -1000; i <= 1000; i++) {
      const s = floatToInt16(i / 1000);
      expect(s).toBeGreaterThanOrEqual(-32768);
      expect(s).toBeLessThanOrEqual(32767);
      expect(s).toBeGreaterThanOrEqual(prev);
      prev = s;
    }
    // Symétrie « à 1 LSB près » (échelles 0x8000 / 0x7fff différentes par conception).
    for (const x of [0.1, 0.25, 0.3333, 0.75, 0.999]) {
      expect(Math.abs(floatToInt16(x) + floatToInt16(-x))).toBeLessThanOrEqual(1);
    }
  });

  it('type MIME audio/wav et taille du Blob', () => {
    const b = encodeWav({ sampleRate: 22050, channels: [new Float32Array(5)] });
    expect(b.type).toBe('audio/wav');
    expect(b.size).toBe(44 + 10);
  });

  it('pcmFromAudioBuffer conserve les références et la fréquence', () => {
    const chans = [new Float32Array(2), new Float32Array(2)];
    const pcm = pcmFromAudioBuffer({ numberOfChannels: 2, sampleRate: 96000, getChannelData: (c) => chans[c] });
    expect(pcm.sampleRate).toBe(96000);
    expect(pcm.channels[0]).toBe(chans[0]);
    expect(pcm.channels[1]).toBe(chans[1]);
  });
});

describe('F18 normalizePeak (adverse)', () => {
  it('crête exactement 1 : rien n’est modifié', () => {
    const ch = Float32Array.of(1, -0.5, 0.2);
    const copy = ch.slice();
    expect(normalizePeak([ch])).toBe(1);
    expect(ch).toEqual(copy);
  });

  it('crête exactement -1 : rien n’est modifié', () => {
    const ch = Float32Array.of(-1, 0.5);
    expect(normalizePeak([ch])).toBe(1);
    expect(ch[0]).toBe(-1);
  });

  it('crête négative > 1 en valeur absolue : ramenée à la cible, signe conservé', () => {
    const a = Float32Array.of(0.5, -2);
    const b = Float32Array.of(1.5);
    const gain = normalizePeak([a, b]);
    expect(gain).toBeCloseTo(0.989 / 2, 6);
    expect(a[1]).toBeCloseTo(-0.989, 5);
    expect(b[0]).toBeCloseTo(1.5 * gain, 5);
    expect(Math.max(...[...a, ...b].map(Math.abs))).toBeLessThanOrEqual(0.989 + 1e-6);
  });

  it('silence et tableau vide : gain 1', () => {
    expect(normalizePeak([new Float32Array(10)])).toBe(1);
    expect(normalizePeak([])).toBe(1);
    expect(normalizePeak([new Float32Array(0)])).toBe(1);
  });

  it('NaN seul : ignoré, gain 1, NaN laissé (encodé en 0 ensuite)', () => {
    const ch = Float32Array.of(NaN, 0.5);
    expect(normalizePeak([ch])).toBe(1);
    expect(ch[1]).toBe(0.5);
  });

  it('NaN + crête > 1 : normalise les autres échantillons', () => {
    const ch = Float32Array.of(NaN, 2);
    const g = normalizePeak([ch]);
    expect(g).toBeCloseTo(0.4945, 4);
    expect(ch[1]).toBeCloseTo(0.989, 5);
  });

  it('non-régression : un seul échantillon ±Infinity rend tout le morceau muet (gain 0)', () => {
    const ch = Float32Array.of(0.5, Infinity, -0.25);
    const g = normalizePeak([ch]);
    // Attendu : échantillons non finis ignorés (ou bornés) et musique conservée ; observé : gain = 0, tout à 0/NaN.
    expect(g).toBeGreaterThan(0);
    expect(ch[0]).not.toBe(0);
  });
});

describe('F18 exportFileName (adverse)', () => {
  it('caractères interdits Windows/Unix et contrôles', () => {
    expect(exportFileName('a<b>c:d"e/f\\g|h?i*j')).toBe('a b c d e f g h i j (Sillon).wav');
    expect(exportFileName('x\u0000y\u001fz\u007f')).toBe('x y z (Sillon).wav');
    expect(exportFileName('line\nbreak\ttab')).toBe('line break tab (Sillon).wav');
  });

  it.each([null, undefined, '', '   ', '\t\n', '...', '///'])('titre vide/inutilisable %j → « Morceau »', (t) => {
    expect(exportFileName(t as string | null | undefined)).toBe('Morceau (Sillon).wav');
  });

  it('non-régression : « . .x » produit un nom commençant par un point (fichier caché)', () => {
    // Les points de tête sont retirés avant le trim final : « . .x » → « .x (Sillon).wav ».
    expect(exportFileName('. .x').startsWith('.')).toBe(false);
  });

  it('point initial retiré (pas de fichier caché), point final sans effet', () => {
    expect(exportFileName('.hidden')).toBe('hidden (Sillon).wav');
    expect(exportFileName('Titre.')).toBe('Titre. (Sillon).wav');
  });

  it('noms réservés Windows : le suffixe évite le nom réservé', () => {
    for (const r of ['CON', 'PRN', 'AUX', 'NUL', 'COM1', 'LPT9']) {
      const base = exportFileName(r).replace(/\.wav$/, '');
      expect(base.toUpperCase()).not.toBe(r);
    }
  });

  it('accents conservés', () => {
    expect(exportFileName('Été à Noël')).toBe('Été à Noël (Sillon).wav');
  });

  it('titre très long : borné à 120 unités + suffixe', () => {
    const name = exportFileName('a'.repeat(500));
    expect(name).toBe('a'.repeat(120) + ' (Sillon).wav');
  });

  it('non-régression : la troncature à 120 unités UTF-16 coupe un emoji (surrogate isolé)', () => {
    const name = exportFileName('a'.repeat(119) + '😀');
    // Attendu : pas de demi-paire de substitution ; observé : '\uD83D' isolé avant le suffixe.
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(name)).toBe(false);
  });

  it('emoji complet conservé quand il tient', () => {
    expect(exportFileName('Fête 🎉')).toBe('Fête 🎉 (Sillon).wav');
  });
});

describe('F18 downloadBlob', () => {
  afterEach(() => vi.restoreAllMocks());

  it('crée un lien temporaire, clique, le retire puis révoque l’URL', async () => {
    const create = vi.fn(() => 'blob:f18');
    const revoke = vi.fn();
    const g = URL as unknown as Record<string, unknown>;
    const prev = { c: g['createObjectURL'], r: g['revokeObjectURL'] };
    g['createObjectURL'] = create;
    g['revokeObjectURL'] = revoke;
    let seen: HTMLAnchorElement | null = null;
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      seen = this;
      expect(this.isConnected).toBe(true);
    });
    try {
      downloadBlob(new Blob(['x']), 'n.wav', document);
      expect(seen!.download).toBe('n.wav');
      expect(seen!.isConnected).toBe(false);
      expect(revoke).not.toHaveBeenCalled();
      // Révocation différée (1 s) pour laisser le téléchargement démarrer.
      await new Promise((r) => setTimeout(r, 1100));
      expect(revoke).toHaveBeenCalledWith('blob:f18');
    } finally {
      g['createObjectURL'] = prev.c;
      g['revokeObjectURL'] = prev.r;
    }
  });
});
