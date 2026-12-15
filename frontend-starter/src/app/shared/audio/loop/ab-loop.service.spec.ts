import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AbLoopService } from './ab-loop.service';
import { PlayerService } from '../../services/player.service';
import { Track } from '../../models/track.model';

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

describe('AbLoopService', () => {
  let player: ReturnType<typeof playerDouble>;
  let loop: AbLoopService;
  const flush = () => TestBed.tick();

  beforeEach(() => {
    player = playerDouble();
    TestBed.configureTestingModule({ providers: [{ provide: PlayerService, useValue: player }] });
    loop = TestBed.inject(AbLoopService);
    flush();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    TestBed.resetTestingModule();
  });

  it('setA/setB au temps courant ou à une valeur, B avant A → inversés, active la boucle', () => {
    player.currentTime.set(72);
    loop.setA();
    loop.setB(30);
    expect(loop.a()).toBe(30);
    expect(loop.b()).toBe(72);
    expect(loop.active()).toBe(true);
    expect(loop.label()).toBe('0:30 → 1:12');
    expect(loop.announcement()).toContain('boucle activée');
  });

  it('revient à A en atteignant B (timeupdate) et sur un seek manuel après B', () => {
    loop.setA(10);
    loop.setB(20);
    flush();
    player.currentTime.set(15);
    flush();
    expect(player.seek).not.toHaveBeenCalled();
    player.currentTime.set(20.1);
    flush();
    expect(player.seek).toHaveBeenLastCalledWith(10);
    player.currentTime.set(80); // seek manuel hors zone
    flush();
    expect(player.seek).toHaveBeenLastCalledWith(10);
    player.seek.mockClear();
    player.currentTime.set(5); // avant A : laissé libre
    flush();
    expect(player.seek).not.toHaveBeenCalled();
  });

  it('désactivée : aucun retour ; toggle sans zone annonce l’erreur', () => {
    loop.toggle();
    expect(loop.active()).toBe(false);
    expect(loop.announcement()).toContain('Définissez');
    loop.setA(10);
    loop.setB(20);
    loop.toggle();
    expect(loop.active()).toBe(false);
    player.currentTime.set(30);
    flush();
    expect(player.seek).not.toHaveBeenCalled();
  });

  it('garde du lecteur : renvoie A seulement si la boucle est active (pas de suivant / fondu)', () => {
    expect(player.guard?.()).toBeNull();
    loop.setA(10);
    loop.setB(20);
    expect(player.guard?.()).toBe(10);
    loop.toggle();
    expect(player.guard?.()).toBeNull();
  });

  it('effacée au changement de morceau', () => {
    loop.setA(10);
    loop.setB(20);
    player.currentTrack.set(tr('b'));
    flush();
    expect(loop.a()).toBeNull();
    expect(loop.b()).toBeNull();
    expect(loop.active()).toBe(false);
  });

  it('clear() efface et annonce', () => {
    loop.setRange(40, 10);
    expect(loop.range()).toEqual({ a: 10, b: 40 });
    loop.clear();
    expect(loop.range()).toBeNull();
    expect(loop.announcement()).toBe('Boucle effacée');
  });

  it('surveillance requestAnimationFrame pendant la lecture (extrapolation du temps)', () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    let t = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => t);
    loop.setA(10);
    loop.setB(20);
    player.currentTime.set(19.9);
    player.isPlaying.set(true);
    flush();
    expect(frames.length).toBeGreaterThan(0);
    const step = () => frames.splice(0).forEach((cb) => cb(t));
    t += 50; // 19.95 < 20
    step();
    expect(player.seek).not.toHaveBeenCalled();
    t += 100; // 20.05 ≥ 20, sans attendre timeupdate
    step();
    expect(player.seek).toHaveBeenCalledWith(10);
  });
});
