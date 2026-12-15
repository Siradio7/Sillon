import { describe, expect, it } from 'vitest';
import { encodeWav, encodeWavBytes, floatToInt16, normalizePeak, pcmFromAudioBuffer, WAV_HEADER_BYTES } from './wav-encoder';
import { exportFileName } from './export-file-name';

const str = (v: DataView, o: number, n: number) => String.fromCharCode(...Array.from({ length: n }, (_, i) => v.getUint8(o + i)));

describe('wav-encoder', () => {
  it('écrit un en-tête RIFF/WAVE/fmt/data correct (stéréo 48 kHz)', () => {
    const bytes = encodeWavBytes({ sampleRate: 48000, channels: [new Float32Array(10), new Float32Array(10)] });
    const v = new DataView(bytes);
    expect(bytes.byteLength).toBe(WAV_HEADER_BYTES + 10 * 2 * 2);
    expect(str(v, 0, 4)).toBe('RIFF');
    expect(v.getUint32(4, true)).toBe(36 + 40);
    expect(str(v, 8, 4)).toBe('WAVE');
    expect(str(v, 12, 4)).toBe('fmt ');
    expect(v.getUint32(16, true)).toBe(16);
    expect(v.getUint16(20, true)).toBe(1);
    expect(v.getUint16(22, true)).toBe(2);
    expect(v.getUint32(24, true)).toBe(48000);
    expect(v.getUint32(28, true)).toBe(48000 * 4);
    expect(v.getUint16(32, true)).toBe(4);
    expect(v.getUint16(34, true)).toBe(16);
    expect(str(v, 36, 4)).toBe('data');
    expect(v.getUint32(40, true)).toBe(40);
  });

  it('mono : canaux = 1, blockAlign = 2', () => {
    const v = new DataView(encodeWavBytes({ sampleRate: 44100, channels: [new Float32Array(3)] }));
    expect(v.getUint16(22, true)).toBe(1);
    expect(v.getUint16(32, true)).toBe(2);
    expect(v.getUint32(28, true)).toBe(88200);
  });

  it('convertit -1, 0, 1, borne et arrondit', () => {
    expect(floatToInt16(-1)).toBe(-32768);
    expect(floatToInt16(0)).toBe(0);
    expect(floatToInt16(1)).toBe(32767);
    expect(floatToInt16(2)).toBe(32767);
    expect(floatToInt16(-3)).toBe(-32768);
    expect(floatToInt16(0.5)).toBe(16384); // 16383.5 arrondi
    expect(floatToInt16(Number.NaN)).toBe(0);
  });

  it('entrelace les canaux stéréo en little-endian', () => {
    const l = Float32Array.from([1, 0]);
    const r = Float32Array.from([-1, 0.5]);
    const v = new DataView(encodeWavBytes({ sampleRate: 8000, channels: [l, r] }));
    expect(v.getInt16(44, true)).toBe(32767);
    expect(v.getInt16(46, true)).toBe(-32768);
    expect(v.getInt16(48, true)).toBe(0);
    expect(v.getInt16(50, true)).toBe(16384);
    expect(v.getUint8(44)).toBe(0xff);
    expect(v.getUint8(45)).toBe(0x7f);
  });

  it('refuse des entrées invalides', () => {
    expect(() => encodeWavBytes({ sampleRate: 44100, channels: [] })).toThrow();
    expect(() => encodeWavBytes({ sampleRate: 0, channels: [new Float32Array(1)] })).toThrow();
    expect(() => encodeWavBytes({ sampleRate: 44100, channels: [new Float32Array(1), new Float32Array(2)] })).toThrow();
  });

  it('renvoie un Blob audio/wav de la bonne taille', () => {
    const blob = encodeWav(pcmFromAudioBuffer({ numberOfChannels: 1, sampleRate: 44100, getChannelData: () => new Float32Array(5) }));
    expect(blob.type).toBe('audio/wav');
    expect(blob.size).toBe(54);
  });

  it('normalise seulement au-delà de 0 dBFS', () => {
    const a = Float32Array.from([0.5, -0.9]);
    expect(normalizePeak([a])).toBe(1);
    expect(a[1]).toBeCloseTo(-0.9);
    const b = Float32Array.from([2, -1]);
    const gain = normalizePeak([b]);
    expect(gain).toBeLessThan(1);
    expect(Math.max(...Array.from(b, Math.abs))).toBeLessThanOrEqual(1);
  });

  it('assainit le nom de fichier', () => {
    expect(exportFileName('A/B: "C"?')).toBe('A B C (Sillon).wav');
    expect(exportFileName('  ')).toBe('Morceau (Sillon).wav');
    expect(exportFileName('..cache')).toBe('cache (Sillon).wav');
  });
});
