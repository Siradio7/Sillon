import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { BpmService, BPM_CACHE_KEY, BPM_LOWPASS_HZ } from './bpm.service';
import { PlayerService } from '../../services/player.service';
import { Track } from '../../models/track.model';
import { FakeAudioBuffer, FakeBiquadFilterNode, FakeOfflineAudioContext, installFakeOfflineAudioContext } from '../../testing/fake-audio-context';

const mk = (id: string): Track => ({
  id,
  title: id,
  originalName: `${id}.mp3`,
  mimeType: 'audio/mpeg',
  size: 1000,
  createdAt: '2026-10-01T12:00:00.000Z',
});

/** Remplit le rendu de kicks au tempo donné. */
function kicks(bpm: number) {
  return (buffer: FakeAudioBuffer) => {
    const data = buffer.getChannelData(0);
    const sr = buffer.sampleRate;
    for (let t = 0.1; t < buffer.duration - 0.3; t += 60 / bpm) {
      const start = Math.round(t * sr);
      for (let i = 0; i < 0.2 * sr && start + i < data.length; i++) {
        data[start + i] += Math.sin((2 * Math.PI * 60 * i) / sr) * Math.exp(-i / (0.05 * sr));
      }
    }
  };
}

const flush = async (n = 10) => {
  for (let i = 0; i < n; i++) await new Promise<void>((r) => setTimeout(r));
};

describe('BpmService', () => {
  let track: ReturnType<typeof signal<Track | null>>;
  let blob: ReturnType<typeof signal<Blob | null>>;
  let rate: ReturnType<typeof signal<number>>;
  let restore: () => void;
  let service: BpmService;

  const select = async (id: string | null) => {
    track.set(id ? mk(id) : null);
    blob.set(id ? new Blob([new Uint8Array(16)]) : null);
    TestBed.tick();
    await flush();
  };

  beforeEach(() => {
    localStorage.removeItem(BPM_CACHE_KEY);
    restore = installFakeOfflineAudioContext();
    FakeOfflineAudioContext.nextDecoded = new FakeAudioBuffer({ numberOfChannels: 2, length: 44100 * 20, sampleRate: 44100 });
    FakeOfflineAudioContext.fill = kicks(120);
    track = signal<Track | null>(null);
    blob = signal<Blob | null>(null);
    rate = signal(1);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: PlayerService,
          useValue: { currentTrack: computed(() => track()), currentBlob: blob, playbackRate: rate, isPlaying: signal(false) },
        },
      ],
    });
    service = TestBed.inject(BpmService);
  });

  afterEach(() => {
    restore();
    localStorage.removeItem(BPM_CACHE_KEY);
  });

  it('analyse le morceau courant avec un rendu mono filtré passe-bas', async () => {
    await select('a');
    expect(service.bpm()).not.toBeNull();
    expect(Math.abs(service.bpm()! - 120)).toBeLessThanOrEqual(2);
    expect(service.analyzing()).toBe(false);
    const render = FakeOfflineAudioContext.instances.find((c) => c.renderingStarted)!;
    expect(render.numberOfChannels).toBe(1);
    const filter = render.createdNodes.find((n) => n instanceof FakeBiquadFilterNode) as FakeBiquadFilterNode;
    expect(filter.type).toBe('lowpass');
    expect(filter.frequency.value).toBe(BPM_LOWPASS_HZ);
  });

  it('multiplie le tempo affiché par la vitesse de lecture', async () => {
    await select('a');
    const base = service.bpm()!;
    rate.set(1.5);
    expect(service.bpm()).toBe(Math.round(service.baseBpm()! * 1.5));
    expect(service.bpm()).toBeGreaterThan(base);
  });

  it('met le tempo en cache (localStorage) et ne réanalyse pas', async () => {
    await select('a');
    const count = FakeOfflineAudioContext.instances.length;
    await select('b');
    await select('a');
    expect(FakeOfflineAudioContext.instances.length).toBe(count + 2);
    expect(JSON.parse(localStorage.getItem(BPM_CACHE_KEY)!)['a']).toBeCloseTo(service.baseBpm()!, 1);
    expect(service.get('a')).not.toBeNull();
  });

  it('annule l’analyse précédente au changement de morceau', async () => {
    let releaseDecode!: (b: FakeAudioBuffer) => void;
    const spy = vi.spyOn(FakeOfflineAudioContext.prototype, 'decodeAudioData').mockImplementationOnce(
      () => new Promise<FakeAudioBuffer>((r) => (releaseDecode = r)),
    );
    track.set(mk('slow'));
    blob.set(new Blob([new Uint8Array(16)]));
    TestBed.tick();
    await flush();
    expect(service.analyzing()).toBe(true);
    expect(service.bpm()).toBeNull();
    await select('b');
    releaseDecode(new FakeAudioBuffer({ numberOfChannels: 1, length: 44100 * 20, sampleRate: 44100 }));
    await flush();
    expect(service.get('slow')).toBeNull();
    expect(Object.hasOwn(service.cache(), 'slow')).toBe(false);
    expect(Math.abs(service.bpm()! - 120)).toBeLessThanOrEqual(2);
    spy.mockRestore();
  });

  it('renvoie null pour un morceau silencieux (indéterminable)', async () => {
    FakeOfflineAudioContext.fill = null;
    await select('s');
    expect(service.bpm()).toBeNull();
    expect(service.analyzing()).toBe(false);
    expect(Object.hasOwn(service.cache(), 's')).toBe(true);
  });
});
