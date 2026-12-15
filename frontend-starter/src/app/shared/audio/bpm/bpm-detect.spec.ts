import { describe, it, expect } from 'vitest';
import { centralWindow, detectBpm, foldBpm } from './bpm-detect';

const SR = 22050;

/** Générateur pseudo-aléatoire déterministe. */
function rng(seed = 1): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Ajoute un kick (sinus 60 Hz amorti) à l'instant t. */
function addKick(out: Float32Array, t: number, amp = 1): void {
  const start = Math.round(t * SR);
  const len = Math.round(0.25 * SR);
  for (let i = 0; i < len && start + i < out.length; i++) {
    out[start + i] += amp * Math.sin((2 * Math.PI * 60 * i) / SR) * Math.exp(-i / (0.05 * SR));
  }
}

/** Ajoute un clic bref (impulsion décroissante) à l'instant t. */
function addClick(out: Float32Array, t: number, amp = 1): void {
  const start = Math.round(t * SR);
  const len = Math.round(0.01 * SR);
  for (let i = 0; i < len && start + i < out.length; i++) out[start + i] += amp * (1 - i / len);
}

function beats(bpm: number, seconds: number, add: (o: Float32Array, t: number, a?: number) => void, noise = 0): Float32Array {
  const out = new Float32Array(Math.round(seconds * SR));
  for (let t = 0.1; t < seconds - 0.3; t += 60 / bpm) add(out, t);
  if (noise > 0) {
    const r = rng(7);
    for (let i = 0; i < out.length; i++) out[i] += (r() * 2 - 1) * noise;
  }
  return out;
}

describe('detectBpm', () => {
  for (const bpm of [120, 90, 128, 174]) {
    it(`retrouve ${bpm} BPM sur des kicks sinusoïdaux amortis (± 2)`, () => {
      const r = detectBpm(beats(bpm, 30, addKick), SR);
      expect(r).not.toBeNull();
      expect(Math.abs(r!.bpm - bpm)).toBeLessThanOrEqual(2);
      expect(r!.confidence).toBeGreaterThan(0.5);
    });
    it(`retrouve ${bpm} BPM sur des clics (± 2)`, () => {
      const r = detectBpm(beats(bpm, 30, addClick, 0.01), SR);
      expect(r).not.toBeNull();
      expect(Math.abs(r!.bpm - bpm)).toBeLessThanOrEqual(2);
    });
  }

  it('reste au tempo principal avec des doubles croches plus faibles', () => {
    const out = beats(120, 30, addKick);
    for (let t = 0.1; t < 29.5; t += 60 / 120 / 4) addClick(out, t, 0.25);
    const r = detectBpm(out, SR);
    expect(r).not.toBeNull();
    expect(Math.abs(r!.bpm - 120)).toBeLessThanOrEqual(2);
  });

  it('ramène un tempo lent (50 BPM) dans [70, 180]', () => {
    const r = detectBpm(beats(50, 40, addKick), SR);
    expect(r).not.toBeNull();
    expect(Math.abs(r!.bpm - 100)).toBeLessThanOrEqual(2);
  });

  it('ramène un tempo rapide (220 BPM) dans [70, 180]', () => {
    const r = detectBpm(beats(220, 30, addKick), SR);
    expect(r).not.toBeNull();
    expect(Math.abs(r!.bpm - 110)).toBeLessThanOrEqual(2);
  });

  it('renvoie null sur du silence', () => {
    expect(detectBpm(new Float32Array(SR * 10), SR)).toBeNull();
  });

  it('renvoie null ou une confiance faible sur du bruit blanc', () => {
    const r = rng(3);
    const noise = new Float32Array(SR * 20).map(() => r() * 2 - 1);
    const res = detectBpm(noise, SR);
    expect(res === null || res.confidence < 0.4).toBe(true);
  });

  it('renvoie null avec trop peu de pics', () => {
    expect(detectBpm(beats(120, 2, addKick), SR)).toBeNull();
  });

  it('analyse au plus 60 s centrales', () => {
    const s = new Float32Array(SR * 100);
    const w = centralWindow(s, SR);
    expect(w.length).toBe(SR * 60);
    expect(w.byteOffset).toBe(SR * 20 * 4);
  });

  it('foldBpm double ou divise par 2', () => {
    expect(foldBpm(60)).toBe(120);
    expect(foldBpm(240)).toBe(120);
    expect(foldBpm(150)).toBe(150);
  });
});
