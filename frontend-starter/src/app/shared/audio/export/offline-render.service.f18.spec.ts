import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ExportError, ExportStatus, MAX_EXPORT_SECONDS, OfflineRenderService, TAIL_SECONDS } from './offline-render.service';
import { PlayerService } from '../../services/player.service';
import { AudioEngineService } from '../audio-engine.service';
import { EffectsRackService } from '../effects-rack.service';
import { EqualizerService } from '../equalizer.service';
import { RackSlot } from '../effects/rack-slot';
import { EFFECT_REGISTRY } from '../effects/effect-registry';
import { EqualizerEffect } from '../effects/equalizer.effect';
import { BitcrusherEffect } from '../effects/bitcrusher.effect';
import { bitcrusherUnavailable } from '../effects/worklet-loader';
import { RackEffectKind } from '../effects/rack-effect';
import {
  FakeAudioBuffer,
  FakeAudioBufferSourceNode,
  FakeAudioContext,
  FakeAudioNode,
  FakeOfflineAudioContext,
  installFakeOfflineAudioContext,
} from '../../testing/fake-audio-context';

/** Tests adverses F18 : OfflineRenderService. */

const slot = (kind: RackSlot['kind'], extra: Partial<RackSlot> = {}): RackSlot => ({
  uid: `${kind}-${Math.random()}`,
  kind,
  enabled: true,
  mix: 0.5,
  params: {},
  ...extra,
});

const tick = () => new Promise((r) => setTimeout(r));

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Enveloppe la fabrique d'un effet pour espionner les instances et leur dispose(). */
function spyCreate(kind: RackEffectKind) {
  const entry = EFFECT_REGISTRY[kind];
  const original = entry.create;
  const created: { fx: ReturnType<typeof original>; dispose: ReturnType<typeof vi.fn>; ctx: unknown }[] = [];
  const spy = vi.spyOn(entry, 'create').mockImplementation((ctx, params) => {
    const fx = original(ctx, params);
    const d = vi.spyOn(fx, 'dispose');
    created.push({ fx, dispose: d as unknown as ReturnType<typeof vi.fn>, ctx });
    return fx;
  });
  return { spy, created };
}

class FakeWorkletNode extends FakeAudioNode {
  parameters = new Map<string, { setValueAtTime: () => void }>();
  port = { postMessage: vi.fn() };
  constructor(ctx: FakeAudioContext) {
    super(ctx);
    ctx.createdNodes.push(this);
  }
}

describe('F18 OfflineRenderService (adverse)', () => {
  let restore: () => void;
  let rate: ReturnType<typeof signal<number>>;
  let bypassed: ReturnType<typeof signal<boolean>>;
  let slots: ReturnType<typeof signal<readonly RackSlot[]>>;
  let eqEnabled: ReturnType<typeof signal<boolean>>;
  let blob: ReturnType<typeof signal<Blob | null>>;
  let track: ReturnType<typeof signal<{ id: string; title: string } | null>>;
  let liveCtx: FakeAudioContext;
  let service: OfflineRenderService;

  beforeEach(() => {
    restore = installFakeOfflineAudioContext();
    rate = signal(1);
    bypassed = signal(false);
    slots = signal<readonly RackSlot[]>([]);
    eqEnabled = signal(false);
    blob = signal<Blob | null>(new Blob([new Uint8Array(8)]));
    track = signal<{ id: string; title: string } | null>({ id: 't1', title: 'Premier' });
    liveCtx = new FakeAudioContext();
    liveCtx.sampleRate = 48000;
    TestBed.configureTestingModule({
      providers: [
        {
          provide: PlayerService,
          useValue: { currentTrack: track, currentBlob: blob, playbackRate: rate, preservePitch: signal(false) },
        },
        { provide: AudioEngineService, useValue: { context: liveCtx, bypassed } },
        { provide: EffectsRackService, useValue: { slots } },
        { provide: EqualizerService, useValue: { enabled: eqEnabled, gains: signal(Array(10).fill(2)) } },
      ],
    });
    service = TestBed.inject(OfflineRenderService);
  });

  afterEach(() => {
    restore();
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  const renderCtx = () => FakeOfflineAudioContext.instances.at(-1)!;
  const mono = (seconds: number, sr = 44100) =>
    new FakeAudioBuffer({ numberOfChannels: 1, length: Math.round(seconds * sr), sampleRate: sr });
  const waitStatus = async (s: ExportStatus) => {
    for (let i = 0; i < 50 && service.status() !== s; i++) await tick();
    expect(service.status()).toBe(s);
  };

  // ---------- Préconditions ----------

  it('pas de morceau courant : ExportError, état idle, aucun contexte créé', async () => {
    track.set(null);
    await expect(service.exportCurrent()).rejects.toBeInstanceOf(ExportError);
    expect(service.busy()).toBe(false);
    expect(FakeOfflineAudioContext.instances).toHaveLength(0);
  });

  it('morceau sans blob (en cours de chargement) : ExportError', async () => {
    blob.set(null);
    await expect(service.exportCurrent()).rejects.toThrow(/Aucun morceau/);
    expect(FakeOfflineAudioContext.instances).toHaveLength(0);
  });

  it('OfflineAudioContext absent : ExportError explicite et busy remis à false', async () => {
    restore();
    const g = globalThis as Record<string, unknown>;
    const prev = g['OfflineAudioContext'];
    delete g['OfflineAudioContext'];
    try {
      await expect(service.exportCurrent()).rejects.toThrow(/OfflineAudioContext absent/);
      expect(service.busy()).toBe(false);
    } finally {
      g['OfflineAudioContext'] = prev;
      restore = installFakeOfflineAudioContext();
    }
  });

  it('erreur de décodage : message clair, busy false, progression null', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    FakeOfflineAudioContext.nextDecoded = new Error('corrompu');
    await expect(service.exportCurrent()).rejects.toThrow('Impossible de décoder ce fichier audio.');
    expect(service.busy()).toBe(false);
    expect(service.progress()).toBeNull();
    expect(FakeOfflineAudioContext.instances).toHaveLength(1); // pas de contexte de rendu
  });

  it('le contexte de décodage utilise la fréquence du contexte live', async () => {
    await service.exportCurrent();
    expect(FakeOfflineAudioContext.instances[0].sampleRate).toBe(48000);
  });

  // ---------- Durée et vitesse ----------

  it('morceau > 10 min : refusé avant création du contexte de rendu', async () => {
    FakeOfflineAudioContext.nextDecoded = mono(MAX_EXPORT_SECONDS + 0.01, 100);
    await expect(service.exportCurrent()).rejects.toThrow(/trop long/);
    expect(FakeOfflineAudioContext.instances).toHaveLength(1);
    expect(service.busy()).toBe(false);
  });

  it('exactement 10 min sans effet : accepté', async () => {
    FakeOfflineAudioContext.nextDecoded = mono(MAX_EXPORT_SECONDS, 100);
    await expect(service.exportCurrent()).resolves.toBeTruthy();
    expect(renderCtx().length).toBe(MAX_EXPORT_SECONDS * 100);
  });

  it('vitesse très lente qui fait dépasser 10 min : refusé', async () => {
    rate.set(0.25);
    FakeOfflineAudioContext.nextDecoded = mono(200, 100); // 800 s rendus
    await expect(service.exportCurrent()).rejects.toThrow(/trop long/);
  });

  it('traîne de réverbération qui fait dépasser 10 min : refusé', async () => {
    FakeOfflineAudioContext.nextDecoded = mono(MAX_EXPORT_SECONDS - 1, 100);
    slots.set([slot('reverb')]);
    await expect(service.exportCurrent()).rejects.toThrow(/trop long/);
  });

  it.each([0, -1, NaN])('vitesse %s : repli sur 1 (durée et playbackRate)', async (r) => {
    rate.set(r);
    await service.exportCurrent();
    const ctx = renderCtx();
    expect(ctx.length).toBe(44100);
    const src = ctx.createdNodes.find((n) => n instanceof FakeAudioBufferSourceNode) as FakeAudioBufferSourceNode;
    expect(src.playbackRate.value).toBe(1);
  });

  // ---------- Chaîne d'effets ----------

  it('ordre : égaliseur puis pédales actives seulement ; mix et params appliqués', async () => {
    eqEnabled.set(true);
    const setGains = vi.spyOn(EqualizerEffect.prototype, 'setGains');
    slots.set([
      slot('distortion', { mix: 0.2, params: { drive: 40 } }),
      slot('chorus', { enabled: false }),
      slot('tremolo', { mix: 0.9, params: { rate: 3 } }),
    ]);
    const dist = spyCreate('distortion');
    const chorus = spyCreate('chorus');
    const trem = spyCreate('tremolo');
    const connect = vi.spyOn(FakeAudioNode.prototype, 'connect');
    await service.exportCurrent();
    expect(chorus.spy).not.toHaveBeenCalled();
    expect(setGains).toHaveBeenCalledWith(Array(10).fill(2));
    const d = dist.created[0].fx;
    const t = trem.created[0].fx;
    expect(d.mix).toBe(0.2);
    expect(t.mix).toBe(0.9);
    expect(t.getParam('rate')).toBe(3);
    const pairs = connect.mock.calls.map((c, i) => [connect.mock.contexts[i], c[0]] as [unknown, unknown]);
    const ctx = renderCtx();
    const src = ctx.createdNodes.find((n) => n instanceof FakeAudioBufferSourceNode)!;
    const firstHop = pairs.find(([from]) => from === src)![1];
    expect(firstHop).not.toBe(d.input); // égaliseur d'abord
    expect(pairs.some(([f, to]) => f === d.output && to === t.input)).toBe(true);
    expect(pairs.some(([f, to]) => f === t.output && to === ctx.destination)).toBe(true);
    expect(dist.created[0].ctx).toBe(ctx);
  });

  it('égaliseur désactivé et aucune pédale : source → destination', async () => {
    const connect = vi.spyOn(FakeAudioNode.prototype, 'connect');
    await service.exportCurrent();
    const ctx = renderCtx();
    const src = ctx.createdNodes.find((n) => n instanceof FakeAudioBufferSourceNode)!;
    expect(connect.mock.calls.find((_, i) => connect.mock.contexts[i] === src)![0]).toBe(ctx.destination);
  });

  it('contournement global : ni égaliseur ni pédale, pas de traîne, mono reste mono', async () => {
    bypassed.set(true);
    eqEnabled.set(true);
    slots.set([slot('reverb'), slot('orbit')]);
    FakeOfflineAudioContext.nextDecoded = mono(1);
    const eqDispose = vi.spyOn(EqualizerEffect.prototype, 'dispose');
    const rev = spyCreate('reverb');
    await service.exportCurrent();
    expect(rev.spy).not.toHaveBeenCalled();
    expect(eqDispose).not.toHaveBeenCalled();
    expect(renderCtx().length).toBe(44100);
    expect(renderCtx().numberOfChannels).toBe(1);
  });

  it('pédale inconnue du registre : ignorée sans planter (et ne force pas la stéréo)', async () => {
    FakeOfflineAudioContext.nextDecoded = mono(1);
    slots.set([slot('wahwah' as RackEffectKind), slot('__proto__' as RackEffectKind), slot('toString' as RackEffectKind)]);
    await expect(service.exportCurrent()).resolves.toBeTruthy();
    expect(renderCtx().numberOfChannels).toBe(1);
  });

  it('mono → stéréo uniquement s’il y a des pédales actives', async () => {
    FakeOfflineAudioContext.nextDecoded = mono(1);
    eqEnabled.set(true);
    await service.exportCurrent();
    expect(renderCtx().numberOfChannels).toBe(1);
    slots.set([slot('compressor', { enabled: false })]);
    await service.exportCurrent();
    expect(renderCtx().numberOfChannels).toBe(1);
    slots.set([slot('compressor')]);
    await service.exportCurrent();
    expect(renderCtx().numberOfChannels).toBe(2);
  });

  it('6 canaux conservés', async () => {
    FakeOfflineAudioContext.nextDecoded = new FakeAudioBuffer({ numberOfChannels: 6, length: 4410, sampleRate: 44100 });
    slots.set([slot('compressor')]);
    const r = await service.exportCurrent();
    expect(renderCtx().numberOfChannels).toBe(6);
    const v = new DataView(await r.blob.arrayBuffer());
    expect(v.getUint16(22, true)).toBe(6);
  });

  it('traîne : réverbération longue → durée du paramètre ; écho → TAIL_SECONDS', async () => {
    slots.set([slot('reverb', { params: { duration: 6 } })]);
    await service.exportCurrent();
    expect(renderCtx().length).toBe(44100 * 7);
    slots.set([slot('reverb', { params: { duration: 0.5 } })]);
    await service.exportCurrent();
    expect(renderCtx().length).toBe(44100 * (1 + TAIL_SECONDS));
    slots.set([slot('reverb', { enabled: false, params: { duration: 6 } })]);
    await service.exportCurrent();
    expect(renderCtx().length).toBe(44100);
  });

  it('non-régression : la traîne d’écho (2 s fixes) coupe les répétitions quand time = 2 s et feedback élevé', async () => {
    slots.set([slot('delay', { params: { time: 2, feedback: 0.9 } })]);
    await service.exportCurrent();
    const tail = renderCtx().length / 44100 - 1;
    // Attendu : traîne > temps d'écho (au moins la 1re répétition de la fin du morceau) ;
    // observé : 2 s, la première répétition tombe pile à la coupure, les suivantes sont perdues.
    expect(tail).toBeGreaterThan(2);
  });

  it('bitcrusher : module chargé sur le contexte offline (pas sur le live), nœud prêt avant le rendu', async () => {
    const g = globalThis as Record<string, unknown>;
    const prevNode = g['AudioWorkletNode'];
    const u = URL as unknown as Record<string, unknown>;
    const prevUrl = { c: u['createObjectURL'], r: u['revokeObjectURL'] };
    g['AudioWorkletNode'] = FakeWorkletNode;
    u['createObjectURL'] = () => 'blob:worklet';
    u['revokeObjectURL'] = () => undefined;
    const liveAdd = vi.spyOn(liveCtx.audioWorklet, 'addModule');
    const bc = spyCreate('bitcrusher');
    let readyAtRender: boolean | null = null;
    const orig = FakeOfflineAudioContext.prototype.startRendering;
    vi.spyOn(FakeOfflineAudioContext.prototype, 'startRendering').mockImplementation(function (this: FakeOfflineAudioContext) {
      readyAtRender = (bc.created[0].fx as BitcrusherEffect).ready();
      return orig.call(this);
    });
    try {
      slots.set([slot('bitcrusher', { params: { bits: 4 } })]);
      await service.exportCurrent();
      expect(liveAdd).not.toHaveBeenCalled();
      expect(bc.created[0].ctx).toBe(renderCtx());
      expect(readyAtRender).toBe(true);
      expect(renderCtx().createdNodes.some((n) => n instanceof FakeWorkletNode)).toBe(true);
      expect(bc.created[0].dispose).toHaveBeenCalled();
    } finally {
      g['AudioWorkletNode'] = prevNode;
      u['createObjectURL'] = prevUrl.c;
      u['revokeObjectURL'] = prevUrl.r;
    }
  });

  it('non-régression : un échec du module bitcrusher hors ligne marque le bitcrusher « indisponible » dans l’interface live', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const u = URL as unknown as Record<string, unknown>;
    const prevUrl = { c: u['createObjectURL'], r: u['revokeObjectURL'] };
    u['createObjectURL'] = () => 'blob:worklet';
    u['revokeObjectURL'] = () => undefined;
    const g = globalThis as Record<string, unknown>;
    const prevCtor = g['OfflineAudioContext'];
    g['OfflineAudioContext'] = class extends FakeOfflineAudioContext {
      override audioWorklet = { addModule: () => Promise.reject(new Error('offline refusé')) };
    };
    bitcrusherUnavailable.set(false); // état live : module chargé
    try {
      slots.set([slot('bitcrusher')]);
      await service.exportCurrent();
      // Attendu : le signal global (affiché pour le contexte live) n'est pas touché par l'export ; observé : true.
      expect(bitcrusherUnavailable()).toBe(false);
    } finally {
      g['OfflineAudioContext'] = prevCtor;
      u['createObjectURL'] = prevUrl.c;
      u['revokeObjectURL'] = prevUrl.r;
      bitcrusherUnavailable.set(false);
    }
  });

  // ---------- dispose / erreurs ----------

  it('dispose de tous les effets (égaliseur compris) après succès', async () => {
    eqEnabled.set(true);
    const eqDispose = vi.spyOn(EqualizerEffect.prototype, 'dispose');
    const c = spyCreate('compressor');
    const r = spyCreate('reverb');
    slots.set([slot('compressor'), slot('reverb')]);
    await service.exportCurrent();
    expect(eqDispose).toHaveBeenCalledTimes(1);
    expect(c.created[0].dispose).toHaveBeenCalledTimes(1);
    expect(r.created[0].dispose).toHaveBeenCalledTimes(1);
  });

  it('dispose appelé même si startRendering échoue ; busy false', async () => {
    eqEnabled.set(true);
    const eqDispose = vi.spyOn(EqualizerEffect.prototype, 'dispose');
    const c = spyCreate('compressor');
    slots.set([slot('compressor')]);
    vi.spyOn(FakeOfflineAudioContext.prototype, 'startRendering').mockRejectedValue(new Error('boom'));
    await expect(service.exportCurrent()).rejects.toThrow('boom');
    expect(eqDispose).toHaveBeenCalled();
    expect(c.created[0].dispose).toHaveBeenCalled();
    expect(service.busy()).toBe(false);
    expect(service.progress()).toBeNull();
  });

  it('dispose des effets déjà créés si la création d’une pédale suivante échoue', async () => {
    const c = spyCreate('compressor');
    vi.spyOn(EFFECT_REGISTRY.chorus, 'create').mockImplementation(() => {
      throw new Error('création impossible');
    });
    slots.set([slot('compressor'), slot('chorus')]);
    await expect(service.exportCurrent()).rejects.toThrow('création impossible');
    expect(c.created[0].dispose).toHaveBeenCalled();
    expect(service.busy()).toBe(false);
  });

  it('le contexte live n’est pas perturbé (aucun nœud créé, aucun état modifié)', async () => {
    eqEnabled.set(true);
    slots.set([slot('reverb'), slot('orbit'), slot('delay')]);
    const before = liveCtx.state;
    await service.exportCurrent();
    expect(liveCtx.createdNodes).toHaveLength(0);
    expect(liveCtx.destination.connections).toHaveLength(0);
    expect(liveCtx.state).toBe(before);
  });

  // ---------- Progression ----------

  it('progression monotone, bornée dans [0, 1], et statuts dans l’ordre', async () => {
    FakeOfflineAudioContext.nextDecoded = mono(3);
    const seenProgress: (number | null)[] = [];
    const seenStatus: ExportStatus[] = [];
    const orig = FakeOfflineAudioContext.prototype.resume;
    vi.spyOn(FakeOfflineAudioContext.prototype, 'resume').mockImplementation(function (this: FakeOfflineAudioContext) {
      seenProgress.push(service.progress());
      seenStatus.push(service.status());
      return orig.call(this);
    });
    await service.exportCurrent();
    expect(seenProgress.length).toBeGreaterThan(10);
    const nums = seenProgress as number[];
    expect(nums.every((p) => typeof p === 'number' && p > 0 && p < 1)).toBe(true);
    for (let i = 1; i < nums.length; i++) expect(nums[i]).toBeGreaterThan(nums[i - 1]);
    expect(new Set(seenStatus)).toEqual(new Set(['rendering']));
    expect(renderCtx().suspendTimes.every((t) => t > 0 && t < 3)).toBe(true);
    expect(service.progress()).toBeNull();
    expect(service.status()).toBe('idle');
  });

  it('morceau très court : progression indéterminée (null), pas de suspend', async () => {
    FakeOfflineAudioContext.nextDecoded = mono(0.01);
    await service.exportCurrent();
    expect(renderCtx().suspendTimes).toHaveLength(0);
  });

  // ---------- Annulation ----------

  it('signal externe déjà annulé : rejet « annulé » sans décoder', async () => {
    const decode = vi.spyOn(FakeOfflineAudioContext.prototype, 'decodeAudioData');
    const ac = new AbortController();
    ac.abort();
    await expect(service.exportCurrent(ac.signal)).rejects.toMatchObject({ aborted: true });
    expect(decode).not.toHaveBeenCalled();
    expect(service.busy()).toBe(false);
  });

  it('annulation pendant le décodage : rejet immédiat, aucun contexte de rendu, idle', async () => {
    const d = deferred<FakeAudioBuffer>();
    vi.spyOn(FakeOfflineAudioContext.prototype, 'decodeAudioData').mockReturnValue(d.promise);
    const p = service.exportCurrent();
    await waitStatus('decoding');
    for (let i = 0; i < 5; i++) await tick();
    service.cancel();
    await expect(p).rejects.toMatchObject({ aborted: true });
    expect(service.busy()).toBe(false);
    d.resolve(mono(1));
    await tick();
    expect(FakeOfflineAudioContext.instances).toHaveLength(1);
  });

  it('annulation juste après le décodage : pas de rendu', async () => {
    vi.spyOn(FakeOfflineAudioContext.prototype, 'decodeAudioData').mockImplementation(() => {
      service.cancel();
      return Promise.resolve(mono(1));
    });
    await expect(service.exportCurrent()).rejects.toMatchObject({ aborted: true });
    expect(FakeOfflineAudioContext.instances).toHaveLength(1);
    expect(service.busy()).toBe(false);
  });

  it('annulation pendant le rendu : rejet, effets libérés, idle, nouvel export possible', async () => {
    const c = spyCreate('compressor');
    slots.set([slot('compressor')]);
    const resume = vi.spyOn(FakeOfflineAudioContext.prototype, 'resume').mockImplementation(() => Promise.resolve());
    const p = service.exportCurrent();
    await waitStatus('rendering');
    await tick();
    service.cancel();
    await expect(p).rejects.toMatchObject({ aborted: true });
    expect(c.created[0].dispose).toHaveBeenCalled();
    expect(service.busy()).toBe(false);
    expect(service.progress()).toBeNull();
    resume.mockRestore();
    await expect(service.exportCurrent()).resolves.toBeTruthy();
  });

  it('cancel() après la fin : sans effet', async () => {
    const r = await service.exportCurrent();
    expect(() => service.cancel()).not.toThrow();
    expect(r.blob.size).toBeGreaterThan(44);
    expect(service.busy()).toBe(false);
  });

  it('signal externe : écouteur retiré à la fin (pas de fuite)', async () => {
    const ac = new AbortController();
    const add = vi.spyOn(ac.signal, 'addEventListener');
    const remove = vi.spyOn(ac.signal, 'removeEventListener');
    await service.exportCurrent(ac.signal);
    expect(add).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith('abort', add.mock.calls[0][1]);
    ac.abort(); // n'a plus d'effet
    expect(service.busy()).toBe(false);
  });

  // ---------- Concurrence / changements pendant l'export ----------

  it('double appel concurrent : le second est refusé, le premier aboutit', async () => {
    const p1 = service.exportCurrent();
    await expect(service.exportCurrent()).rejects.toThrow(/déjà en cours/);
    await expect(p1).resolves.toMatchObject({ title: 'Premier' });
    expect(FakeOfflineAudioContext.instances).toHaveLength(2);
  });

  it('changement de morceau pendant le décodage : exporte le morceau du clic (titre et blob)', async () => {
    const d = deferred<FakeAudioBuffer>();
    const decode = vi.spyOn(FakeOfflineAudioContext.prototype, 'decodeAudioData').mockReturnValue(d.promise);
    const first = blob();
    const read = vi.spyOn(first!, 'arrayBuffer');
    const p = service.exportCurrent();
    await waitStatus('decoding');
    track.set({ id: 't2', title: 'Second' });
    blob.set(new Blob([new Uint8Array(4)]));
    d.resolve(mono(1));
    await expect(p).resolves.toMatchObject({ title: 'Premier' });
    expect(read).toHaveBeenCalled();
    expect(decode).toHaveBeenCalledTimes(1);
  });

  it('non-régression : changer les pédales pendant le décodage modifie l’export (instantané pris après le décodage, pas au clic)', async () => {
    const d = deferred<FakeAudioBuffer>();
    vi.spyOn(FakeOfflineAudioContext.prototype, 'decodeAudioData').mockReturnValue(d.promise);
    slots.set([slot('compressor')]);
    const comp = spyCreate('compressor');
    const dist = spyCreate('distortion');
    const p = service.exportCurrent();
    await waitStatus('decoding');
    slots.set([slot('distortion')]);
    rate.set(2);
    d.resolve(mono(1));
    await p;
    // Attendu : chaîne et vitesse figées au clic (comme le morceau) ; observé : distorsion et vitesse 2 utilisées.
    expect(dist.spy).not.toHaveBeenCalled();
    expect(comp.spy).toHaveBeenCalled();
  });

  it('changer les pédales pendant le rendu n’affecte pas le rendu en cours', async () => {
    FakeOfflineAudioContext.nextDecoded = mono(2);
    const c = spyCreate('compressor');
    const x = spyCreate('chorus');
    slots.set([slot('compressor')]);
    const orig = FakeOfflineAudioContext.prototype.resume;
    let changed = false;
    vi.spyOn(FakeOfflineAudioContext.prototype, 'resume').mockImplementation(function (this: FakeOfflineAudioContext) {
      if (!changed) {
        changed = true;
        slots.set([slot('chorus')]);
      }
      return orig.call(this);
    });
    await service.exportCurrent();
    expect(c.spy).toHaveBeenCalledTimes(1);
    expect(x.spy).not.toHaveBeenCalled();
  });

  it('normalisation : crête > 1 ramenée à 0,989 dans le WAV ; crête ≤ 1 intacte', async () => {
    FakeOfflineAudioContext.fill = (b) => {
      b.getChannelData(0)[10] = 3;
      b.getChannelData(1)[11] = -0.5;
    };
    const r = await service.exportCurrent();
    expect(r.gain).toBeCloseTo(0.989 / 3, 6);
    const v = new DataView(await r.blob.arrayBuffer());
    expect(v.getInt16(44 + (10 * 2) * 2, true)).toBe(Math.round(0.989 * 0x7fff));
    FakeOfflineAudioContext.fill = (b) => (b.getChannelData(0)[0] = 1);
    expect((await service.exportCurrent()).gain).toBe(1);
  });
});
