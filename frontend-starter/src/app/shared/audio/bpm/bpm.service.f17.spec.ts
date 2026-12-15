import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { BpmService, BPM_CACHE_KEY, BPM_CACHE_MAX } from './bpm.service';
import { PlayerService } from '../../services/player.service';
import { Track } from '../../models/track.model';
import {
  FakeAudioBuffer,
  FakeAudioBufferSourceNode,
  FakeOfflineAudioContext,
  installFakeOfflineAudioContext,
} from '../../testing/fake-audio-context';

/* F17 — BpmService : tests adverses (courses, cache, erreurs, vitesse). */

const mk = (id: string): Track => ({
  id,
  title: id,
  originalName: `${id}.mp3`,
  mimeType: 'audio/mpeg',
  size: 1000,
  createdAt: '2026-10-01T12:00:00.000Z',
});

/** Fichier « encodé » : le premier octet porte le tempo à synthétiser (0 = silence). */
const fileFor = (tempo: number) => new Blob([new Uint8Array([tempo])]);

type Tagged = FakeAudioBuffer & { tempo: number };

const flush = async (n = 10) => {
  for (let i = 0; i < n; i++) await new Promise<void>((r) => setTimeout(r));
};

describe('BpmService (F17, adverse)', () => {
  let track: ReturnType<typeof signal<Track | null>>;
  let blob: ReturnType<typeof signal<Blob | null>>;
  let rate: ReturnType<typeof signal<number>>;
  let restore: () => void;
  /** Décodages en attente (mode différé). */
  let pending: (() => void)[];
  let deferDecode: boolean;
  let decodeCalls: number;
  let errorSpy: ReturnType<typeof vi.spyOn>;

  const make = () => {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: PlayerService,
          useValue: { currentTrack: computed(() => track()), currentBlob: blob, playbackRate: rate, isPlaying: signal(true) },
        },
      ],
    });
    return TestBed.inject(BpmService);
  };

  const select = async (id: string | null, tempo = 120, wait = true) => {
    track.set(id ? mk(id) : null);
    blob.set(id ? fileFor(tempo) : null);
    TestBed.tick();
    if (wait) await flush();
  };

  const releaseAll = async () => {
    for (let guard = 0; guard < 20 && pending.length; guard++) {
      pending.splice(0).forEach((r) => r());
      await flush();
    }
  };

  beforeEach(() => {
    localStorage.removeItem(BPM_CACHE_KEY);
    restore = installFakeOfflineAudioContext();
    track = signal<Track | null>(null);
    blob = signal<Blob | null>(null);
    rate = signal(1);
    pending = [];
    deferDecode = false;
    decodeCalls = 0;
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    vi.spyOn(FakeOfflineAudioContext.prototype, 'decodeAudioData').mockImplementation(function (data: ArrayBuffer) {
      decodeCalls++;
      const tempo = new Uint8Array(data)[0] ?? 0;
      const buf = new FakeAudioBuffer({ numberOfChannels: 1, length: 44100 * 12, sampleRate: 44100 }) as Tagged;
      buf.tempo = tempo;
      if (!deferDecode) return Promise.resolve(buf);
      return new Promise<FakeAudioBuffer>((r) => pending.push(() => r(buf)));
    });
    vi.spyOn(FakeOfflineAudioContext.prototype, 'startRendering').mockImplementation(async function (this: FakeOfflineAudioContext) {
      this.renderingStarted = true;
      const src = this.createdNodes.find((n) => n instanceof FakeAudioBufferSourceNode) as FakeAudioBufferSourceNode;
      const tempo = (src.buffer as Tagged).tempo;
      const out = new FakeAudioBuffer({ numberOfChannels: 1, length: this.length, sampleRate: this.sampleRate });
      const data = out.getChannelData(0);
      const sr = this.sampleRate;
      if (tempo > 0) {
        for (let t = 0.1; t < out.duration - 0.3; t += 60 / tempo) {
          const st = Math.round(t * sr);
          for (let i = 0; i < 0.2 * sr && st + i < data.length; i++) data[st + i] += Math.sin((2 * Math.PI * 60 * i) / sr) * Math.exp(-i / (0.05 * sr));
        }
      }
      return out;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    restore();
    TestBed.resetTestingModule();
    localStorage.removeItem(BPM_CACHE_KEY);
  });

  /* ------------------------------ Courses ------------------------------ */

  it('A → B → A rapide : le BPM affiché est celui de A, jamais celui d’un autre morceau', async () => {
    const service = make();
    deferDecode = true;
    await select('A', 100);
    expect(service.analyzing()).toBe(true);
    await select('B', 150);
    expect(service.bpm()).toBeNull();
    await select('A', 100);
    await releaseAll();
    expect(service.analyzing()).toBe(false);
    expect(Math.abs(service.bpm()! - 100)).toBeLessThanOrEqual(1);
    expect(Object.hasOwn(service.cache(), 'B')).toBe(false);
  });

  it('le résultat de A arrivant après le passage à B n’est pas affiché pour B (B en cache)', async () => {
    localStorage.setItem(BPM_CACHE_KEY, JSON.stringify({ B: 140 }));
    const service = make();
    deferDecode = true;
    await select('A', 100);
    await select('B', 140);
    expect(service.bpm()).toBe(140);
    await releaseAll();
    expect(service.bpm()).toBe(140);
    expect(service.analyzing()).toBe(false);
    expect(service.get('B')).toBe(140);
  });

  it('A → B (non en cache) puis fin de A : B est analysé avec son propre fichier', async () => {
    const service = make();
    deferDecode = true;
    await select('A', 100);
    await select('B', 150);
    await releaseAll();
    expect(Math.abs(service.bpm()! - 150)).toBeLessThanOrEqual(1);
    expect(Math.abs(service.get('B')! - 150)).toBeLessThanOrEqual(1);
    expect(service.get('A')).toBeNull();
  });

  it('un seul rendu à la fois même après plusieurs changements rapides', async () => {
    make();
    deferDecode = true;
    let concurrent = 0;
    let maxConcurrent = 0;
    const spy = vi.spyOn(FakeOfflineAudioContext.prototype, 'decodeAudioData');
    const orig = spy.getMockImplementation()! as unknown as (this: unknown, d: ArrayBuffer) => Promise<FakeAudioBuffer>;
    spy.mockImplementation(function (this: unknown, d: ArrayBuffer) {
      concurrent++;
      maxConcurrent = Math.max(maxConcurrent, concurrent);
      return orig.call(this, d).finally(() => concurrent--);
    });
    for (const id of ['A', 'B', 'C', 'D']) await select(id, 120);
    await releaseAll();
    expect(maxConcurrent).toBe(1);
  });

  it('déconnexion / arrêt (morceau null) : BPM null, analyse arrêtée, rien mémorisé', async () => {
    const service = make();
    deferDecode = true;
    await select('A', 100);
    await select(null);
    expect(service.bpm()).toBeNull();
    expect(service.analyzing()).toBe(false);
    await releaseAll();
    expect(service.analyzing()).toBe(false);
    expect(Object.hasOwn(service.cache(), 'A')).toBe(false);
  });

  it('non-régression : rechargement du fichier du même morceau pendant l’analyse → analyzing repasse à false alors que l’analyse continue', async () => {
    const service = make();
    deferDecode = true;
    await select('A', 100);
    expect(service.analyzing()).toBe(true);
    // Le lecteur recharge la même piste (load(index) remet currentBlob à null puis le renseigne).
    blob.set(null);
    TestBed.tick();
    await flush();
    blob.set(fileFor(100));
    TestBed.tick();
    await flush();
    expect(pending.length).toBeGreaterThan(0); // l'analyse est toujours en cours…
    expect(service.analyzing()).toBe(true); // …mais le badge « … BPM » a disparu
  });

  /* ------------------------------ Vitesse ------------------------------ */

  it('vitesse modifiée → BPM affiché recalculé sans nouvelle analyse', async () => {
    const service = make();
    await select('A', 100);
    const contexts = FakeOfflineAudioContext.instances.length;
    rate.set(1.25);
    expect(service.bpm()).toBe(Math.round(service.baseBpm()! * 1.25));
    rate.set(0.5);
    expect(service.bpm()).toBe(Math.round(service.baseBpm()! * 0.5));
    for (const bad of [0, -1, NaN, Infinity]) {
      rate.set(bad);
      expect(service.bpm()).toBe(Math.round(service.baseBpm()!));
    }
    TestBed.tick();
    await flush();
    expect(FakeOfflineAudioContext.instances.length).toBe(contexts);
    expect(decodeCalls).toBe(1);
  });

  /* ------------------------------- Cache ------------------------------- */

  it('lecture du cache : aucun décodage, BPM immédiat ; get() sans vitesse', async () => {
    localStorage.setItem(BPM_CACHE_KEY, JSON.stringify({ A: 128.4 }));
    const service = make();
    rate.set(2);
    await select('A');
    expect(decodeCalls).toBe(0);
    expect(service.bpm()).toBe(257);
    expect(service.get('A')).toBe(128.4);
    expect(service.get('inconnu')).toBeNull();
  });

  it('null mémorisé : pas de réanalyse, pas de badge, analyzing false', async () => {
    const service = make();
    await select('S', 0);
    expect(service.bpm()).toBeNull();
    expect(Object.hasOwn(service.cache(), 'S')).toBe(true);
    expect(JSON.parse(localStorage.getItem(BPM_CACHE_KEY)!)).toEqual({ S: null });
    await select('X', 120);
    await select('S', 0);
    expect(decodeCalls).toBe(2);
    expect(service.analyzing()).toBe(false);
  });

  for (const raw of ['{pas du json', '[1,2,3]', '42', 'null', '"texte"', '']) {
    it(`cache corrompu (${JSON.stringify(raw)}) → ignoré, analyse normale et cache réécrit`, async () => {
      localStorage.setItem(BPM_CACHE_KEY, raw);
      const service = make();
      expect(service.cache()).toEqual({});
      await select('A', 120);
      expect(Math.abs(service.bpm()! - 120)).toBeLessThanOrEqual(1);
      expect(Object.keys(JSON.parse(localStorage.getItem(BPM_CACHE_KEY)!))).toEqual(['A']);
    });
  }

  it('entrées invalides filtrées (chaînes, négatifs, 0, objets) ; null conservé', () => {
    localStorage.setItem(BPM_CACHE_KEY, JSON.stringify({ a: '120', b: -5, c: 0, d: { x: 1 }, e: null, f: 99.5, g: true }));
    const service = make();
    expect(service.cache()).toEqual({ e: null, f: 99.5 });
  });

  it(`borne de ${BPM_CACHE_MAX} entrées : la plus ancienne est évincée, la nouvelle gardée`, async () => {
    const seed: Record<string, number> = {};
    for (let i = 0; i < BPM_CACHE_MAX; i++) seed[`t${i}`] = 100;
    localStorage.setItem(BPM_CACHE_KEY, JSON.stringify(seed));
    const service = make();
    await select('nouveau', 120);
    const stored = JSON.parse(localStorage.getItem(BPM_CACHE_KEY)!);
    expect(Object.keys(stored).length).toBe(BPM_CACHE_MAX);
    expect(Object.keys(service.cache()).length).toBe(BPM_CACHE_MAX);
    expect(stored['t0']).toBeUndefined();
    expect(stored['t1']).toBe(100);
    expect(stored['nouveau']).toBeGreaterThan(110);
  });

  it('localStorage plein (setItem lève) : BPM affiché quand même, analyzing false', async () => {
    const service = make();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('plein', 'QuotaExceededError');
    });
    await select('A', 120);
    expect(Math.abs(service.bpm()! - 120)).toBeLessThanOrEqual(1);
    expect(service.analyzing()).toBe(false);
  });

  it('localStorage indisponible (getItem lève) : service construit, cache vide, analyse OK', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('refusé', 'SecurityError');
    });
    const service = make();
    expect(service.cache()).toEqual({});
    await select('A', 120);
    expect(Math.abs(service.bpm()! - 120)).toBeLessThanOrEqual(1);
  });

  /* ------------------------------ Erreurs ------------------------------ */

  it('fichier > 60 Mo : pas de lecture ni de décodage, rien mémorisé, analyzing false', async () => {
    const service = make();
    const arrayBuffer = vi.fn();
    track.set(mk('gros'));
    blob.set({ size: 60 * 1024 * 1024 + 1, arrayBuffer } as unknown as Blob);
    TestBed.tick();
    await flush();
    expect(arrayBuffer).not.toHaveBeenCalled();
    expect(decodeCalls).toBe(0);
    expect(service.analyzing()).toBe(false);
    expect(service.bpm()).toBeNull();
    expect(Object.hasOwn(service.cache(), 'gros')).toBe(false);
  });

  it('fichier de 60 Mo pile : analysé', async () => {
    make();
    track.set(mk('limite'));
    const b = fileFor(120);
    blob.set({ size: 60 * 1024 * 1024, arrayBuffer: () => b.arrayBuffer() } as unknown as Blob);
    TestBed.tick();
    await flush();
    expect(decodeCalls).toBe(1);
  });

  it('erreur de décodage → null mémorisé, analyzing false, erreur journalisée', async () => {
    vi.spyOn(FakeOfflineAudioContext.prototype, 'decodeAudioData').mockImplementation(() => Promise.reject(new DOMException('x', 'EncodingError')));
    const service = make();
    await select('A');
    expect(service.analyzing()).toBe(false);
    expect(service.bpm()).toBeNull();
    expect(Object.hasOwn(service.cache(), 'A')).toBe(true);
    expect(errorSpy).toHaveBeenCalled();
  });

  it('décodage par callback d’erreur (ancienne API, sans promesse) → null mémorisé', async () => {
    vi.spyOn(FakeOfflineAudioContext.prototype, 'decodeAudioData').mockImplementation(((
      _d: ArrayBuffer,
      _ok?: (b: FakeAudioBuffer) => void,
      ko?: (e: unknown) => void,
    ) => {
      setTimeout(() => ko?.(new Error('callback')));
      return undefined;
    }) as never);
    const service = make();
    await select('A');
    expect(service.analyzing()).toBe(false);
    expect(Object.hasOwn(service.cache(), 'A')).toBe(true);
  });

  it('rendu hors ligne en échec → null mémorisé, analyzing false ; le morceau suivant est analysé', async () => {
    const spy = vi.spyOn(FakeOfflineAudioContext.prototype, 'startRendering');
    const impl = spy.getMockImplementation()!;
    spy.mockImplementationOnce(() => Promise.reject(new Error('rendu')));
    const service = make();
    await select('A');
    expect(service.analyzing()).toBe(false);
    expect(service.get('A')).toBeNull();
    spy.mockImplementation(impl);
    await select('B', 140);
    expect(Math.abs(service.bpm()! - 140)).toBeLessThanOrEqual(1);
  });

  it('OfflineAudioContext absent → pas d’exception, analyzing false', async () => {
    restore();
    const g = globalThis as Record<string, unknown>;
    const prev = g['OfflineAudioContext'];
    delete g['OfflineAudioContext'];
    try {
      const service = make();
      await select('A');
      expect(service.analyzing()).toBe(false);
      expect(service.bpm()).toBeNull();
    } finally {
      g['OfflineAudioContext'] = prev;
      restore = installFakeOfflineAudioContext();
    }
  });

  it('rendu : 60 s centrales au maximum, mono, 11 025 Hz', async () => {
    vi.spyOn(FakeOfflineAudioContext.prototype, 'decodeAudioData').mockImplementation(() => {
      const b = new FakeAudioBuffer({ numberOfChannels: 1, length: 8000 * 300, sampleRate: 8000 }) as Tagged;
      b.tempo = 120;
      return Promise.resolve(b);
    });
    const startSpy = vi.spyOn(FakeAudioBufferSourceNode.prototype as unknown as { start: (...a: number[]) => void }, 'start');
    make();
    await select('long');
    const render = FakeOfflineAudioContext.instances.find((c) => c.renderingStarted)!;
    expect(render.numberOfChannels).toBe(1);
    expect(render.sampleRate).toBe(11025);
    expect(render.length).toBe(60 * 11025);
    expect(startSpy).toHaveBeenCalledWith(0, 120, 60);
  });
});

describe('BpmService.clear (effacement des données locales)', () => {
  it('vide le cache en mémoire et dans localStorage', async () => {
    const { TestBed } = await import('@angular/core/testing');
    const { BpmService, BPM_CACHE_KEY } = await import('./bpm.service');
    localStorage.setItem(BPM_CACHE_KEY, JSON.stringify({ a: 120 }));
    TestBed.resetTestingModule();
    const svc = TestBed.inject(BpmService);
    expect(svc.get('a')).toBe(120);
    svc.clear();
    expect(svc.get('a')).toBeNull();
    expect(localStorage.getItem(BPM_CACHE_KEY)).toBeNull();
    TestBed.resetTestingModule();
  });
});
