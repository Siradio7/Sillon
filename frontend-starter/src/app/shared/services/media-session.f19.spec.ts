import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { MediaSessionService } from './media-session.service';
import { PlayerService } from './player.service';
import { Track } from '../models/track.model';
import { TrackTagsService } from '../library/id3/track-tags.service';
import { MemoryTagStore, TAG_STORE } from '../library/id3/tag-store';
import { buf, cat, frame, latin, tag, text, apic } from '../library/id3/id3-builder';

const tr = (id: string): Track => ({ id, title: `Piste ${id}`, originalName: `${id}.mp3`, mimeType: 'audio/mpeg', size: 1, createdAt: '' });

class FakeMediaMetadata {
  constructor(init: Record<string, unknown>) {
    Object.assign(this, init);
  }
}
const g = globalThis as unknown as { MediaMetadata?: unknown };

describe('F19 adverse — MediaSessionService et tags', () => {
  let session: { metadata: Record<string, unknown> | null; playbackState: string; setActionHandler: ReturnType<typeof vi.fn>; setPositionState: ReturnType<typeof vi.fn> };
  let player: { currentTrack: ReturnType<typeof signal<Track | null>>; currentBlob: ReturnType<typeof signal<Blob | null>>; [k: string]: unknown };

  beforeEach(() => {
    session = { metadata: null, playbackState: 'none', setActionHandler: vi.fn(), setPositionState: vi.fn() };
    Object.defineProperty(navigator, 'mediaSession', { value: session, configurable: true });
    g.MediaMetadata = FakeMediaMetadata;
    player = {
      queue: signal<readonly Track[]>([]),
      currentTrack: signal<Track | null>(null),
      currentBlob: signal<Blob | null>(null),
      isPlaying: signal(false),
      currentTime: signal(0),
      duration: signal(0),
      playbackRate: signal(1),
      togglePlay: vi.fn(),
      seek: vi.fn(),
      next: vi.fn(),
      previous: vi.fn(),
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: PlayerService, useValue: player },
        { provide: TAG_STORE, useValue: new MemoryTagStore() },
      ],
    });
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    delete (navigator as unknown as Record<string, unknown>)['mediaSession'];
    delete g.MediaMetadata;
    vi.restoreAllMocks();
  });

  it('lecture paresseuse au chargement du Blob : artiste, album, artwork {src, type}', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:art');
    TestBed.inject(MediaSessionService);
    const bytes = tag(
      3,
      cat(
        frame(3, 'TPE1', text(0, latin('Band'))),
        frame(3, 'TALB', text(0, latin('LP'))),
        frame(3, 'APIC', apic(3, 'image/jpeg', [0xff, 0xd8, 1])),
      ),
    );
    player.currentTrack.set(tr('a'));
    TestBed.tick();
    expect(session.metadata).toMatchObject({ title: 'Piste a', artist: 'Guitar Practice Cloud' });
    player.currentBlob.set(new Blob([buf(bytes)]));
    TestBed.tick();
    await vi.waitFor(() => {
      TestBed.tick();
      expect(session.metadata).toMatchObject({ artist: 'Band', album: 'LP' });
    });
    const art = session.metadata!['artwork'] as { src: string; type?: string }[];
    expect(art).toEqual([{ src: 'blob:art', type: 'image/jpeg' }]);
  });

  it('piste suivante sans tags : valeurs par défaut, pas d’artwork résiduel de la précédente', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:art');
    TestBed.inject(MediaSessionService);
    const tags = TestBed.inject(TrackTagsService);
    await tags.set('a', { artist: 'Band', picture: { mime: 'image/png', data: Uint8Array.from([1]), type: 3 } });
    player.currentTrack.set(tr('a'));
    TestBed.tick();
    expect(session.metadata!['artwork']).toBeDefined();
    player.currentTrack.set(tr('b'));
    player.currentBlob.set(new Blob([new Uint8Array(300)]));
    TestBed.tick();
    await vi.waitFor(() => expect(tags.tags('b')).toBeNull());
    TestBed.tick();
    expect(session.metadata).toMatchObject({ title: 'Piste b', artist: 'Guitar Practice Cloud', album: 'Bibliothèque' });
    expect(session.metadata!['artwork']).toBeUndefined();
  });

  it('tags déjà connus : aucune relecture du Blob', () => {
    const tags = TestBed.inject(TrackTagsService);
    const ensure = vi.spyOn(tags, 'ensure');
    void tags.set('a', { artist: 'X' });
    TestBed.inject(MediaSessionService);
    player.currentTrack.set(tr('a'));
    player.currentBlob.set(new Blob([new Uint8Array(10)]));
    TestBed.tick();
    expect(ensure).not.toHaveBeenCalled();
  });
});
