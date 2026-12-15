import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { PlayerService } from './player.service';
import { AudioEngineService } from '../audio/audio-engine.service';
import { AbLoopService } from '../audio/loop/ab-loop.service';
import { Track } from '../models/track.model';
import { installFakeAudioContext } from '../testing/fake-audio-context';

/*
 * F16 — tests adverses d'intégration : vrai PlayerService + vrai AbLoopService.
 * Même simulation que player.crossfade.spec (currentTime/duration/paused redéfinis).
 */

const t = (id: string): Track => ({
  id,
  title: `Titre ${id}`,
  originalName: `${id}.mp3`,
  mimeType: 'audio/mpeg',
  size: 1000,
  createdAt: '2026-10-01T12:00:00.000Z',
});
const ticks = async (n = 20) => {
  for (let i = 0; i < n; i++) await Promise.resolve();
};

describe('F16 adverse — intégration lecteur + boucle A-B', () => {
  let restoreAudio: () => void;
  let service: PlayerService;
  let engine: AudioEngineService;
  let loop: AbLoopService;
  let httpMock: HttpTestingController;
  const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  const D = (i: 0 | 1) => engine.decks[i];
  const flush = () => TestBed.tick();

  function setPaused(el: HTMLMediaElement, v: boolean): void {
    Object.defineProperty(el, 'paused', { value: v, configurable: true });
  }
  function prime(el: HTMLMediaElement): void {
    Object.defineProperty(el, 'currentTime', { value: 0, writable: true, configurable: true });
    setPaused(el, true);
  }
  function setDur(i: 0 | 1, value: number): void {
    Object.defineProperty(D(i), 'duration', { value, configurable: true });
    D(i).dispatchEvent(new Event('durationchange'));
  }
  function setTime(i: 0 | 1, value: number): void {
    D(i).currentTime = value;
    D(i).dispatchEvent(new Event('timeupdate'));
    flush();
  }
  async function respond(id: string): Promise<void> {
    await ticks();
    httpMock.expectOne(`/api/tracks/${id}/audio`).flush(new Blob([id]));
    await ticks();
  }
  async function playing(ids: string[], cf = 0): Promise<void> {
    service.setCrossfade(cf);
    service.playQueue(ids.map(t), 0);
    await respond(ids[0]);
    setDur(0, 100);
    flush();
  }

  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    // La surveillance image par image n'est pas pilotée ici : seuls timeupdate/ended comptent.
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    restoreAudio = installFakeAudioContext();
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
      setPaused(this, false);
      return Promise.resolve();
    });
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
      setPaused(this, true);
    });
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
    let n = 0;
    URL.createObjectURL = (() => `blob:url-${++n}`) as typeof URL.createObjectURL;
    URL.revokeObjectURL = (() => undefined) as typeof URL.revokeObjectURL;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(PlayerService);
    engine = TestBed.inject(AudioEngineService);
    httpMock = TestBed.inject(HttpTestingController);
    loop = TestBed.inject(AbLoopService);
    prime(D(0));
    prime(D(1));
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    URL.createObjectURL = original.create;
    URL.revokeObjectURL = original.revoke;
    restoreAudio();
    localStorage.clear();
  });

  it('timeupdate après B : la platine revient réellement à A', async () => {
    await playing(['a', 'b']);
    loop.setRange(30, 40);
    setTime(0, 35);
    expect(D(0).currentTime).toBe(35);
    setTime(0, 40.2);
    expect(D(0).currentTime).toBe(30);
    expect(service.currentTime()).toBe(30);
  });

  it('B = fin de piste : ended revient à A sans passer au suivant (même en aléatoire)', async () => {
    await playing(['a', 'b', 'c']);
    service.toggleShuffle();
    loop.setRange(90, 100);
    D(0).dispatchEvent(new Event('ended'));
    await ticks();
    httpMock.expectNone(() => true);
    expect(service.currentTrack()?.id).toBe('a');
    expect(D(0).currentTime).toBe(90);
  });

  it('répétition « une piste » + boucle : ended revient à A, pas à 0', async () => {
    await playing(['a']);
    service.cycleRepeat();
    service.cycleRepeat();
    expect(service.repeat()).toBe('one');
    loop.setRange(50, 100);
    D(0).dispatchEvent(new Event('ended'));
    await ticks();
    expect(D(0).currentTime).toBe(50);
  });

  it('fondu activé + boucle active : aucune piste suivante chargée près de la fin', async () => {
    await playing(['a', 'b'], 4);
    loop.setRange(80, 100);
    for (const s of [91, 95, 96, 99]) {
      D(0).currentTime = s;
      D(0).dispatchEvent(new Event('timeupdate'));
    }
    httpMock.expectNone('/api/tracks/b/audio');
    expect(service.crossfading()).toBe(false);
  });

  it('boucle désactivée (toggle) : le fondu / suivant reprend ; clear() retire la garde', async () => {
    await playing(['a', 'b'], 4);
    loop.setRange(80, 100);
    loop.toggle(); // off
    D(0).currentTime = 91;
    D(0).dispatchEvent(new Event('timeupdate'));
    httpMock.expectOne('/api/tracks/b/audio');
  });

  it('clear() puis ended : passage au suivant', async () => {
    await playing(['a', 'b']);
    loop.setRange(90, 100);
    loop.clear();
    D(0).dispatchEvent(new Event('ended'));
    await respond('b');
    expect(service.currentTrack()?.id).toBe('b');
  });

  it('next() pendant la boucle : boucle effacée sur le nouveau morceau', async () => {
    await playing(['a', 'b']);
    loop.setRange(10, 20);
    service.next();
    flush();
    await respond('b');
    flush();
    expect(loop.range()).toBeNull();
    expect(loop.active()).toBe(false);
  });

  it('playTrack du même morceau (même id) : boucle conservée et toujours effective', async () => {
    await playing(['a', 'b']);
    loop.setRange(10, 20);
    service.playTrack(t('a'));
    flush();
    await respond('a');
    setDur(0, 100);
    flush();
    expect(loop.range()).toEqual({ a: 10, b: 20 });
    setTime(0, 21);
    expect(D(0).currentTime).toBe(10);
  });

  it('reset() du lecteur (déconnexion) : boucle effacée, garde neutre', async () => {
    await playing(['a', 'b']);
    loop.setRange(10, 20);
    service.reset();
    flush();
    expect(loop.range()).toBeNull();
    expect(loop.active()).toBe(false);
  });
});
