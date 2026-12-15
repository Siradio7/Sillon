import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { CROSSFADE_STEP, MAX_CROSSFADE, PlayerService } from './player.service';
import { AudioEngineService } from '../audio/audio-engine.service';
import { Track } from '../models/track.model';
import { FakeAudioContext, FakeAudioParam, FakeGainNode, installFakeAudioContext } from '../testing/fake-audio-context';

/*
 * F15 — fondu enchaîné entre les morceaux.
 * Le temps est simulé : currentTime/duration/paused sont redéfinis sur les éléments audio,
 * la minuterie de fin de fondu est contrôlée par des faux setTimeout, et les attentes
 * asynchrones (démarrage du moteur) passent par des micro-tâches.
 */

const t = (id: string): Track => ({
  id,
  title: `Titre ${id}`,
  originalName: `${id}.mp3`,
  mimeType: 'audio/mpeg',
  size: 1000,
  createdAt: '2026-10-01T12:00:00.000Z',
});

/** Laisse passer les micro-tâches (ensureStarted, promesses de play()). */
const ticks = async (n = 20) => {
  for (let i = 0; i < n; i++) await Promise.resolve();
};

type Curve = { values: Float32Array; start: number; duration: number };

describe('PlayerService — F15 fondu enchaîné', () => {
  let restoreAudio: () => void;
  let service: PlayerService;
  let engine: AudioEngineService;
  let httpMock: HttpTestingController;
  let playSpy: ReturnType<typeof vi.fn>;
  let pauseSpy: ReturnType<typeof vi.fn>;
  let loadSpy: ReturnType<typeof vi.fn>;
  let createUrl: ReturnType<typeof vi.fn>;
  let revokeUrl: ReturnType<typeof vi.fn>;
  let urlCounter: number;
  const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };

  const D = (i: 0 | 1) => engine.decks[i];
  const gain = (i: 0 | 1) => engine.deckGain(i) as unknown as FakeGainNode;
  const param = (i: 0 | 1) => gain(i).gain as FakeAudioParam;
  const ctx = () => engine.context as unknown as FakeAudioContext;
  const curves = (i: 0 | 1): Curve[] =>
    param(i)
      .calls.filter((c) => c.method === 'setValueCurveAtTime')
      .map((c) => ({ values: c.args[0] as Float32Array, start: c.args[1] as number, duration: c.args[2] as number }));
  const methods = (i: 0 | 1) => param(i).calls.map((c) => c.method);
  const playedOn = (el: HTMLMediaElement) => playSpy.mock.contexts.filter((c) => c === el).length;
  const pausedOn = (el: HTMLMediaElement) => pauseSpy.mock.contexts.filter((c) => c === el).length;
  const loadedOn = (el: HTMLMediaElement) => loadSpy.mock.contexts.filter((c) => c === el).length;

  function setPaused(el: HTMLMediaElement, v: boolean): void {
    Object.defineProperty(el, 'paused', { value: v, configurable: true });
  }

  /** Rend currentTime inscriptible et met l'élément en pause (état initial). */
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
  }

  /** Répond à la requête de chargement normal (après démarrage du moteur). */
  async function respond(id: string, blob: Blob = new Blob([id])): Promise<void> {
    await ticks();
    httpMock.expectOne(`/api/tracks/${id}/audio`).flush(blob);
    await ticks();
  }

  /** Lance la file avec le fondu donné ; piste de départ jouée sur la platine 0, durée 100 s. */
  async function playing(ids: string[], cf = 4, start = 0): Promise<void> {
    service.setCrossfade(cf);
    service.playQueue(ids.map(t), start);
    await respond(ids[start]);
    setDur(0, 100);
  }

  /** Atteint la fenêtre de préchargement (91 s sur 100 → 9 s restantes) et renvoie la requête. */
  function reachPreload(id: string, deck: 0 | 1 = 0): TestRequest {
    setTime(deck, 91);
    return httpMock.expectOne(`/api/tracks/${id}/audio`);
  }

  /** Précharge la piste id (réponse reçue, durée 200 s sur la platine inactive). */
  function preload(id: string, blob: Blob = new Blob([id]), deck: 0 | 1 = 0): void {
    reachPreload(id, deck).flush(blob);
    setDur(deck === 0 ? 1 : 0, 200);
  }

  /** Démarre le fondu (96 s sur 100 → 4 s restantes). */
  function startFade(deck: 0 | 1 = 0): void {
    setTime(deck, 96);
  }

  function recreateService(): void {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(PlayerService);
    engine = TestBed.inject(AudioEngineService);
    httpMock = TestBed.inject(HttpTestingController);
  }

  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    restoreAudio = installFakeAudioContext();
    playSpy = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
      setPaused(this, false);
      return Promise.resolve();
    }) as unknown as ReturnType<typeof vi.fn>;
    pauseSpy = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
      setPaused(this, true);
    }) as unknown as ReturnType<typeof vi.fn>;
    loadSpy = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined) as unknown as ReturnType<
      typeof vi.fn
    >;
    urlCounter = 0;
    createUrl = vi.fn(() => `blob:url-${++urlCounter}`);
    revokeUrl = vi.fn();
    URL.createObjectURL = createUrl as unknown as typeof URL.createObjectURL;
    URL.revokeObjectURL = revokeUrl as unknown as typeof URL.revokeObjectURL;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);

    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(PlayerService);
    engine = TestBed.inject(AudioEngineService);
    httpMock = TestBed.inject(HttpTestingController);
    prime(D(0));
    prime(D(1));
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
    vi.restoreAllMocks();
    URL.createObjectURL = original.create;
    URL.revokeObjectURL = original.revoke;
    restoreAudio();
    localStorage.clear();
  });

  // ---------------------------------------------------------------- réglage
  describe('réglage crossfade', () => {
    it('constantes : max 12 s, pas 0,5 s ; défaut 0 et crossfading false', () => {
      expect(MAX_CROSSFADE).toBe(12);
      expect(CROSSFADE_STEP).toBe(0.5);
      expect(service.crossfade()).toBe(0);
      expect(service.crossfading()).toBe(false);
    });

    it('borne, arrondit au pas et convertit NaN/Infinity en 0', () => {
      const cases: [number, number][] = [
        [4, 4],
        [4.5, 4.5],
        [4.3, 4.5],
        [4.2, 4],
        [-1, 0],
        [20, 12],
        [12, 12],
        [0.2, 0],
        [NaN, 0],
        [Infinity, 0],
      ];
      for (const [input, expected] of cases) {
        service.setCrossfade(input);
        expect(service.crossfade(), `setCrossfade(${input})`).toBe(expected);
      }
    });

    it("persiste dans localStorage sous 'gpc_crossfade' et relit la valeur", () => {
      service.setCrossfade(6.5);
      expect(localStorage.getItem('gpc_crossfade')).toBe('6.5');
      recreateService();
      expect(service.crossfade()).toBe(6.5);
    });

    it('valeur stockée validée (invalide → 0, hors bornes → bornée, hors pas → arrondie)', () => {
      const cases: [string, number][] = [
        ['abc', 0],
        ['', 0],
        ['   ', 0],
        ['NaN', 0],
        ['-5', 0],
        ['99', 12],
        ['3.7', 3.5],
        ['8', 8],
      ];
      for (const [raw, expected] of cases) {
        localStorage.setItem('gpc_crossfade', raw);
        recreateService();
        expect(service.crossfade(), `stocké « ${raw} »`).toBe(expected);
      }
    });

    it('localStorage qui lève : valeurs par défaut, setCrossfade ne lève pas', () => {
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('SecurityError');
      });
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('QuotaExceededError');
      });
      recreateService();
      expect(service.crossfade()).toBe(0);
      expect(() => service.setCrossfade(3)).not.toThrow();
      expect(service.crossfade()).toBe(3);
    });

    it('crossfade et crossfading sont en lecture seule', () => {
      expect((service.crossfade as unknown as { set?: unknown }).set).toBeUndefined();
      expect((service.crossfading as unknown as { set?: unknown }).set).toBeUndefined();
    });
  });

  // ---------------------------------------------------------------- désactivé
  describe('crossfade 0 : comportement inchangé', () => {
    it('aucun préchargement, aucune requête supplémentaire, platine 1 intacte, ended → load', async () => {
      await playing(['a', 'b'], 0);
      for (const s of [80, 91, 96, 99.5]) setTime(0, s);
      httpMock.expectNone('/api/tracks/b/audio');
      expect(service.currentTime()).toBe(99.5);
      expect(D(1).hasAttribute('src')).toBe(false);
      expect(playedOn(D(1))).toBe(0);
      expect(curves(0)).toEqual([]);
      expect(curves(1)).toEqual([]);
      D(0).dispatchEvent(new Event('ended'));
      await respond('b');
      expect(service.currentTrack()?.id).toBe('b');
      expect(D(0).src).toBe('blob:url-2');
      expect(playedOn(D(1))).toBe(0);
      expect(service.crossfading()).toBe(false);
    });

    it('setCrossfade(0) pendant un préchargement l’annule et nettoie la platine inactive', async () => {
      await playing(['a', 'b']);
      const req = reachPreload('b');
      service.setCrossfade(0);
      expect(req.cancelled).toBe(true);
      setTime(0, 92);
      httpMock.expectNone('/api/tracks/b/audio');
    });
  });

  // ---------------------------------------------------------------- préchargement
  describe('préchargement', () => {
    it('ne démarre pas avant crossfade + 5 s restantes', async () => {
      await playing(['a', 'b']);
      setTime(0, 90.5); // 9,5 s restantes > 9
      httpMock.expectNone('/api/tracks/b/audio');
      setTime(0, 91); // 9 s ≤ 9
      httpMock.expectOne('/api/tracks/b/audio');
    });

    it('une seule requête malgré plusieurs timeupdate ; platine inactive en pause, currentTime 0, vitesse/hauteur', async () => {
      service.setPlaybackRate(1.25);
      service.setPreservePitch(false);
      await playing(['a', 'b']);
      pauseSpy.mockClear();
      setTime(0, 89); // 11 s / 1,25 = 8,8 s restantes ≤ 9
      setTime(0, 89.2);
      setTime(0, 89.4);
      const req = httpMock.expectOne('/api/tracks/b/audio');
      expect(req.request.responseType).toBe('blob');
      D(1).currentTime = 33;
      req.flush(new Blob(['b']));
      expect(D(1).src).toBe('blob:url-2');
      expect(D(1).paused).toBe(true);
      expect(pausedOn(D(1))).toBeGreaterThan(0);
      expect(D(1).currentTime).toBe(0);
      expect(D(1).playbackRate).toBe(1.25);
      expect(D(1).defaultPlaybackRate).toBe(1.25);
      expect(D(1).preservesPitch).toBe(false);
      expect(playedOn(D(1))).toBe(0);
      // la piste visible ne change pas
      expect(service.currentTrack()?.id).toBe('a');
      expect(service.crossfading()).toBe(false);
      setTime(0, 90);
      httpMock.expectNone('/api/tracks/b/audio');
    });

    it('le temps restant est divisé par la vitesse de lecture', async () => {
      service.setPlaybackRate(1.5);
      await playing(['a', 'b']);
      setTime(0, 85); // 15 / 1,5 = 10 s > 9
      httpMock.expectNone('/api/tracks/b/audio');
      setTime(0, 87); // 13 / 1,5 = 8,67 s
      httpMock.expectOne('/api/tracks/b/audio');
    });

    it('rien en pause, ni en fin de file sans répétition', async () => {
      await playing(['a', 'b']);
      service.togglePlay(); // pause
      setTime(0, 95);
      httpMock.expectNone('/api/tracks/b/audio');

      service.playQueue([t('x')], 0);
      await respond('x');
      setDur(0, 100);
      setTime(0, 97);
      httpMock.expectNone('/api/tracks/x/audio');
    });

    it('repeat all en fin de file : précharge la première piste', async () => {
      await playing(['a', 'b'], 4, 1);
      service.cycleRepeat(); // all
      preload('a');
      startFade();
      expect(service.currentIndex()).toBe(0);
      expect(service.currentTrack()?.id).toBe('a');
    });

    it('aléatoire : précharge la piste tirée et fond vers elle', async () => {
      await playing(['a', 'b', 'c', 'd']);
      service.toggleShuffle();
      vi.spyOn(Math, 'random').mockReturnValue(0.99); // r = 2 → 3
      preload('d');
      startFade();
      expect(service.currentIndex()).toBe(3);
      expect(service.currentTrack()?.id).toBe('d');
    });

    it('aléatoire sans fondu (téléchargement en retard) : ended enchaîne sur la piste préchargée', async () => {
      await playing(['a', 'b', 'c', 'd']);
      service.toggleShuffle();
      const rnd = vi.spyOn(Math, 'random').mockReturnValue(0.99);
      reachPreload('d');
      rnd.mockReturnValue(0); // un nouveau tirage donnerait 'b'
      D(0).dispatchEvent(new Event('ended'));
      await respond('d');
      expect(service.currentTrack()?.id).toBe('d');
    });

    it('réponse obsolète ignorée : requête annulée par next()', async () => {
      await playing(['a', 'b', 'c']);
      const req = reachPreload('b');
      service.next();
      expect(req.cancelled).toBe(true);
      await respond('b');
      expect(createUrl).toHaveBeenCalledTimes(2);
      expect(D(1).hasAttribute('src')).toBe(false);
    });

    it('pas de préchargement sans contexte audio', async () => {
      await playing(['a', 'b']);
      vi.spyOn(engine, 'context', 'get').mockReturnValue(null);
      setTime(0, 97);
      httpMock.expectNone('/api/tracks/b/audio');
      expect(service.crossfading()).toBe(false);
    });

    it("pas de préchargement en repeat 'one' (ended relance la même piste)", async () => {
      await playing(['a', 'b']);
      service.cycleRepeat();
      service.cycleRepeat(); // one
      setTime(0, 97);
      httpMock.expectNone('/api/tracks/b/audio');
      D(0).dispatchEvent(new Event('ended'));
      expect(D(0).currentTime).toBe(0);
      expect(service.crossfading()).toBe(false);
    });

    it('erreur de préchargement : pas de fondu, ended → load normal', async () => {
      await playing(['a', 'b']);
      reachPreload('b').flush(new Blob(['x']), { status: 500, statusText: 'Error' });
      startFade();
      expect(service.crossfading()).toBe(false);
      expect(service.error()).toBeNull();
      D(0).dispatchEvent(new Event('ended'));
      await respond('b');
      expect(service.currentTrack()?.id).toBe('b');
      expect(D(0).src).toBe('blob:url-2');
    });
  });

  // ---------------------------------------------------------------- démarrage du fondu
  describe('démarrage du fondu', () => {
    it('pas de fondu tant que le restant > crossfade', async () => {
      await playing(['a', 'b']);
      preload('b');
      setTime(0, 95.5); // 4,5 s
      expect(service.crossfading()).toBe(false);
      expect(playedOn(D(1))).toBe(0);
    });

    it('play() sur la platine inactive, courbes de gain à puissance constante, état basculé', async () => {
      await playing(['a', 'b']);
      const blobB = new Blob(['bbb']);
      preload('b', blobB);
      ctx().currentTime = 50;
      startFade();
      expect(playedOn(D(1))).toBe(1);
      expect(service.crossfading()).toBe(true);

      for (const i of [0, 1] as const) {
        const m = methods(i);
        const curveAt = m.lastIndexOf('setValueCurveAtTime');
        expect(curveAt).toBeGreaterThan(0);
        expect(m.slice(0, curveAt)).toContain('cancelScheduledValues');
      }
      const [out] = curves(0);
      const [inc] = curves(1);
      expect(out.values.length).toBeGreaterThanOrEqual(30);
      expect(out.values.length).toBeLessThanOrEqual(34);
      expect(inc.values.length).toBe(out.values.length);
      expect(out.start).toBe(50);
      expect(inc.start).toBe(50);
      expect(out.duration).toBeCloseTo(4);
      expect(inc.duration).toBeCloseTo(4);
      expect(out.values[0]).toBeCloseTo(1);
      expect(out.values[out.values.length - 1]).toBeCloseTo(0);
      expect(inc.values[0]).toBeCloseTo(0);
      expect(inc.values[inc.values.length - 1]).toBeCloseTo(1);
      for (let k = 0; k < out.values.length; k++) {
        expect(out.values[k] ** 2 + inc.values[k] ** 2).toBeCloseTo(1, 4);
        if (k > 0) {
          expect(out.values[k]).toBeLessThan(out.values[k - 1]);
          expect(inc.values[k]).toBeGreaterThan(inc.values[k - 1]);
        }
      }
      // forme cos / sin
      const mid = Math.floor(out.values.length / 2);
      const p = mid / (out.values.length - 1);
      expect(out.values[mid]).toBeCloseTo(Math.cos((Math.PI * p) / 2), 5);
      expect(inc.values[mid]).toBeCloseTo(Math.sin((Math.PI * p) / 2), 5);

      // état visible basculé tout de suite
      expect(service.currentIndex()).toBe(1);
      expect(service.currentTrack()?.id).toBe('b');
      expect(service.currentBlob()).toBe(blobB);
      expect(service.duration()).toBe(200);
      expect(service.currentTime()).toBe(0);
      expect(service.isPlaying()).toBe(true);
      expect(service.loading()).toBe(false);
      // l'ancienne platine joue encore
      expect(D(0).paused).toBe(false);
      expect(revokeUrl).not.toHaveBeenCalled();
    });

    it('durée du fondu = min(crossfade, restant)', async () => {
      await playing(['a', 'b'], 6);
      setTime(0, 89); // 11 s ≤ 11 → préchargement
      httpMock.expectOne('/api/tracks/b/audio').flush(new Blob(['b']));
      setTime(0, 97); // 3 s restantes < 6
      expect(service.crossfading()).toBe(true);
      expect(curves(0)[0].duration).toBeCloseTo(3);
      expect(curves(1)[0].duration).toBeCloseTo(3);
    });

    it('durée du fondu tient compte de la vitesse', async () => {
      service.setPlaybackRate(1.5);
      await playing(['a', 'b'], 4);
      setTime(0, 87);
      httpMock.expectOne('/api/tracks/b/audio').flush(new Blob(['b']));
      setTime(0, 94); // 6 / 1,5 = 4 s
      expect(service.crossfading()).toBe(true);
      expect(curves(0)[0].duration).toBeCloseTo(4);
    });

    it('les écouteurs suivent la nouvelle platine dès le début du fondu', async () => {
      await playing(['a', 'b']);
      preload('b');
      startFade();
      setTime(0, 98);
      expect(service.currentTime()).toBe(0);
      setTime(1, 1.5);
      expect(service.currentTime()).toBe(1.5);
      setDur(1, 180);
      expect(service.duration()).toBe(180);
      setDur(0, 50);
      expect(service.duration()).toBe(180);
    });

    it('un seul démarrage malgré plusieurs timeupdate (ancienne et nouvelle platine)', async () => {
      await playing(['a', 'b']);
      preload('b');
      startFade();
      setTime(0, 97);
      setTime(0, 98);
      setTime(1, 0.5);
      setTime(1, 1);
      expect(playedOn(D(1))).toBe(1);
      expect(curves(0)).toHaveLength(1);
      expect(curves(1)).toHaveLength(1);
      expect(createUrl).toHaveBeenCalledTimes(2);
    });

    it("pas de fondu en repeat 'one' activé après le préchargement", async () => {
      await playing(['a', 'b']);
      preload('b');
      service.cycleRepeat();
      service.cycleRepeat(); // one
      startFade();
      expect(service.crossfading()).toBe(false);
      expect(playedOn(D(1))).toBe(0);
    });

    it('file d’une seule piste en repeat all : fond la piste sur elle-même', async () => {
      await playing(['a']);
      service.cycleRepeat(); // all
      preload('a');
      startFade();
      expect(service.crossfading()).toBe(true);
      expect(service.currentIndex()).toBe(0);
      expect(D(1).src).toBe('blob:url-2');
      vi.advanceTimersByTime(4100);
      expect(service.crossfading()).toBe(false);
      expect(revokeUrl).toHaveBeenCalledWith('blob:url-1');
      expect(revokeUrl).not.toHaveBeenCalledWith('blob:url-2');
      expect(D(0).hasAttribute('src')).toBe(false);
    });

    it('file modifiée pendant le préchargement : index de la nouvelle piste recalculé', async () => {
      await playing(['a', 'b', 'c'], 4, 1);
      preload('c');
      service.removeFromQueue('a');
      expect(service.currentIndex()).toBe(0);
      startFade();
      expect(service.currentIndex()).toBe(1);
      expect(service.currentTrack()?.id).toBe('c');
    });

    it('file modifiée pendant le fondu : retirer l’ancienne piste décale l’index', async () => {
      await playing(['a', 'b', 'c']);
      preload('b');
      startFade();
      service.removeFromQueue('a');
      expect(service.currentIndex()).toBe(0);
      expect(service.currentTrack()?.id).toBe('b');
      expect(service.crossfading()).toBe(true);
    });
  });

  // ---------------------------------------------------------------- fin du fondu
  describe('fin du fondu', () => {
    async function fading(): Promise<void> {
      await playing(['a', 'b', 'c']);
      preload('b');
      startFade();
      loadSpy.mockClear();
      pauseSpy.mockClear();
    }

    function expectFinished(): void {
      expect(service.crossfading()).toBe(false);
      expect(pausedOn(D(0))).toBeGreaterThan(0);
      expect(D(0).hasAttribute('src')).toBe(false);
      expect(loadedOn(D(0))).toBeGreaterThan(0);
      expect(revokeUrl).toHaveBeenCalledWith('blob:url-1');
      expect(param(1).value).toBe(1);
      expect(param(0).value).toBe(0);
      // la nouvelle platine continue
      expect(pausedOn(D(1))).toBe(0);
      expect(D(1).src).toBe('blob:url-2');
      expect(service.currentTrack()?.id).toBe('b');
    }

    it('par la minuterie', async () => {
      await fading();
      vi.advanceTimersByTime(3900);
      expect(service.crossfading()).toBe(true);
      vi.advanceTimersByTime(300);
      expectFinished();
    });

    it('par ended de l’ancienne platine (avant la minuterie)', async () => {
      await fading();
      D(0).dispatchEvent(new Event('ended'));
      expectFinished();
      // ended de l'ancienne platine ne déclenche aucun chargement
      await ticks();
      httpMock.expectNone('/api/tracks/c/audio');
      // la minuterie ne refait rien
      const revokes = revokeUrl.mock.calls.length;
      vi.advanceTimersByTime(10_000);
      expect(revokeUrl.mock.calls.length).toBe(revokes);
      expect(service.crossfading()).toBe(false);
    });

    it('ended de l’ancienne platine APRÈS la fin par minuterie : sans effet', async () => {
      await fading();
      vi.advanceTimersByTime(5000);
      expectFinished();
      const before = { revoke: revokeUrl.mock.calls.length, load: loadSpy.mock.calls.length, pause: pauseSpy.mock.calls.length };
      D(0).dispatchEvent(new Event('ended'));
      await ticks();
      httpMock.expectNone('/api/tracks/c/audio');
      expect(revokeUrl.mock.calls.length).toBe(before.revoke);
      expect(loadSpy.mock.calls.length).toBe(before.load);
      expect(pauseSpy.mock.calls.length).toBe(before.pause);
      expect(service.currentTrack()?.id).toBe('b');
    });

    it('après le fondu : timeupdate/pause de l’ancienne platine sans effet, la nouvelle est suivie', async () => {
      await fading();
      vi.advanceTimersByTime(5000);
      setTime(1, 12);
      expect(service.currentTime()).toBe(12);
      setTime(0, 99);
      expect(service.currentTime()).toBe(12);
      D(0).dispatchEvent(new Event('pause'));
      expect(service.isPlaying()).toBe(true);
      D(1).dispatchEvent(new Event('pause'));
      expect(service.isPlaying()).toBe(false);
    });

    it('fin de la nouvelle piste sans fondu : ended de la nouvelle platine → load', async () => {
      service.setCrossfade(4);
      await fading();
      vi.advanceTimersByTime(5000);
      D(1).dispatchEvent(new Event('ended'));
      await respond('c');
      expect(service.currentTrack()?.id).toBe('c');
      expect(D(1).src).toBe('blob:url-3');
    });

    it('enchaîne un deuxième fondu dans l’autre sens (platine 1 → platine 0)', async () => {
      await fading();
      vi.advanceTimersByTime(5000);
      setDur(1, 100);
      preload('c', new Blob(['c']), 1);
      expect(D(0).src).toBe('blob:url-3');
      expect(playedOn(D(0))).toBe(1); // seulement la lecture initiale de 'a'
      param(0).calls = [];
      param(1).calls = [];
      startFade(1);
      expect(service.crossfading()).toBe(true);
      expect(service.currentTrack()?.id).toBe('c');
      expect(playedOn(D(0))).toBe(2);
      expect(curves(1)[0].values[0]).toBeCloseTo(1); // la platine 1 sort
      expect(curves(0)[0].values[0]).toBeCloseTo(0); // la platine 0 entre
      vi.advanceTimersByTime(5000);
      expect(service.crossfading()).toBe(false);
      expect(param(0).value).toBe(1);
      expect(param(1).value).toBe(0);
      expect(D(1).hasAttribute('src')).toBe(false);
      expect(revokeUrl).toHaveBeenCalledWith('blob:url-2');
      setTime(0, 7);
      expect(service.currentTime()).toBe(7);
    });

    it('ObjectURL : toutes révoquées après fondus et arrêt', async () => {
      await fading();
      vi.advanceTimersByTime(5000);
      setDur(1, 100);
      preload('c', new Blob(['c']), 1);
      startFade(1);
      service.reset();
      vi.advanceTimersByTime(10_000);
      const created = createUrl.mock.results.map((r) => r.value as string);
      expect(created).toEqual(['blob:url-1', 'blob:url-2', 'blob:url-3']);
      for (const u of created) expect(revokeUrl).toHaveBeenCalledWith(u);
    });
  });

  // ---------------------------------------------------------------- téléchargement en retard
  describe('téléchargement pas prêt à temps', () => {
    it('ended → load normal, préchargement annulé', async () => {
      await playing(['a', 'b']);
      const req = reachPreload('b');
      startFade();
      setTime(0, 99.9);
      expect(service.crossfading()).toBe(false);
      expect(playedOn(D(1))).toBe(0);
      D(0).dispatchEvent(new Event('ended'));
      expect(req.cancelled).toBe(true);
      await respond('b');
      expect(service.currentTrack()?.id).toBe('b');
      expect(D(0).src).toBe('blob:url-2');
      expect(revokeUrl).toHaveBeenCalledWith('blob:url-1');
      expect(createUrl).toHaveBeenCalledTimes(2);
      expect(D(1).hasAttribute('src')).toBe(false);
      expect(param(0).value).toBe(1);
      expect(param(1).value).toBe(0);
    });

    it('réponse reçue après le restant ≤ crossfade : fondu sur le temps restant', async () => {
      await playing(['a', 'b']);
      const req = reachPreload('b');
      setTime(0, 97);
      req.flush(new Blob(['b']));
      expect(service.crossfading()).toBe(false);
      setTime(0, 98); // 2 s
      expect(service.crossfading()).toBe(true);
      expect(curves(0)[0].duration).toBeCloseTo(2);
    });
  });

  // ---------------------------------------------------------------- annulations
  describe('annulations', () => {
    type Action = { name: string; run: () => void; loads: string | null };

    function expectCleanPreload(req: TestRequest | null): void {
      if (req) expect(req.cancelled).toBe(true);
      expect(service.crossfading()).toBe(false);
      expect(D(1).hasAttribute('src')).toBe(false);
      expect(playedOn(D(1))).toBe(0);
      expect(param(0).value).toBe(1);
      expect(param(1).value).toBe(0);
    }

    const preloadActions: Action[] = [
      { name: 'playTrack', run: () => service.playTrack(t('z')), loads: 'z' },
      { name: 'playQueue', run: () => service.playQueue([t('x'), t('y')], 0), loads: 'x' },
      { name: 'next', run: () => service.next(), loads: 'b' },
      { name: 'previous (> 3 s → seek 0)', run: () => service.previous(), loads: null },
      { name: 'seek', run: () => service.seek(10), loads: null },
      { name: 'reset', run: () => service.reset(), loads: null },
      { name: 'removeFromQueue (piste en cours)', run: () => service.removeFromQueue('a'), loads: null },
      { name: 'removeFromQueue (piste préchargée)', run: () => service.removeFromQueue('b'), loads: null },
    ];

    it.each(preloadActions)('$name pendant un préchargement en cours (requête en vol)', async ({ run, loads }) => {
      await playing(['a', 'b', 'c']);
      const req = reachPreload('b');
      run();
      expectCleanPreload(req);
      if (loads) {
        await respond(loads);
        expect(service.currentTrack()?.id).toBe(loads);
        expect(D(0).src).toBe('blob:url-2');
      }
    });

    it.each(preloadActions)('$name après préchargement reçu (avant le fondu)', async ({ run, loads }) => {
      await playing(['a', 'b', 'c']);
      preload('b');
      expect(D(1).src).toBe('blob:url-2');
      run();
      expectCleanPreload(null);
      expect(revokeUrl).toHaveBeenCalledWith('blob:url-2');
      vi.advanceTimersByTime(20_000);
      expect(service.crossfading()).toBe(false);
      if (loads) {
        await respond(loads);
        expect(service.currentTrack()?.id).toBe(loads);
        expect(D(0).src).toBe('blob:url-3');
        expect(playedOn(D(1))).toBe(0);
      }
    });

    it('removeFromQueue de la piste préchargée : la suivante est préchargée ensuite', async () => {
      await playing(['a', 'b', 'c']);
      preload('b');
      service.removeFromQueue('b');
      expect(service.currentIndex()).toBe(0);
      setTime(0, 92);
      httpMock.expectOne('/api/tracks/c/audio').flush(new Blob(['c']));
      startFade();
      expect(service.currentTrack()?.id).toBe('c');
    });

    const fadeActions: Action[] = [
      { name: 'playTrack', run: () => service.playTrack(t('z')), loads: 'z' },
      { name: 'playQueue', run: () => service.playQueue([t('x'), t('y')], 0), loads: 'x' },
      { name: 'next', run: () => service.next(), loads: 'c' },
      { name: 'previous (< 3 s → piste précédente)', run: () => service.previous(), loads: 'a' },
      { name: 'seek', run: () => service.seek(10), loads: null },
      { name: 'reset', run: () => service.reset(), loads: null },
      { name: 'removeFromQueue (piste en cours)', run: () => service.removeFromQueue('b'), loads: null },
    ];

    it.each(fadeActions)('$name pendant un fondu', async ({ name, run, loads }) => {
      await playing(['a', 'b', 'c']);
      preload('b');
      startFade();
      expect(service.crossfading()).toBe(true);
      run();
      expect(service.crossfading()).toBe(false);
      // ancienne platine arrêtée et libérée
      expect(pausedOn(D(0))).toBeGreaterThan(0);
      expect(D(0).hasAttribute('src')).toBe(false);
      expect(revokeUrl).toHaveBeenCalledWith('blob:url-1');
      // gains remis (active = platine 1)
      expect(param(1).value).toBe(1);
      expect(param(0).value).toBe(0);
      // la minuterie ne survit pas
      const pauses = pauseSpy.mock.calls.length;
      const revokes = revokeUrl.mock.calls.length;
      vi.advanceTimersByTime(20_000);
      expect(pauseSpy.mock.calls.length).toBe(pauses);
      expect(revokeUrl.mock.calls.length).toBe(revokes);
      expect(service.crossfading()).toBe(false);
      if (loads) {
        await respond(loads);
        expect(service.currentTrack()?.id).toBe(loads);
        expect(D(1).src).toBe('blob:url-3');
        expect(param(1).value).toBe(1);
        // ended de l'ancienne platine n'a plus d'effet
        D(0).dispatchEvent(new Event('ended'));
        expect(service.currentTrack()?.id).toBe(loads);
      }
      if (name === 'seek') {
        expect(D(1).currentTime).toBe(10);
        expect(service.currentTime()).toBe(10);
        expect(service.currentTrack()?.id).toBe('b');
      }
    });
  });

  // ---------------------------------------------------------------- pause pendant le fondu
  describe('pause pendant un fondu', () => {
    async function fading(): Promise<void> {
      await playing(['a', 'b']);
      preload('b');
      ctx().currentTime = 10;
      startFade();
      pauseSpy.mockClear();
      playSpy.mockClear();
    }

    it('togglePlay met les deux platines en pause, fige les gains et la minuterie ; reprise des deux', async () => {
      await fading();
      ctx().currentTime = 12; // mi-parcours (2 s sur 4)
      service.togglePlay();
      expect(pausedOn(D(0))).toBe(1);
      expect(pausedOn(D(1))).toBe(1);
      expect(param(0).value).toBeCloseTo(Math.SQRT1_2, 5);
      expect(param(1).value).toBeCloseTo(Math.SQRT1_2, 5);
      vi.advanceTimersByTime(20_000);
      expect(service.crossfading()).toBe(true);
      expect(D(0).src).toBe('blob:url-1');

      param(0).calls = [];
      param(1).calls = [];
      ctx().currentTime = 30;
      service.togglePlay();
      await ticks();
      expect(playedOn(D(0))).toBe(1);
      expect(playedOn(D(1))).toBe(1);
      const out = curves(0)[0];
      const inc = curves(1)[0];
      expect(out.duration).toBeCloseTo(2);
      expect(out.start).toBe(30);
      expect(out.values[0]).toBeCloseTo(Math.SQRT1_2, 4);
      expect(inc.values[0]).toBeCloseTo(Math.SQRT1_2, 4);
      expect(out.values[out.values.length - 1]).toBeCloseTo(0);
      expect(inc.values[inc.values.length - 1]).toBeCloseTo(1);
      vi.advanceTimersByTime(1900);
      expect(service.crossfading()).toBe(true);
      vi.advanceTimersByTime(300);
      expect(service.crossfading()).toBe(false);
      expect(param(1).value).toBe(1);
      expect(param(0).value).toBe(0);
    });

    it('double pause/reprise n’empile pas les minuteries', async () => {
      await fading();
      service.togglePlay();
      service.togglePlay();
      await ticks();
      service.togglePlay();
      service.togglePlay();
      await ticks();
      vi.advanceTimersByTime(4100);
      expect(service.crossfading()).toBe(false);
    });

    it('raccourci / MediaSession passent par togglePlay : isPlaying → false', async () => {
      await fading();
      // le lecteur ne reçoit l'événement 'pause' de la platine active qu'après pause()
      service.togglePlay();
      D(1).dispatchEvent(new Event('pause'));
      expect(service.isPlaying()).toBe(false);
      expect(D(0).paused).toBe(true);
    });

    it('pause externe de la nouvelle platine puis togglePlay : les deux repartent', async () => {
      await fading();
      D(1).pause();
      D(1).dispatchEvent(new Event('pause'));
      expect(service.isPlaying()).toBe(false);
      service.togglePlay();
      await ticks();
      expect(playedOn(D(1))).toBe(1);
      vi.advanceTimersByTime(5000);
      expect(service.crossfading()).toBe(false);
    });
  });

  // ---------------------------------------------------------------- limites
  describe('limites', () => {
    it('vitesse changée pendant le fondu : appliquée aux deux platines, fin par ended possible', async () => {
      await playing(['a', 'b']);
      preload('b');
      startFade();
      service.setPlaybackRate(1.5);
      expect(D(0).playbackRate).toBe(1.5);
      expect(D(1).playbackRate).toBe(1.5);
      D(0).dispatchEvent(new Event('ended'));
      expect(service.crossfading()).toBe(false);
      expect(param(1).value).toBe(1);
    });

    it('non-régression : répétition repassée à « off » après le préchargement → le fondu reboucle quand même sur la 1re piste', async () => {
      await playing(['a', 'b'], 4, 1);
      service.cycleRepeat(); // all → précharge 'a'
      preload('a');
      service.cycleRepeat(); // one
      service.cycleRepeat(); // off
      expect(service.hasNext()).toBe(false);
      startFade();
      // Sans fondu, ended s'arrêterait en fin de file : le fondu ne doit pas relancer 'a'.
      expect(service.crossfading()).toBe(false);
      expect(service.currentIndex()).toBe(1);
    });

    it('non-régression : piste ajoutée en fin de file après le préchargement → le préchargement est refait pour elle', async () => {
      await playing(['a', 'b'], 4, 1);
      service.cycleRepeat(); // all → précharge 'a'
      preload('a');
      service.enqueue(t('c')); // la suivante devient 'c' : le préchargement de 'a' est annulé
      startFade(); // relance le préchargement, cette fois pour 'c'
      expect(service.currentTrack()?.id).toBe('b');
      await respond('c');
      startFade();
      expect(service.currentTrack()?.id).toBe('c');
    });

    it('non-régression : reprise (togglePlay) suivie aussitôt de next() pendant un fondu → play() sur l’ancienne platine vidée', async () => {
      await playing(['a', 'b', 'c']);
      preload('b');
      startFade();
      playSpy.mockImplementation(function (this: HTMLMediaElement) {
        if (!this.hasAttribute('src')) return Promise.reject(new DOMException('no src', 'NotSupportedError'));
        setPaused(this, false);
        return Promise.resolve();
      });
      // Seuls les appels à play() faits à partir d'ici comptent (le premier play() de la platine 0 était légitime).
      playSpy.mockClear();
      service.togglePlay(); // pause
      service.togglePlay(); // reprise : play() différé après ensureStarted()
      service.next(); // annule le fondu, libère la platine 0
      await ticks();
      expect(service.error()).toBeNull();
      expect(playSpy.mock.contexts.filter((c) => c === D(0))).toHaveLength(0);
    });

    it('non-régression : après un fondu (platine 1 active), un moteur recréé laisse la platine active muette', async () => {
      await playing(['a', 'b']);
      preload('b');
      startFade();
      vi.advanceTimersByTime(5000);
      expect(param(1).value).toBe(1);

      await engine.close();
      prime(D(0));
      prime(D(1));
      service.playTrack(t('z'));
      await respond('z');
      // La piste est chargée et jouée sur la platine 1 (toujours « active »)…
      expect(D(1).src).toBe('blob:url-3');
      expect(playedOn(D(1))).toBeGreaterThan(0);
      // … mais le nouveau graphe crée gainA = 1 / gainB = 0 : la platine active doit être audible.
      expect(param(1).value).toBe(1);
    });
  });

  // ---------------------------------------------------------------- F16
  describe('F16 : boucle A-B active', () => {
    it('ni préchargement ni fondu, et ended revient à A au lieu de passer au suivant', async () => {
      await playing(['a', 'b'], 4);
      service.setLoopGuard(() => 90);
      for (const s of [91, 96, 99.5]) setTime(0, s);
      httpMock.expectNone('/api/tracks/b/audio');
      expect(service.crossfading()).toBe(false);
      D(0).dispatchEvent(new Event('ended'));
      await ticks();
      httpMock.expectNone('/api/tracks/b/audio');
      expect(service.currentTrack()?.id).toBe('a');
      expect(service.currentTime()).toBe(90);
      expect(D(0).currentTime).toBe(90);
      // Garde retirée : le fondu reprend normalement.
      service.setLoopGuard(null);
      reachPreload('b');
    });
  });
});
