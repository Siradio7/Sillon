import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { signal } from '@angular/core';
import { of, Subject, throwError } from 'rxjs';
import { HttpEvent, HttpResponse } from '@angular/common/http';
import { NotificationService } from '../../shared/services/notification.service';
import { TracksPageComponent } from './tracks-page';
import { TrackService } from '../../shared/services/track.service';
import { PlayerService } from '../../shared/services/player.service';
import { Track } from '../../shared/models/track.model';
import { IMPORT_TAG_READER } from '../../shared/library/import-queue.service';
import { MemoryTagStore, TAG_STORE } from '../../shared/library/id3/tag-store';
import { TrackTagsService } from '../../shared/library/id3/track-tags.service';
import { buf, cat, frame, latin, tag, text } from '../../shared/library/id3/id3-builder';

const t = (id: string, title = `Titre ${id}`): Track => ({
  id,
  title,
  originalName: `${id}.mp3`,
  mimeType: 'audio/mpeg',
  size: 2048,
  createdAt: '2026-10-01T12:00:00.000Z',
});
const mp3 = (name: string, title?: string, artist?: string) => {
  const frames = cat(
    ...(title ? [frame(3, 'TIT2', text(0, latin(title)))] : []),
    ...(artist ? [frame(3, 'TPE1', text(0, latin(artist)))] : []),
  );
  const bytes = title || artist ? cat(tag(3, frames), new Uint8Array(200)) : new Uint8Array(400);
  return new File([buf(bytes)], name, { type: 'audio/mpeg' });
};

describe('F19 adverse — TracksPageComponent (titre proposé et tags)', () => {
  let fixture: ComponentFixture<TracksPageComponent>;
  let comp: TracksPageComponent;
  let uploads: Subject<HttpEvent<Track>>[];
  let trackService: { list: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn>; upload: ReturnType<typeof vi.fn> };
  let store: MemoryTagStore;
  const originalConfirm = window.confirm;

  const choose = (f: File) => comp.choose({ target: { files: [f], value: '' } } as unknown as Event);
  const fileInput = { value: 'x' } as HTMLInputElement;

  beforeEach(async () => {
    uploads = [];
    store = new MemoryTagStore();
    trackService = {
      list: vi.fn(() => of({ items: [t('a')], page: 1, limit: 20, total: 1, pages: 1 })),
      delete: vi.fn(() => of(undefined)),
      upload: vi.fn(() => {
        const s = new Subject<HttpEvent<Track>>();
        uploads.push(s);
        return s.asObservable();
      }),
    };
    const player = {
      currentTrack: signal<Track | null>(null),
      isPlaying: signal(false),
      playTrack: vi.fn(),
      enqueue: vi.fn(),
      removeFromQueue: vi.fn(),
      playQueue: vi.fn(),
      shuffle: signal(false),
      toggleShuffle: vi.fn(),
    };
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    window.confirm = vi.fn(() => true) as unknown as typeof window.confirm;
    TestBed.configureTestingModule({
      imports: [TracksPageComponent],
      providers: [
        { provide: IMPORT_TAG_READER, useValue: () => null },
        { provide: TAG_STORE, useValue: store },
        { provide: TrackService, useValue: trackService },
        { provide: PlayerService, useValue: player },
        { provide: NotificationService, useValue: { show: vi.fn(() => 1) } },
      ],
    });
    fixture = TestBed.createComponent(TracksPageComponent);
    comp = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
    window.confirm = originalConfirm;
  });

  it('titre saisi par l’utilisateur jamais écrasé (avant ou pendant la lecture des tags)', async () => {
    comp.title.setValue('Mon titre');
    choose(mp3('a.mp3', 'Tag', 'Band'));
    await new Promise((r) => setTimeout(r, 20));
    expect(comp.title.value).toBe('Mon titre');

    comp.title.setValue('');
    choose(mp3('b.mp3', 'Tag2', 'Band2'));
    comp.title.setValue('Saisi pendant la lecture');
    await new Promise((r) => setTimeout(r, 20));
    expect(comp.title.value).toBe('Saisi pendant la lecture');
  });

  it('titre proposé « Artiste – Titre » ; fichier sans tags → titre vide (le nom de fichier sera envoyé)', async () => {
    choose(mp3('a.mp3', 'Song', 'Band'));
    await vi.waitFor(() => expect(comp.title.value).toBe('Band – Song'));
    comp.title.setValue('');
    choose(mp3('nu.mp3'));
    await new Promise((r) => setTimeout(r, 20));
    expect(comp.title.value).toBe('');
    comp.upload(fileInput);
    expect(trackService.upload.mock.calls[0][1]).toBe('nu.mp3');
  });

  it('non-régression : changer de fichier conserve le titre proposé pour le fichier précédent (B envoyé sous le titre de A)', async () => {
    choose(mp3('a.mp3', 'Chanson A', 'Groupe A'));
    await vi.waitFor(() => expect(comp.title.value).toBe('Groupe A – Chanson A'));
    choose(mp3('b.mp3', 'Chanson B', 'Groupe B'));
    await new Promise((r) => setTimeout(r, 30));
    expect(comp.title.value).toBe('Groupe B – Chanson B');
  });

  it('tags associés à l’id renvoyé ; échec du POST → aucun tag, puis nouvel essai associé', async () => {
    choose(mp3('a.mp3', 'S', 'B'));
    await vi.waitFor(() => expect(comp.title.value).toBe('B – S'));
    comp.upload(fileInput);
    uploads[0].error({ error: { message: 'non' } });
    await Promise.resolve();
    expect(store.map.size).toBe(0);
    comp.upload(fileInput);
    uploads[1].next(new HttpResponse({ body: t('srv-1', 'B – S') }));
    await vi.waitFor(() => expect(store.map.get('srv-1')).toMatchObject({ title: 'S', artist: 'B' }));
    expect(TestBed.inject(TrackTagsService).tags('srv-1')).toEqual({ title: 'S', artist: 'B' });
  });

  it('suppression réussie : tags oubliés', async () => {
    const tags = TestBed.inject(TrackTagsService);
    await tags.set('a', { title: 'X' });
    comp.deleteTrack(t('a'));
    await vi.waitFor(() => expect(tags.tags('a')).toBeUndefined());
    expect(store.map.has('a')).toBe(false);
  });

  it('non-régression : suppression en 404 (piste déjà supprimée) → tags orphelins non oubliés', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const tags = TestBed.inject(TrackTagsService);
    await tags.set('a', { title: 'X' });
    trackService.delete.mockReturnValue(throwError(() => ({ status: 404 })));
    comp.deleteTrack(t('a'));
    await new Promise((r) => setTimeout(r, 10));
    expect(tags.tags('a')).toBeUndefined();
  });
});
