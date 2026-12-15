/** Bornes du tempo renvoyé (BPM) : les résultats sont ramenés dans cet intervalle par doublage / division par 2. */
export const MIN_BPM = 70;
export const MAX_BPM = 180;
/** Durée maximale analysée (secondes), prise au centre du morceau. */
export const MAX_ANALYSIS_SECONDS = 60;
/** Confiance minimale pour publier un tempo. */
export const MIN_CONFIDENCE = 0.2;

/** Tempo estimé. */
export interface BpmResult {
  /** Tempo en BPM, arrondi au dixième. */
  bpm: number;
  /** Confiance dans [0, 1] (part des intervalles entre pics expliqués par ce tempo). */
  confidence: number;
}

interface Peak {
  time: number;
  strength: number;
}

const HOP_SECONDS = 0.005;
/** Fenêtre RMS (40 ms, glissante par pas de 5 ms) : couvre plusieurs périodes d'une note grave tenue, donc pas de fausses attaques. */
const WINDOW_SECONDS = 0.05;
/** Une attaque doit faire monter l'énergie d'au moins 4 % du RMS maximal (une ondulation résiduelle n'est pas une attaque). */
const MIN_ONSET_RATIO = 0.05;
const REFRACTORY_SECONDS = 0.1;
const NEIGHBOURS = 10;
const MIN_PEAKS = 8;
const SILENCE_RMS = 1e-4;
const MULTIPLES = 4;

/** Ramène un tempo dans [MIN_BPM, MAX_BPM] par doublage / division par 2. */
export function foldBpm(bpm: number): number {
  if (!Number.isFinite(bpm) || bpm <= 0) return NaN;
  let t = bpm;
  while (t < MIN_BPM) t *= 2;
  while (t > MAX_BPM) t /= 2;
  return t;
}

/** Fenêtre centrale d'au plus `maxSeconds` secondes. */
export function centralWindow(samples: Float32Array, sampleRate: number, maxSeconds = MAX_ANALYSIS_SECONDS): Float32Array {
  const max = Math.floor(maxSeconds * sampleRate);
  if (samples.length <= max) return samples;
  const start = Math.floor((samples.length - max) / 2);
  return samples.subarray(start, start + max);
}

/** Courbe d'attaque : augmentation positive de l'énergie RMS (fenêtre glissante `win`, pas de `hop` échantillons). */
function onsetCurve(samples: Float32Array, hop: number, win: number): { onset: Float32Array; maxRms: number } {
  // Somme cumulée des carrés ; échantillons non finis (NaN, ±Infinity) comptés comme silence.
  const cum = new Float64Array(samples.length + 1);
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    cum[i + 1] = cum[i] + (Number.isFinite(v) ? v * v : 0);
  }
  const frames = Math.max(0, Math.floor((samples.length - win) / hop) + 1);
  const rms = new Float32Array(frames);
  let maxRms = 0;
  for (let f = 0; f < frames; f++) {
    const a = f * hop;
    rms[f] = Math.sqrt(Math.max(0, cum[a + win] - cum[a]) / win);
    if (rms[f] > maxRms) maxRms = rms[f];
  }
  const onset = new Float32Array(frames);
  for (let f = 1; f < frames; f++) onset[f] = Math.max(0, rms[f] - rms[f - 1]);
  return { onset, maxRms };
}

/** Pics : maxima locaux (période réfractaire) au-dessus d'un seuil adaptatif (moyenne locale ±1 s). */
function pickPeaks(onset: Float32Array, frameRate: number, minOnset: number): Peak[] {
  const n = onset.length;
  const refractory = Math.max(1, Math.round(REFRACTORY_SECONDS * frameRate));
  const half = Math.round(frameRate);
  let globalMax = 0;
  for (const v of onset) if (v > globalMax) globalMax = v;
  if (globalMax <= minOnset) return [];
  // Moyenne glissante par somme cumulée.
  const cum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) cum[i + 1] = cum[i] + onset[i];
  const peaks: Peak[] = [];
  let last = -Infinity;
  for (let i = 1; i < n - 1; i++) {
    const v = onset[i];
    if (v < onset[i - 1] || v < onset[i + 1]) continue;
    const a = Math.max(0, i - half);
    const b = Math.min(n, i + half + 1);
    const threshold = 1.5 * ((cum[b] - cum[a]) / (b - a)) + 0.1 * globalMax;
    if (v <= threshold || v <= minOnset) continue;
    // Plus haut point dans la période réfractaire.
    let isMax = true;
    for (let j = Math.max(0, i - refractory); j <= Math.min(n - 1, i + refractory); j++) {
      if (onset[j] > v || (onset[j] === v && j < i)) {
        isMax = false;
        break;
      }
    }
    if (!isMax || i - last < refractory) continue;
    // Interpolation parabolique pour une position sous la fenêtre.
    const l = onset[i - 1];
    const r = onset[i + 1];
    const den = l - 2 * v + r;
    const offset = den !== 0 ? (0.5 * (l - r)) / den : 0;
    peaks.push({ time: (i + offset) / frameRate, strength: v / globalMax });
    last = i;
  }
  return peaks;
}

/**
 * Estime le tempo d'un signal mono déjà filtré (passe-bas).
 * Renvoie null si silence, trop peu de pics ou confiance trop faible.
 *
 * 1. Courbe d'attaque (hausse d'énergie par fenêtres de 5 ms) ; 2. pics (seuil adaptatif, période réfractaire de 100 ms) ;
 * 3. histogramme (1 ms) des intervalles entre chaque pic et ses 10 suivants, pondérés par la force des deux pics ;
 * 4. chaque tempo candidat de [70, 360] est noté par ses multiples (P, 2P, 3P, 4P), moins les intervalles à mi-période
 * (qui trahissent un tempo double) ; 5. affinage, puis repli dans [70, 180] par moyenne des intervalles proches des multiples du meilleur candidat.
 */
export function detectBpm(input: Float32Array, sampleRate: number): BpmResult | null {
  if (!(sampleRate > 0) || input.length === 0) return null;
  const samples = centralWindow(input, sampleRate);
  const hop = Math.max(1, Math.round(HOP_SECONDS * sampleRate));
  const frameRate = sampleRate / hop;
  const win = Math.min(samples.length, Math.max(hop, Math.round(WINDOW_SECONDS * sampleRate)));
  const { onset, maxRms } = onsetCurve(samples, hop, win);
  if (maxRms < SILENCE_RMS) return null;
  const peaks = pickPeaks(onset, frameRate, MIN_ONSET_RATIO * maxRms);
  if (peaks.length < MIN_PEAKS) return null;

  // Paires (intervalle, poids).
  const maxInterval = (MULTIPLES * 60) / MIN_BPM + 0.1;
  const intervals: number[] = [];
  const weights: number[] = [];
  for (let i = 0; i < peaks.length; i++) {
    for (let j = i + 1; j <= i + NEIGHBOURS && j < peaks.length; j++) {
      const d = peaks[j].time - peaks[i].time;
      if (d > maxInterval) break;
      intervals.push(d);
      weights.push(peaks[i].strength * peaks[j].strength);
    }
  }
  // Histogramme lissé (bacs de 1 ms, noyau triangulaire ±6 ms) : regroupe les intervalles proches.
  const bins = Math.ceil(maxInterval * 1000) + 1;
  const hist = new Float64Array(bins);
  const spread = 6;
  for (let k = 0; k < intervals.length; k++) {
    const c = Math.round(intervals[k] * 1000);
    for (let o = -spread; o <= spread; o++) {
      const b = c + o;
      if (b >= 0 && b < bins) hist[b] += weights[k] * (1 - Math.abs(o) / (spread + 1));
    }
  }
  // Masse de l'histogramme autour d'un intervalle (±3 %, au moins ±6 ms) : un léger swing (un temps sur deux
  // en retard) répartit les intervalles de part et d'autre de la période, leur somme reste attribuée au bon tempo.
  const at = (seconds: number) => {
    const c = Math.round(seconds * 1000);
    const tol = Math.max(6, Math.round(seconds * 30));
    let sum = 0;
    for (let b = Math.max(0, c - tol); b <= Math.min(bins - 1, c + tol); b++) sum += hist[b];
    return sum;
  };
  const tolerance = (m: number, p: number) => 0.03 * m * p + 0.008;

  let best = NaN;
  let bestScore = 0;
  for (let t = MIN_BPM; t <= 2 * MAX_BPM; t += 0.25) {
    const p = 60 / t;
    let score = 0;
    for (let m = 1; m <= MULTIPLES; m++) score += at(m * p) / m;
    score -= 0.5 * (at(0.5 * p) + at(1.5 * p) / 1.5);
    if (score > bestScore) {
      bestScore = score;
      best = t;
    }
  }
  if (!(bestScore > 0)) return null;

  // Affinage + confiance.
  const p0 = 60 / best;
  let sumP = 0;
  let sumW = 0;
  let total = 0;
  for (let k = 0; k < intervals.length; k++) {
    const d = intervals[k];
    if (d > MULTIPLES * p0 * 1.04) continue;
    total += weights[k];
    const m = Math.round(d / p0);
    if (m >= 1 && Math.abs(d - m * p0) <= tolerance(m, p0)) {
      sumP += (d / m) * weights[k] * m;
      sumW += weights[k] * m;
    }
  }
  if (sumW === 0 || total === 0) return null;
  // Pondéré par m : les grands intervalles mesurent la période plus précisément.
  const period = sumP / sumW;
  const bpm = Math.round(foldBpm(60 / period) * 10) / 10;
  let explained = 0;
  for (let k = 0; k < intervals.length; k++) {
    const d = intervals[k];
    if (d > MULTIPLES * p0 * 1.04) continue;
    const m = Math.round(d / period);
    if (m >= 1 && Math.abs(d - m * period) <= tolerance(m, period)) explained += weights[k];
  }
  const confidence = Math.round(Math.min(1, explained / total) * 100) / 100;
  if (!Number.isFinite(bpm) || !Number.isFinite(confidence) || confidence < MIN_CONFIDENCE) return null;
  return { bpm, confidence };
}
