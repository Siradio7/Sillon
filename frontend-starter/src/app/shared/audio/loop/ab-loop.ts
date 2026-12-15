/** Logique pure de la boucle A-B (F16). */

/** Durée minimale d'une boucle, en secondes. */
export const MIN_LOOP = 0.5;
/** Tolérance d'anticipation de B (timeupdate n'arrive qu'environ toutes les 250 ms). */
export const LOOP_TOLERANCE = 0.25;

export interface LoopRange {
  readonly a: number;
  readonly b: number;
}

/** Borne t dans [0, duration] (0 si t n'est pas fini). */
export function clampTime(t: number, duration: number): number {
  const max = Number.isFinite(duration) && duration > 0 ? duration : 0;
  return Math.min(max, Math.max(0, Number.isFinite(t) ? t : 0));
}

/**
 * Normalise une zone : bornes ramenées dans [0, durée], A et B inversés si B précède A,
 * durée minimale MIN_LOOP (B repoussé, ou A reculé en fin de piste). Null si impossible.
 */
export function normalizeLoop(a: number, b: number, duration: number): LoopRange | null {
  if (!(Number.isFinite(duration) && duration >= MIN_LOOP)) return null;
  // Une borne non finie vaut 0 (la borne valide est conservée).
  const fa = Number.isFinite(a) ? a : 0;
  const fb = Number.isFinite(b) ? b : 0;
  let lo = clampTime(Math.min(fa, fb), duration);
  let hi = clampTime(Math.max(fa, fb), duration);
  if (hi - lo < MIN_LOOP) {
    hi = lo + MIN_LOOP;
    if (hi > duration) {
      hi = duration;
      lo = duration - MIN_LOOP;
    }
  }
  return { a: lo, b: hi };
}

/**
 * Faut-il revenir à A à l'instant t ?
 * - au-delà de B (avec tolérance : on anticipe si le prochain timeupdate dépasserait B) ;
 * `tolerance` = 0 pour une surveillance image par image.
 */
export function shouldLoopBack(t: number, range: LoopRange, tolerance = 0): boolean {
  return Number.isFinite(t) && t >= range.b - Math.max(0, tolerance);
}
