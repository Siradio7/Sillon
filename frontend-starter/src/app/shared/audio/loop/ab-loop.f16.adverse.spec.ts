import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AbLoopService } from './ab-loop.service';
import { LOOP_TOLERANCE, MIN_LOOP, clampTime, normalizeLoop, shouldLoopBack } from './ab-loop';
import { PlayerService } from '../../services/player.service';
import { Track } from '../../models/track.model';

/* F16 — tests adverses : logique pure et service de boucle A-B. */

describe('F16 adverse — logique pure', () => {
  it('clampTime : NaN/Infinity/négatif → borné ; durée invalide → 0', () => {
    expect(clampTime(-5, 100)).toBe(0);
    expect(clampTime(NaN, 100)).toBe(0);
    expect(clampTime(Infinity, 100)).toBe(0);
    expect(clampTime(150, 100)).toBe(100);
    expect(clampTime(30, NaN)).toBe(0);
    expect(clampTime(30, 0)).toBe(0);
    expect(clampTime(30, -1)).toBe(0);
  });

  it('normalizeLoop : durée 0, NaN, Infinity ou < MIN_LOOP → null', () => {
    expect(normalizeLoop(1, 2, 0)).toBeNull();
    expect(normalizeLoop(1, 2, NaN)).toBeNull();
    expect(normalizeLoop(1, 2, Infinity)).toBeNull();
    expect(normalizeLoop(0, 0.2, 0.4)).toBeNull();
    expect(normalizeLoop(0, 0.5, MIN_LOOP)).toEqual({ a: 0, b: 0.5 });
  });

  it('A = B → zone de MIN_LOOP ; A/B négatifs bornés ; inversion', () => {
    expect(normalizeLoop(10, 10, 100)).toEqual({ a: 10, b: 10 + MIN_LOOP });
    expect(normalizeLoop(-10, -5, 100)).toEqual({ a: 0, b: MIN_LOOP });
    expect(normalizeLoop(40, 10, 100)).toEqual({ a: 10, b: 40 });
  });

  it('A tout à la fin (durée - 0,1) → A reculé pour garder MIN_LOOP, B = durée', () => {
    const r = normalizeLoop(99.9, 99.9, 100)!;
    expect(r.b).toBe(100);
    expect(r.a).toBeCloseTo(100 - MIN_LOOP, 10);
    expect(r.b - r.a).toBeGreaterThanOrEqual(MIN_LOOP - 1e-9);
  });

  it('zone plus longue que la piste → bornée à [0, durée]', () => {
    expect(normalizeLoop(-50, 500, 100)).toEqual({ a: 0, b: 100 });
    expect(normalizeLoop(200, 300, 100)).toEqual({ a: 100 - MIN_LOOP, b: 100 });
  });

  it('durée qui change (métadonnées tardives) : même A/B, zone recalculée', () => {
    expect(normalizeLoop(30, 60, 40)).toEqual({ a: 30, b: 40 });
    expect(normalizeLoop(30, 60, 100)).toEqual({ a: 30, b: 60 });
  });

  it('non-régression : normalizeLoop(NaN, 30) perd B (zone 0 → 0,5 s au lieu de 0 → 30)', () => {
    // Math.min/Math.max propagent NaN : les deux bornes deviennent 0, la borne valide est perdue.
    expect(normalizeLoop(NaN, 30, 100)).toEqual({ a: 0, b: 30 });
  });

  it('shouldLoopBack : bords et tolérance', () => {
    const r = { a: 10, b: 20 };
    expect(shouldLoopBack(19.99, r)).toBe(false);
    expect(shouldLoopBack(20, r)).toBe(true);
    expect(shouldLoopBack(19.75, r, LOOP_TOLERANCE)).toBe(true);
    expect(shouldLoopBack(19.74, r, LOOP_TOLERANCE)).toBe(false);
    expect(shouldLoopBack(20, r, -5)).toBe(true); // tolérance négative ignorée
    expect(shouldLoopBack(NaN, r)).toBe(false);
    expect(shouldLoopBack(Infinity, r)).toBe(false);
    expect(shouldLoopBack(5, r)).toBe(false); // avant A : libre
  });
});

const tr = (id: string): Track => ({ id, title: id, originalName: `${id}.mp3`, mimeType: 'audio/mpeg', size: 1, createdAt: '' });

function playerDouble() {
  const p = {
    currentTrack: signal<Track | null>(tr('a')),
    currentTime: signal(0),
    duration: signal(100),
    isPlaying: signal(false),
    playbackRate: signal(1),
    guard: null as (() => number | null) | null,
    setLoopGuard: vi.fn((g: (() => number | null) | null) => (p.guard = g)),
    seek: vi.fn((s: number) => p.currentTime.set(s)),
  };
  return p;
}

describe('F16 adverse — AbLoopService', () => {
  let player: ReturnType<typeof playerDouble>;
  let loop: AbLoopService;
  let frames: FrameRequestCallback[];
  let cancel: ReturnType<typeof vi.fn>;
  let clock: number;
  const flush = () => TestBed.tick();
  const step = (ms: number) => {
    clock += ms;
    frames.splice(0).forEach((cb) => cb(clock));
  };

  beforeEach(() => {
    frames = [];
    cancel = vi.fn();
    clock = 1000;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal('cancelAnimationFrame', cancel);
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    player = playerDouble();
    TestBed.configureTestingModule({ providers: [{ provide: PlayerService, useValue: player }] });
    loop = TestBed.inject(AbLoopService);
    flush();
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('setB sans A : B posé, boucle inactive, pas de range ; toggle refusé', () => {
    loop.setB(30);
    expect(loop.b()).toBe(30);
    expect(loop.a()).toBeNull();
    expect(loop.active()).toBe(false);
    expect(loop.range()).toBeNull();
    loop.toggle();
    expect(loop.active()).toBe(false);
    expect(loop.label()).toBe('– → 0:30');
  });

  it('B puis A : zone complète mais la boucle n’est pas activée (asymétrie avec A puis B)', () => {
    loop.setB(30);
    loop.setA(10);
    expect(loop.range()).toEqual({ a: 10, b: 30 });
    expect(loop.active()).toBe(false);
  });

  it('setA après B avec A > B : inversion (A = ancien B, B = nouveau A)', () => {
    loop.setA(10);
    loop.setB(20);
    loop.setA(50);
    expect(loop.range()).toEqual({ a: 20, b: 50 });
    // L'annonce donne la valeur échangée et non l'instant pressé.
    expect(loop.announcement()).toBe('Point A fixé à 0:20');
  });

  it('A = B → B repoussé à A + 0,5 s ; A/B négatifs / NaN bornés à 0', () => {
    loop.setA(10);
    loop.setB(10);
    expect(loop.range()).toEqual({ a: 10, b: 10.5 });
    loop.clear();
    loop.setA(-5);
    loop.setB(NaN);
    expect(loop.range()).toEqual({ a: 0, b: MIN_LOOP });
  });

  it('non-régression : durée encore inconnue (0/NaN) → A et B ramenés à 0 au lieu d’être conservés', () => {
    player.duration.set(NaN);
    loop.setA(30);
    loop.setB(60);
    player.duration.set(100); // métadonnées arrivées
    expect(loop.range()).toEqual({ a: 30, b: 60 });
  });

  it('durée qui change après la pose : zone recalculée, surlignage cohérent', () => {
    player.duration.set(40);
    loop.setA(10);
    loop.setB(35);
    player.duration.set(30);
    expect(loop.range()).toEqual({ a: 10, b: 30 });
  });

  it('toggle sans zone : message répété identique, aucune activation', () => {
    loop.toggle();
    const first = loop.announcement();
    loop.toggle();
    expect(loop.announcement()).toBe(first);
    expect(loop.active()).toBe(false);
  });

  it('toggle activé alors que la tête est après B → retour immédiat à A', () => {
    loop.setA(10);
    loop.setB(20);
    loop.toggle(); // off
    player.currentTime.set(50);
    flush();
    expect(player.seek).not.toHaveBeenCalled();
    loop.toggle(); // on
    expect(player.seek).toHaveBeenCalledWith(10);
  });

  it('seek manuel : avant A libre, dans la zone libre, exactement sur B → A, après B → A', () => {
    loop.setA(10);
    loop.setB(20);
    flush();
    for (const t of [3, 15]) {
      player.currentTime.set(t);
      flush();
    }
    expect(player.seek).not.toHaveBeenCalled();
    player.currentTime.set(20);
    flush();
    expect(player.seek).toHaveBeenCalledTimes(1);
    expect(player.seek).toHaveBeenLastCalledWith(10);
    player.currentTime.set(90);
    flush();
    expect(player.seek).toHaveBeenCalledTimes(2);
  });

  it('plusieurs retours successifs : un seul seek par passage, pas de boucle de seek', () => {
    loop.setA(10);
    loop.setB(20);
    flush();
    for (let i = 0; i < 5; i++) {
      player.currentTime.set(19);
      flush();
      player.currentTime.set(20.1);
      flush();
    }
    expect(player.seek).toHaveBeenCalledTimes(5);
    expect(player.seek.mock.calls.every(([s]) => s === 10)).toBe(true);
  });

  it('pas de double seek : timeupdate puis image rAF au même passage', () => {
    loop.setA(10);
    loop.setB(20);
    player.isPlaying.set(true);
    player.currentTime.set(20.05);
    flush();
    expect(player.seek).toHaveBeenCalledTimes(1);
    step(16);
    expect(player.seek).toHaveBeenCalledTimes(1);
  });

  it('playbackRate 2 : extrapolation rAF ×2 (ni trop tôt ni trop tard)', () => {
    player.playbackRate.set(2);
    loop.setA(10);
    loop.setB(20);
    player.currentTime.set(19);
    player.isPlaying.set(true);
    flush();
    step(400); // 19 + 0,8 = 19,8
    expect(player.seek).not.toHaveBeenCalled();
    step(150); // 19 + 1,1 = 20,1
    expect(player.seek).toHaveBeenCalledWith(10);
  });

  it('playbackRate 0,5 : pas de retour anticipé', () => {
    player.playbackRate.set(0.5);
    loop.setA(10);
    loop.setB(20);
    player.currentTime.set(19.5);
    player.isPlaying.set(true);
    flush();
    // Lecture réelle : un timeupdate arrive au plus tous les ~250 ms (ici, extrapolation depuis 19,5 s).
    step(900); // 19,5 + 0,45
    expect(player.seek).not.toHaveBeenCalled();
    step(200); // 19,5 + 0,55
    expect(player.seek).toHaveBeenCalledWith(10);
  });

  it('pause : rAF arrêté (cancelAnimationFrame, plus d’images demandées)', () => {
    loop.setA(10);
    loop.setB(20);
    player.currentTime.set(12);
    player.isPlaying.set(true);
    flush();
    expect(frames.length).toBeGreaterThan(0);
    player.isPlaying.set(false);
    flush();
    expect(cancel).toHaveBeenCalled();
  });

  it('non-régression : reprise après une pause dans la zone → retour à A immédiat (horodatage périmé)', () => {
    loop.setA(10);
    loop.setB(20);
    player.currentTime.set(15);
    player.isPlaying.set(true);
    flush();
    player.isPlaying.set(false); // pause à 15 s
    flush();
    clock += 10_000; // 10 s de pause : aucun timeupdate
    player.isPlaying.set(true);
    flush();
    step(16); // première image : 15 + 10,016 s extrapolées ≥ 20
    expect(player.seek).not.toHaveBeenCalled();
  });

  it('non-régression : mise en mémoire tampon (lecture bloquée sans timeupdate) → retour à A prématuré', () => {
    loop.setA(10);
    loop.setB(20);
    player.currentTime.set(12);
    player.isPlaying.set(true);
    flush();
    // Réseau lent : l'élément audio reste « en lecture » mais n'avance plus pendant 9 s.
    for (let i = 0; i < 9 * 60; i++) step(1000 / 60);
    expect(player.seek).not.toHaveBeenCalled();
  });

  it('destruction : garde retirée et rAF annulé (pas de fuite)', () => {
    loop.setA(10);
    loop.setB(20);
    player.isPlaying.set(true);
    flush();
    expect(frames.length).toBeGreaterThan(0);
    TestBed.resetTestingModule();
    expect(player.setLoopGuard).toHaveBeenLastCalledWith(null);
    expect(cancel).toHaveBeenCalled();
  });

  it('clear() : garde renvoie null, rAF arrêté', () => {
    loop.setA(10);
    loop.setB(20);
    player.isPlaying.set(true);
    flush();
    expect(player.guard!()).toBe(10);
    loop.clear();
    flush();
    expect(player.guard!()).toBeNull();
    expect(cancel).toHaveBeenCalled();
  });

  it('changement de morceau pendant la boucle puis retour au même : boucle effacée', () => {
    loop.setA(10);
    loop.setB(20);
    player.currentTrack.set(tr('b'));
    flush();
    player.currentTrack.set(tr('a'));
    flush();
    expect(loop.range()).toBeNull();
    expect(loop.active()).toBe(false);
  });

  it('même morceau relancé (même id) : boucle conservée', () => {
    loop.setA(10);
    loop.setB(20);
    player.currentTrack.set(tr('a')); // nouvel objet, même id
    flush();
    expect(loop.range()).toEqual({ a: 10, b: 20 });
  });

  it('déconnexion / reset du lecteur (currentTrack null) : boucle effacée, garde null', () => {
    loop.setA(10);
    loop.setB(20);
    player.currentTrack.set(null);
    player.duration.set(0);
    flush();
    expect(loop.a()).toBeNull();
    expect(player.guard!()).toBeNull();
  });

  it('chargement (durée remise à 0) : garde null, pas de seek', () => {
    loop.setA(10);
    loop.setB(20);
    player.duration.set(0);
    player.currentTime.set(0);
    flush();
    expect(player.guard!()).toBeNull();
    expect(player.seek).not.toHaveBeenCalled();
  });
});
