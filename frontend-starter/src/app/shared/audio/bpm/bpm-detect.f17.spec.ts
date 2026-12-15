import { describe, it, expect } from 'vitest';
import { MAX_BPM, MIN_BPM, MIN_CONFIDENCE, centralWindow, detectBpm, foldBpm } from './bpm-detect';

/* F17 — Détection du BPM : tests adverses de detectBpm / foldBpm / centralWindow. */

const SR = 11025; // fréquence du rendu hors ligne du service

function rng(seed = 1): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

type Add = (o: Float32Array, sr: number, t: number, a: number) => void;
/** Kick : sinus 60 Hz amorti. */
const kick: Add = (o, sr, t, a) => {
  const st = Math.round(t * sr);
  const len = Math.round(0.25 * sr);
  for (let i = 0; i < len && st + i < o.length; i++) if (st + i >= 0) o[st + i] += a * Math.sin((2 * Math.PI * 60 * i) / sr) * Math.exp(-i / (0.05 * sr));
};
/** Clic : impulsion décroissante de 10 ms. */
const click: Add = (o, sr, t, a) => {
  const st = Math.round(t * sr);
  const len = Math.round(0.01 * sr);
  for (let i = 0; i < len && st + i < o.length; i++) o[st + i] += a * (1 - i / len);
};

interface GenOpts {
  sr?: number;
  add?: Add;
  amp?: number;
  noise?: number;
  phase?: number;
  start?: number;
  skip?: (k: number) => boolean;
  swing?: number;
  accel?: number;
}
function gen(bpm: number, seconds: number, o: GenOpts = {}): Float32Array {
  const sr = o.sr ?? SR;
  const out = new Float32Array(Math.round(seconds * sr));
  let t = (o.start ?? 0) + (o.phase ?? 0.1);
  let k = 0;
  while (t < seconds - 0.3) {
    const sw = o.swing && k % 2 === 1 ? o.swing : 0;
    if (!o.skip?.(k)) (o.add ?? kick)(out, sr, t + sw, o.amp ?? 1);
    t += 60 / (o.accel ? bpm + o.accel * t : bpm);
    k++;
  }
  if (o.noise) {
    const r = rng(3);
    for (let i = 0; i < out.length; i++) out[i] += (r() * 2 - 1) * o.noise;
  }
  return out;
}

/** Bruit blanc passé dans un passe-bas 1er ordre à 150 Hz (ce que voit detectBpm dans le service). */
function lowpassedNoise(seconds: number, seed: number): Float32Array {
  const r = rng(seed);
  const out = new Float32Array(Math.round(seconds * SR));
  const a = 1 - Math.exp((-2 * Math.PI * 150) / SR);
  let y = 0;
  for (let i = 0; i < out.length; i++) {
    y += a * (r() * 2 - 1 - y);
    out[i] = y;
  }
  return out;
}

function pinkNoise(seconds: number, seed: number): Float32Array {
  const r = rng(seed);
  const out = new Float32Array(Math.round(seconds * SR));
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < out.length; i++) {
    const x = r() * 2 - 1;
    b0 = 0.99886 * b0 + x * 0.0555179;
    b1 = 0.99332 * b1 + x * 0.0750759;
    b2 = 0.969 * b2 + x * 0.153852;
    b3 = 0.8665 * b3 + x * 0.3104856;
    b4 = 0.55 * b4 + x * 0.5329522;
    b5 = -0.7616 * b5 - x * 0.016898;
    out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + x * 0.5362) * 0.11;
    b6 = x * 0.115926;
  }
  return out;
}

const expectBpm = (samples: Float32Array, expected: number, sr = SR, tol = 1) => {
  const r = detectBpm(samples, sr);
  expect(r, `attendu ≈ ${expected} BPM`).not.toBeNull();
  expect(Math.abs(r!.bpm - expected), `obtenu ${r!.bpm}`).toBeLessThanOrEqual(tol);
  expect(r!.confidence).toBeGreaterThanOrEqual(MIN_CONFIDENCE);
  expect(r!.confidence).toBeLessThanOrEqual(1);
  return r!;
};

describe('detectBpm (F17, adverse) — précision', () => {
  for (const bpm of [75, 100, 120, 140, 160, 174, 180]) {
    it(`${bpm} BPM : kicks amortis, clics et kicks + bruit modéré`, () => {
      expectBpm(gen(bpm, 30), bpm);
      expectBpm(gen(bpm, 30, { add: click }), bpm);
      expectBpm(gen(bpm, 30, { noise: 0.2 }), bpm);
    });
  }

  it('60 BPM est replié à 120 (hors de [70, 180], par conception)', () => {
    expectBpm(gen(60, 30), 120);
    expectBpm(gen(60, 30, { add: click }), 120);
  });

  it('résultat arrondi au dixième et dans [70, 180]', () => {
    for (const bpm of [71.3, 99.7, 133.3, 179.4]) {
      const r = detectBpm(gen(bpm, 30), SR)!;
      expect(r.bpm).toBeGreaterThanOrEqual(MIN_BPM);
      expect(r.bpm).toBeLessThanOrEqual(MAX_BPM);
      expect(Math.round(r.bpm * 10) / 10).toBe(r.bpm);
      expect(Math.abs(r.bpm - bpm)).toBeLessThanOrEqual(0.5);
    }
  });

  for (const bpm of [90, 120, 174]) {
    it(`${bpm} BPM : temps manquants (2 mesures puis 1 mesure de silence)`, () => {
      expectBpm(gen(bpm, 30, { skip: (k) => (k >= 16 && k < 24) || (k >= 40 && k < 44) }), bpm);
    });
    it(`${bpm} BPM : longue intro silencieuse (25 s) puis rythme`, () => {
      expectBpm(gen(bpm, 50, { start: 25 }), bpm);
    });
    it(`${bpm} BPM : début décalé (phase 377 ms)`, () => {
      expectBpm(gen(bpm, 30, { phase: 0.377 }), bpm);
    });
  }

  it('swing léger (10–20 ms) à 120 BPM', () => {
    for (const sw of [0.01, 0.02]) expectBpm(gen(120, 30, { swing: sw }), 120);
  });

  it('non-régression : swing très léger (10 ms) à 160 / 174 BPM → tempo divisé par deux (80 / 87)', () => {
    // Les intervalles P±10 ms sortent du lissage ±6 ms de l'histogramme : seul 2P reste net.
    expectBpm(gen(160, 30, { swing: 0.01 }), 160, SR, 2);
    expectBpm(gen(174, 30, { swing: 0.01 }), 174, SR, 2);
  });

  for (const sr of [22050, 44100, 48000]) {
    it(`fréquence d'échantillonnage ${sr} Hz (100 et 174 BPM)`, () => {
      expectBpm(gen(100, 20, { sr }), 100, sr);
      expectBpm(gen(174, 20, { sr, add: click }), 174, sr);
    });
  }

  it('signal long (200 s) : seule la fenêtre centrale de 60 s compte', () => {
    const sig = gen(90, 200);
    const mid = gen(128, 60);
    sig.fill(0, 70 * SR, 130 * SR);
    sig.set(mid, 70 * SR);
    expectBpm(sig, 128);
  });

  it('signaux courts (8 et 10 s)', () => {
    expectBpm(gen(120, 8), 120);
    expectBpm(gen(140, 10), 140);
  });

  it('amplitude très faible (−60 dB, −70 dB) mais non silencieuse', () => {
    expectBpm(gen(120, 30, { amp: 1e-3 }), 120);
    expectBpm(gen(120, 30, { amp: 3e-4 }), 120);
  });

  it('écrêtage : valeurs > 1, puis écrêtage dur à ±1', () => {
    const hot = gen(120, 30, { amp: 5 });
    expectBpm(hot, 120);
    expectBpm(hot.map((v) => Math.max(-1, Math.min(1, v))), 120);
  });

  it('composante continue (offset +0,5)', () => {
    expectBpm(gen(120, 30).map((v) => v + 0.5), 120);
  });
});

describe('detectBpm (F17, adverse) — robustesse', () => {
  it('sampleRate 0, négatif, NaN, Infinity → null', () => {
    const s = gen(120, 10);
    for (const sr of [0, -1, -44100, NaN, Infinity]) expect(detectBpm(s, sr)).toBeNull();
  });

  it('tableau vide, plus court qu’une trame, silence → null', () => {
    expect(detectBpm(new Float32Array(0), SR)).toBeNull();
    expect(detectBpm(new Float32Array(10), SR)).toBeNull();
    expect(detectBpm(new Float32Array(SR * 30), SR)).toBeNull();
    expect(detectBpm(gen(120, 30, { amp: 1e-5 }), SR)).toBeNull();
  });

  it('Infinity / −Infinity / tout NaN : pas d’exception, pas de valeur non finie', () => {
    for (const bad of [Infinity, -Infinity]) {
      const s = gen(120, 30);
      s[150000] = bad;
      const r = detectBpm(s, SR);
      if (r) expect(Number.isFinite(r.bpm) && Number.isFinite(r.confidence)).toBe(true);
    }
    expect(detectBpm(new Float32Array(SR * 10).fill(NaN), SR)).toBeNull();
  });

  it('non-régression : un seul échantillon NaN → résultat publié avec confidence = NaN', () => {
    const s = gen(120, 30);
    s[5000] = NaN;
    const r = detectBpm(s, SR);
    // Attendu : null, ou un résultat dont la confiance est un nombre de [0, 1].
    if (r) {
      expect(Number.isFinite(r.confidence)).toBe(true);
      expect(r.confidence).toBeGreaterThanOrEqual(MIN_CONFIDENCE);
    }
  });

  it('bruit blanc et rose bruts : jamais de confiance ≥ 0,5', () => {
    for (let seed = 1; seed <= 5; seed++) {
      const r = rng(seed);
      const white = new Float32Array(SR * 30);
      for (let i = 0; i < white.length; i++) white[i] = r() * 2 - 1;
      for (const s of [white, pinkNoise(30, seed)]) {
        const res = detectBpm(s, SR);
        if (res) expect(res.confidence).toBeLessThan(0.5);
      }
    }
  });

  it('non-régression : bruit pur passé en passe-bas 150 Hz → un BPM est publié (confiance ≥ 0,2) dans la plupart des cas', () => {
    // Observé : 27 graines sur 30 publient un tempo (confiance 0,20–0,31).
    const published: number[] = [];
    for (let seed = 1; seed <= 10; seed++) {
      const r = detectBpm(lowpassedNoise(60, seed * 7919), SR);
      if (r) published.push(r.bpm);
    }
    expect(published).toEqual([]);
  });

  it('non-régression : sinusoïde continue sans attaque (80 Hz, 11 025 Hz) → BPM publié avec confiance ≈ 1', () => {
    // Le hop de 55 échantillons n'est pas multiple de la période : l'ondulation du RMS crée des « attaques » périodiques.
    const s = new Float32Array(SR * 30);
    for (let i = 0; i < s.length; i++) s[i] = 0.5 * Math.sin((2 * Math.PI * 80 * i) / SR);
    expect(detectBpm(s, SR)).toBeNull();
  });

  it('non-régression : sinusoïdes 40 / 60 / 100 Hz tenues → BPM publiés (109 / 82 / 82)', () => {
    for (const f of [40, 60, 100]) {
      const s = new Float32Array(SR * 30);
      for (let i = 0; i < s.length; i++) s[i] = 0.5 * Math.sin((2 * Math.PI * f * i) / SR);
      expect(detectBpm(s, SR), `${f} Hz`).toBeNull();
    }
  });

  it('tempo instable (accélération 90 → 180 BPM) : pas d’exception, résultat borné ou null', () => {
    const r = detectBpm(gen(90, 60, { accel: 1.5 }), SR);
    if (r) {
      expect(r.bpm).toBeGreaterThanOrEqual(MIN_BPM);
      expect(r.bpm).toBeLessThanOrEqual(MAX_BPM);
      expect(r.confidence).toBeLessThan(0.5);
    }
  });

  it('n’altère pas le tableau d’entrée', () => {
    const s = gen(120, 10);
    const copy = s.slice();
    detectBpm(s, SR);
    expect(s).toEqual(copy);
  });
});

describe('foldBpm / centralWindow (F17, adverse)', () => {
  it('bornes exactes 70 et 180 inchangées ; juste en dehors replié', () => {
    expect(foldBpm(70)).toBe(70);
    expect(foldBpm(180)).toBe(180);
    expect(foldBpm(69.99)).toBeCloseTo(139.98, 6);
    expect(foldBpm(180.01)).toBeCloseTo(90.005, 6);
    expect(foldBpm(35)).toBe(70);
    expect(foldBpm(360)).toBe(180);
    expect(foldBpm(1)).toBe(128);
    expect(foldBpm(1e6)).toBeGreaterThanOrEqual(70);
    expect(foldBpm(1e6)).toBeLessThanOrEqual(180);
    expect(foldBpm(Number.MIN_VALUE)).toBeGreaterThanOrEqual(70);
  });

  it('0, négatifs, Infinity, NaN → NaN (sans boucle infinie)', () => {
    for (const v of [0, -0, -120, -Infinity, Infinity, NaN]) expect(foldBpm(v)).toBeNaN();
  });

  it('centralWindow : renvoie le tableau tel quel s’il est court, sinon les 60 s du centre', () => {
    const short = new Float32Array(100);
    expect(centralWindow(short, 44100)).toBe(short);
    const long = Float32Array.from({ length: 200 }, (_, i) => i);
    const w = centralWindow(long, 1, 60);
    expect(w.length).toBe(60);
    expect(w[0]).toBe(70);
  });
});
