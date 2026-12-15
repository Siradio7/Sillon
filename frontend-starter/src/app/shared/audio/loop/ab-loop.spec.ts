import { describe, it, expect } from 'vitest';
import { LOOP_TOLERANCE, MIN_LOOP, clampTime, normalizeLoop, shouldLoopBack } from './ab-loop';

describe('ab-loop (logique pure)', () => {
  it('inverse A et B si B précède A', () => {
    expect(normalizeLoop(30, 10, 100)).toEqual({ a: 10, b: 30 });
  });
  it('borne dans [0, durée]', () => {
    expect(normalizeLoop(-5, 150, 100)).toEqual({ a: 0, b: 100 });
    expect(clampTime(Number.NaN, 100)).toBe(0);
    expect(clampTime(5, Number.NaN)).toBe(0);
  });
  it('impose la durée minimale (B repoussé, ou A reculé en fin de piste)', () => {
    expect(normalizeLoop(10, 10.1, 100)).toEqual({ a: 10, b: 10 + MIN_LOOP });
    expect(normalizeLoop(99.9, 100, 100)).toEqual({ a: 100 - MIN_LOOP, b: 100 });
  });
  it('null si la durée est inconnue ou trop courte', () => {
    expect(normalizeLoop(0, 1, 0)).toBeNull();
    expect(normalizeLoop(0, 1, 0.2)).toBeNull();
  });
  it('décision de retour à A, avec tolérance', () => {
    const r = { a: 10, b: 20 };
    expect(shouldLoopBack(15, r)).toBe(false);
    expect(shouldLoopBack(20, r)).toBe(true);
    expect(shouldLoopBack(25, r)).toBe(true);
    expect(shouldLoopBack(19.8, r)).toBe(false);
    expect(shouldLoopBack(19.8, r, LOOP_TOLERANCE)).toBe(true);
    expect(shouldLoopBack(19.7, r, LOOP_TOLERANCE)).toBe(false);
    expect(shouldLoopBack(5, r, LOOP_TOLERANCE)).toBe(false);
  });
});
