import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MAX_EXPORT_SECONDS, OfflineRenderService, TAIL_SECONDS } from './offline-render.service';
import { PlayerService } from '../../services/player.service';
import { AudioEngineService } from '../audio-engine.service';
import { EffectsRackService } from '../effects-rack.service';
import { EqualizerService } from '../equalizer.service';
import { RackSlot } from '../effects/rack-slot';
import { EFFECT_REGISTRY } from '../effects/effect-registry';
import {
  FakeAudioBuffer,
  FakeAudioBufferSourceNode,
  FakeAudioNode,
  FakeOfflineAudioContext,
  installFakeOfflineAudioContext,
} from '../../testing/fake-audio-context';

const slot = (kind: RackSlot['kind'], extra: Partial<RackSlot> = {}): RackSlot => ({
  uid: kind,
  kind,
  enabled: true,
  mix: 0.5,
  params: {},
  ...extra,
});

describe('OfflineRenderService', () => {
  let restore: () => void;
  let rate: ReturnType<typeof signal<number>>;
  let bypassed: ReturnType<typeof signal<boolean>>;
  let slots: ReturnType<typeof signal<readonly RackSlot[]>>;
  let eqEnabled: ReturnType<typeof signal<boolean>>;
  let blob: ReturnType<typeof signal<Blob | null>>;
  let service: OfflineRenderService;

  beforeEach(() => {
    restore = installFakeOfflineAudioContext();
    rate = signal(1);
    bypassed = signal(false);
    slots = signal<readonly RackSlot[]>([]);
    eqEnabled = signal(false);
    blob = signal<Blob | null>(new Blob([new Uint8Array(8)]));
    TestBed.configureTestingModule({
      providers: [
        {
          provide: PlayerService,
          useValue: {
            currentTrack: signal({ id: 't', title: 'Titre' }),
            currentBlob: blob,
            playbackRate: rate,
            preservePitch: signal(true),
          },
        },
        { provide: AudioEngineService, useValue: { context: null, bypassed } },
        { provide: EffectsRackService, useValue: { slots } },
        { provide: EqualizerService, useValue: { enabled: eqEnabled, gains: signal(Array(10).fill(3)) } },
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

  it('rend et encode un WAV, avec progression via suspend', async () => {
    const r = await service.exportCurrent();
    expect(r.blob.type).toBe('audio/wav');
    expect(r.title).toBe('Titre');
    const ctx = renderCtx();
    expect(ctx.numberOfChannels).toBe(2);
    expect(ctx.sampleRate).toBe(44100);
    expect(ctx.length).toBe(44100);
    expect(ctx.suspendTimes.length).toBeGreaterThan(5);
    expect(service.progress()).toBeNull();
    expect(service.busy()).toBe(false);
  });

  it('reconstruit la chaîne dans l’ordre (égaliseur puis pédales actives)', async () => {
    eqEnabled.set(true);
    slots.set([slot('delay', { params: { time: 0.5 } }), slot('chorus', { enabled: false }), slot('distortion', { mix: 0.3 })]);
    const delay = vi.spyOn(EFFECT_REGISTRY.delay, 'create');
    const chorus = vi.spyOn(EFFECT_REGISTRY.chorus, 'create');
    const dist = vi.spyOn(EFFECT_REGISTRY.distortion, 'create');
    const connect = vi.spyOn(FakeAudioNode.prototype, 'connect');
    await service.exportCurrent();
    expect(chorus).not.toHaveBeenCalled();
    const d = delay.mock.results[0].value;
    const x = dist.mock.results[0].value;
    expect(delay.mock.invocationCallOrder[0]).toBeLessThan(dist.mock.invocationCallOrder[0]);
    expect(d.getParam('time')).toBe(0.5);
    expect(x.mix).toBe(0.3);
    const pairs = connect.mock.calls.map((c, i) => [connect.mock.contexts[i], c[0]]);
    const ctx = renderCtx();
    const source = ctx.createdNodes.find((n) => n instanceof FakeAudioBufferSourceNode)!;
    const fromSource = pairs.find(([from]) => from === source)![1];
    expect(fromSource).not.toBe(d.input); // l'égaliseur est en tête
    expect(pairs.some(([from, to]) => to === d.input && from !== source)).toBe(true);
    expect(pairs.some(([from, to]) => from === d.output && to === x.input)).toBe(true);
    expect(pairs.some(([from, to]) => from === x.output && to === ctx.destination)).toBe(true);
    // Queue d'écho ajoutée.
    expect(ctx.length).toBe(44100 * (1 + TAIL_SECONDS));
  });

  it('contournement global : rendu sans effets', async () => {
    bypassed.set(true);
    eqEnabled.set(true);
    slots.set([slot('reverb')]);
    const reverb = vi.spyOn(EFFECT_REGISTRY.reverb, 'create');
    const connect = vi.spyOn(FakeAudioNode.prototype, 'connect');
    await service.exportCurrent();
    expect(reverb).not.toHaveBeenCalled();
    const ctx = renderCtx();
    expect(ctx.length).toBe(44100);
    const source = ctx.createdNodes.find((n) => n instanceof FakeAudioBufferSourceNode)!;
    expect(connect.mock.calls.find((_, i) => connect.mock.contexts[i] === source)![0]).toBe(ctx.destination);
  });

  it('la durée dépend de la vitesse et playbackRate est appliqué', async () => {
    rate.set(2);
    await service.exportCurrent();
    const ctx = renderCtx();
    expect(ctx.length).toBe(22050);
    const source = ctx.createdNodes.find((n) => n instanceof FakeAudioBufferSourceNode) as FakeAudioBufferSourceNode;
    expect(source.playbackRate.value).toBe(2);
    expect(source.started).toBe(true);
  });

  it('signale que « conserver la hauteur » n’est pas reproductible', () => {
    expect(service.pitchWarning()).toBe(false);
    rate.set(1.5);
    expect(service.pitchWarning()).toBe(true);
  });

  it('refuse un rendu au-delà du plafond de durée', async () => {
    FakeOfflineAudioContext.nextDecoded = new FakeAudioBuffer({
      numberOfChannels: 2,
      length: (MAX_EXPORT_SECONDS + 1) * 100,
      sampleRate: 100,
    });
    await expect(service.exportCurrent()).rejects.toThrow(/trop long/);
    expect(service.busy()).toBe(false);
  });

  it('erreur de décodage claire', async () => {
    FakeOfflineAudioContext.nextDecoded = new Error('bad');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(service.exportCurrent()).rejects.toThrow('Impossible de décoder ce fichier audio.');
  });

  it('sans morceau : erreur', async () => {
    blob.set(null);
    await expect(service.exportCurrent()).rejects.toThrow(/Aucun morceau/);
  });

  it('annulation pendant le rendu et une seule exportation à la fois', async () => {
    vi.spyOn(FakeOfflineAudioContext.prototype, 'resume').mockImplementation(() => Promise.resolve());
    const p = service.exportCurrent();
    await expect(service.exportCurrent()).rejects.toThrow(/déjà en cours/);
    for (let i = 0; i < 20 && service.status() !== 'rendering'; i++) {
      await new Promise((r) => setTimeout(r));
    }
    expect(service.busy()).toBe(true);
    service.cancel();
    await expect(p).rejects.toMatchObject({ aborted: true });
    expect(service.busy()).toBe(false);
    expect(renderCtx().renderingStarted).toBe(true);
  });

  it('normalise un rendu qui dépasse 0 dBFS', async () => {
    FakeOfflineAudioContext.fill = (b) => b.getChannelData(0).fill(2);
    const r = await service.exportCurrent();
    expect(r.gain).toBeLessThan(1);
  });
});
