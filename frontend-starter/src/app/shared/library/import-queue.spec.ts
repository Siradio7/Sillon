import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { HttpEvent, HttpEventType, HttpResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { IMPORT_TAG_READER, ImportQueueService } from './import-queue.service';
import { AuthService } from '../services/auth.service';
import { TrackService } from '../services/track.service';
import { Track } from '../models/track.model';
import { validateAudioFile } from './audio-file';
import { TrackTagsService } from './id3/track-tags.service';
import { MemoryTagStore, TAG_STORE } from './id3/tag-store';
import { buf, cat, frame, latin, tag, text } from './id3/id3-builder';

const file = (name: string, type = 'audio/mpeg', size = 10) => new File([new Uint8Array(size)], name, { type });
const track = (id: string): Track => ({ id, title: id, originalName: `${id}.mp3`, mimeType: 'audio/mpeg', size: 1, createdAt: '' });

describe('validateAudioFile', () => {
  it('accepte un audio, refuse un non-audio et un fichier trop gros', () => {
    expect(validateAudioFile(file('a.mp3'))).toBeNull();
    expect(validateAudioFile(file('photo.png', 'image/png'))).toContain('Format');
    expect(validateAudioFile(file('x.wav', 'audio/wav', 26 * 1024 * 1024))).toContain('trop volumineux');
  });
});

describe('ImportQueueService', () => {
  let uploads: Subject<HttpEvent<Track>>[];
  let upload: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    uploads = [];
    upload = vi.fn(() => {
      const s = new Subject<HttpEvent<Track>>();
      uploads.push(s);
      return s.asObservable();
    });
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    TestBed.configureTestingModule({
      providers: [
        { provide: IMPORT_TAG_READER, useValue: () => null },
        { provide: TrackService, useValue: { upload } },
        { provide: AuthService, useValue: { currentUser: signal({ id: 'u1' }) } },
      ],
    });
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
  });

  it('refuse les fichiers non audio avec un message', () => {
    const q = TestBed.inject(ImportQueueService);
    const rejected = q.add([file('notes.txt', 'text/plain')]);
    expect(rejected.length).toBe(1);
    expect(rejected[0]).toContain('notes.txt');
    expect(q.items()).toEqual([]);
    expect(upload).not.toHaveBeenCalled();
  });

  it('envoie un fichier à la fois et suit les états', () => {
    const q = TestBed.inject(ImportQueueService);
    const done = vi.fn();
    q.onImported(done);
    q.add([file('a.mp3'), file('b.mp3')]);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls[0][1]).toBe('a');
    expect(q.items().map((i) => i.status)).toEqual(['uploading', 'pending']);

    uploads[0].next({ type: HttpEventType.UploadProgress, loaded: 5, total: 10 } as HttpEvent<Track>);
    expect(q.items()[0].progress).toBe(50);
    uploads[0].next(new HttpResponse({ body: track('a') }));
    expect(done).toHaveBeenCalledWith(track('a'));
    expect(upload).toHaveBeenCalledTimes(2);
    expect(q.items().map((i) => i.status)).toEqual(['done', 'uploading']);

    uploads[1].error({ error: { message: 'Refusé' } });
    expect(q.items()[1]).toMatchObject({ status: 'error', error: 'Refusé' });
    expect(q.busy()).toBe(false);

    q.clearFinished();
    expect(q.items()).toEqual([]);
  });
});

describe('ImportQueueService — tags ID3 (F19)', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
  });

  const run = async (reader: () => unknown) => {
    const calls: [File, string][] = [];
    const uploads: Subject<HttpEvent<Track>>[] = [];
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    TestBed.configureTestingModule({
      providers: [
        { provide: IMPORT_TAG_READER, useValue: reader },
        { provide: TAG_STORE, useValue: new MemoryTagStore() },
        {
          provide: TrackService,
          useValue: {
            upload: (f: File, t: string) => {
              calls.push([f, t]);
              const s = new Subject<HttpEvent<Track>>();
              uploads.push(s);
              return s.asObservable();
            },
          },
        },
        { provide: AuthService, useValue: { currentUser: signal({ id: 'u1' }) } },
      ],
    });
    const q = TestBed.inject(ImportQueueService);
    q.add([file('01 - piste.mp3')]);
    await Promise.resolve();
    await Promise.resolve();
    return { q, calls, uploads, tags: TestBed.inject(TrackTagsService) };
  };

  it('propose « Artiste – Titre » et associe les tags à l’id renvoyé', async () => {
    const { calls, uploads, tags } = await run(() => Promise.resolve({ title: 'Song', artist: 'Band', album: 'LP' }));
    expect(calls[0][1]).toBe('Band – Song');
    uploads[0].next(new HttpResponse({ body: track('srv-1') }));
    await Promise.resolve();
    expect(tags.tags('srv-1')).toMatchObject({ artist: 'Band', album: 'LP' });
  });

  it('Titre seul sans artiste ; nom de fichier sans tags ou si la lecture échoue', async () => {
    expect((await run(() => ({ title: 'Seul' }))).calls[0][1]).toBe('Seul');
    TestBed.resetTestingModule();
    expect((await run(() => null)).calls[0][1]).toBe('01 - piste');
    TestBed.resetTestingModule();
    expect((await run(() => Promise.reject(new Error('x')))).calls[0][1]).toBe('01 - piste');
  });

  it('lecture réelle des tags d’un fichier MP3 construit à la main', async () => {
    const calls: string[] = [];
    TestBed.configureTestingModule({
      providers: [
        { provide: TAG_STORE, useValue: new MemoryTagStore() },
        { provide: TrackService, useValue: { upload: (_f: File, t: string) => (calls.push(t), new Subject().asObservable()) } },
        { provide: AuthService, useValue: { currentUser: signal({ id: 'u1' }) } },
      ],
    });
    const bytes = tag(3, cat(frame(3, 'TIT2', text(0, latin('Vrai'))), frame(3, 'TPE1', text(0, latin('Groupe')))));
    TestBed.inject(ImportQueueService).add([new File([buf(bytes)], 'x.mp3', { type: 'audio/mpeg' })]);
    await vi.waitFor(() => expect(calls).toEqual(['Groupe – Vrai']));
  });
});
